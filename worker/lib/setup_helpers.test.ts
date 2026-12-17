import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  RESTORE_DELETE_ORDER,
  parseWranglerWhoami,
  buildWranglerEnv,
  extractD1Uuid,
  maskSecret,
  sanitizeBackupSqlForD1,
  clearWranglerAccountCache,
  extractPhotoKeysFromBackupSql,
  guessPhotoContentType,
  isR2NotEnabledError,
  resolveWranglerInvocation,
  extractJsonArrayFromCliOutput,
} from '../../scripts/lib/setupHelpers.mjs';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

test('parseWranglerWhoami parses authenticated and unauthenticated Wrangler outputs', () => {
  const unauth = parseWranglerWhoami('You are not authenticated. Please run `wrangler login`.');
  assert.deepEqual(unauth, {
    authenticated: false,
    email: null,
    accountName: null,
    accountId: null,
  });

  const sampleWhoami = [
    'Getting User settings...',
    '👋 You are logged in with an OAuth Token, associated with the email newfactory@gmail.com.',
    '┌────────────────────────────────┬──────────────────────────────────┐',
    '│ Account Name                   │ Account ID                       │',
    '├────────────────────────────────┼──────────────────────────────────┤',
    "│ New Factory's Account          │ a1b2c3d4e5f678901234567890abcdef │",
    '└────────────────────────────────┴──────────────────────────────────┘',
  ].join('\n');

  const parsed = parseWranglerWhoami(sampleWhoami);
  assert.equal(parsed.authenticated, true);
  assert.equal(parsed.email, 'newfactory@gmail.com');
  assert.equal(parsed.accountName, "New Factory's Account");
  assert.equal(parsed.accountId, 'a1b2c3d4e5f678901234567890abcdef');
});

test('buildWranglerEnv, extractD1Uuid, and maskSecret behave safely', () => {
  const base = { PATH: 'C:\\Windows' };
  const withToken = buildWranglerEnv(base, {
    cfToken: '  tok_1234567890abcdef  ',
    cfAccountId: '  a1b2c3d4e5f678901234567890abcdef  ',
  });
  assert.equal(withToken.CLOUDFLARE_API_TOKEN, 'tok_1234567890abcdef');
  assert.equal(withToken.CLOUDFLARE_ACCOUNT_ID, 'a1b2c3d4e5f678901234567890abcdef');
  assert.equal((base as any).CLOUDFLARE_API_TOKEN, undefined);

  const withoutToken = buildWranglerEnv(base, { cfToken: '', cfAccountId: '' });
  assert.equal(withoutToken.CLOUDFLARE_API_TOKEN, undefined);

  assert.equal(
    extractD1Uuid('Created DB with id 25dfadb1-c781-44b0-aeb8-e8f769fb584d!'),
    '25dfadb1-c781-44b0-aeb8-e8f769fb584d'
  );
  assert.equal(extractD1Uuid('no uuid here'), null);

  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('short'), '••••');
  assert.equal(maskSecret('1234567890abcdef'), '1234••••cdef');
});

test('sanitizeBackupSqlForD1 strips transactions/pragmas/old encrypted secrets and orders DELETEs child-first', () => {
  const rawDump = `\uFEFF-- Crystal 5S Audit - Database Backup & Migration Dump
PRAGMA foreign_keys = OFF;
BEGIN TRANSACTION;

CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY);
INSERT INTO d1_migrations VALUES (1, '0001_init.sql');
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES ('users', 2);

-- Table: app_settings (3 rows)
DELETE FROM app_settings;
INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('company_name', 'CRYSTAL FACTORY', '2026-11-30');
INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('cf_api_token', 'enc:oldsecret123', '2026-11-30');
INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('github_token', 'enc:oldgh456', '2026-11-30');
INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('company_logo', 'data:image/png;base64,AAA', '2026-11-30');

-- Table: users (1 rows)
DELETE FROM users;
INSERT OR REPLACE INTO users (id, username, password_hash, full_name, role) VALUES (1, 'admin', 'pbkdf2$100000$x$y', 'Admin', 'admin');

-- Table: areas (1 rows)
DELETE FROM areas;
INSERT OR REPLACE INTO areas (id, code, name) VALUES (1, 'KNI', 'Knitting');

-- Table: audits (1 rows)
DELETE FROM audits;
INSERT OR REPLACE INTO audits (id, auditor_id, audit_date, iso_year, iso_week, week_start, month, status) VALUES (1, 1, '2026-11-30', 2026, 49, '2026-11-30', '2026-11', 'submitted');

-- Table: findings (1 rows)
DELETE FROM findings;
INSERT OR REPLACE INTO findings (id, audit_id, area_id, item_id, base_penalty, applied_penalty, status, due_date, created_by) VALUES (1, 1, 1, 1, 2, 2, 'open', '2026-12-07', 1);

-- Table: historical_monthly_scores (1 rows)
DELETE FROM historical_monthly_scores;
INSERT OR REPLACE INTO historical_monthly_scores (year, month, area_id, score) VALUES (2026, '01', 1, 95.5);

COMMIT;
PRAGMA foreign_keys = ON;
`;

  const res = sanitizeBackupSqlForD1(rawDump);

  // Forbidden remote D1 statements stripped
  assert.doesNotMatch(res.sql, /BEGIN TRANSACTION/i);
  assert.doesNotMatch(res.sql, /\bCOMMIT;/i);
  assert.doesNotMatch(res.sql, /PRAGMA\s+foreign_keys/i);
  assert.doesNotMatch(res.sql, /\bd1_migrations\b/i);
  assert.doesNotMatch(res.sql, /\bsqlite_sequence\b/i);

  // Old encrypted secrets stripped
  assert.equal(res.strippedSecrets, 2);
  assert.doesNotMatch(res.sql, /enc:oldsecret123/);
  assert.doesNotMatch(res.sql, /enc:oldgh456/);

  // Data preserved
  assert.equal(res.hasUsers, true);
  assert.equal(res.insertCount, 7);
  assert.match(res.sql, /CRYSTAL FACTORY/);
  assert.match(res.sql, /data:image\/png;base64,AAA/);
  assert.match(res.sql, /'admin'/);
  assert.match(res.sql, /'KNI'/);
  assert.match(res.sql, /95\.5/);

  // Child-first DELETE ordering strictly precedes parent DELETEs and INSERTs
  const delFindingsIdx = res.sql.indexOf('DELETE FROM findings;');
  const delAuditsIdx = res.sql.indexOf('DELETE FROM audits;');
  const delHistIdx = res.sql.indexOf('DELETE FROM historical_monthly_scores;');
  const delAreasIdx = res.sql.indexOf('DELETE FROM areas;');
  const delUsersIdx = res.sql.indexOf('DELETE FROM users;');
  const delSettingsIdx = res.sql.indexOf('DELETE FROM app_settings;');
  const firstInsertIdx = res.sql.indexOf('INSERT OR REPLACE INTO');

  assert.ok(delFindingsIdx !== -1 && delAuditsIdx !== -1 && delUsersIdx !== -1);
  assert.ok(delFindingsIdx < delAuditsIdx);
  assert.ok(delAuditsIdx < delAreasIdx);
  assert.ok(delHistIdx < delAreasIdx);
  assert.ok(delAreasIdx < delUsersIdx);
  assert.ok(delUsersIdx < delSettingsIdx);
  assert.ok(delSettingsIdx < firstInsertIdx);

  // Ensure RESTORE_DELETE_ORDER keeps photos before findings and findings before audits
  assert.ok(RESTORE_DELETE_ORDER.indexOf('photos') < RESTORE_DELETE_ORDER.indexOf('findings'));
  assert.ok(RESTORE_DELETE_ORDER.indexOf('findings') < RESTORE_DELETE_ORDER.indexOf('audits'));
});

test('Fresh D1 migration 0001_init.sql does not duplicate warning_target added in 0006_warning_target.sql', () => {
  const initSql = readProjectFile('migrations/0001_init.sql');
  const warnSql = readProjectFile('migrations/0006_warning_target.sql');

  assert.doesNotMatch(initSql, /\bwarning_target\b/);
  assert.match(warnSql, /ADD COLUMN warning_target/i);
});

test('auto_setup.mjs and build_exe.mjs support --relogin, --backup-sql, API Token auth, and remote --yes flags', () => {
  const autoSetup = readProjectFile('scripts/auto_setup.mjs');
  const buildExe = readProjectFile('scripts/build_exe.mjs');

  assert.match(autoSetup, /--remote --yes/);
  assert.match(autoSetup, /hasCliFlag\('relogin'\)/);
  assert.match(autoSetup, /getCliArg\('backup-sql'\)/);
  assert.match(autoSetup, /getCliArg\('cf-token'\)/);
  assert.match(autoSetup, /getCliArg\('cf-account-id'\)/);
  assert.match(autoSetup, /restoreBackupSqlToD1/);

  assert.match(buildExe, /chkRelogin/);
  assert.match(buildExe, /txtCfToken/);
  assert.match(buildExe, /txtCfAccountId/);
  assert.match(buildExe, /txtBackupSql/);
  assert.match(buildExe, /CLOUDFLARE_API_TOKEN/);
  assert.match(buildExe, /--relogin/);
  assert.match(buildExe, /--backup-sql=/);
  assert.match(buildExe, /slugLockedFromConfig/);
});

test('clearWranglerAccountCache removes stale wrangler-account.json and handles missing files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crystal5s-cache-test-'));
  try {
    const cacheDir = path.join(tmpDir, 'node_modules', '.cache', 'wrangler');
    const cacheFile = path.join(cacheDir, 'wrangler-account.json');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cacheFile, '{"account":{"id":"old"}}', 'utf-8');

    assert.equal(clearWranglerAccountCache(tmpDir), true);
    assert.equal(fs.existsSync(cacheFile), false);
    assert.equal(clearWranglerAccountCache(tmpDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('extractPhotoKeysFromBackupSql parses named, positional, quoted, and deduplicated r2_key rows', () => {
  const sampleSql = `
    INSERT OR REPLACE INTO areas (id, code, name) VALUES (1, 'KNI', 'Knitting, Line 1');
    INSERT OR REPLACE INTO photos (id, finding_id, kind, r2_key, uploaded_by, created_at) VALUES (1, 10, 'before', 'findings/10/before_1.jpg', 1, '2026-11-01');
    INSERT INTO "photos" VALUES (2, 10, 'after', 'findings/10/after''s_2.png', 2, '2026-11-02');
    INSERT OR IGNORE INTO photos (r2_key, kind, finding_id) VALUES ('findings/10/before_1.jpg', 'before', 10);
    INSERT INTO photos (id, finding_id, kind, r2_key, uploaded_by, created_at) VALUES (3, 11, 'before', 'findings/11/a,b.webp', 1, '2026-11-03');
  `;

  const keys = extractPhotoKeysFromBackupSql(sampleSql);
  assert.deepEqual(keys, [
    'findings/10/before_1.jpg',
    "findings/10/after's_2.png",
    'findings/11/a,b.webp',
  ]);
});

test('guessPhotoContentType and isR2NotEnabledError detect types and error 10042', () => {
  assert.equal(guessPhotoContentType('findings/1/img.jpg'), 'image/jpeg');
  assert.equal(guessPhotoContentType('findings/1/img.png'), 'image/png');
  assert.equal(guessPhotoContentType('findings/1/img.webp'), 'image/webp');
  assert.equal(guessPhotoContentType('findings/1/img.gif'), 'image/gif');
  assert.equal(guessPhotoContentType('findings/1/img.svg'), 'image/svg+xml');

  assert.equal(isR2NotEnabledError('Please enable R2 through the Cloudflare Dashboard. [code: 10042]'), true);
  assert.equal(isR2NotEnabledError('Bucket already exists'), false);
});

test('auto_setup.mjs and migrate_r2_photos.mjs clear Wrangler cache, enforce CLOUDFLARE_ACCOUNT_ID, and handle remote R2', () => {
  const autoSetup = readProjectFile('scripts/auto_setup.mjs');
  const migrateR2 = readProjectFile('scripts/migrate_r2_photos.mjs');
  const batFile = readProjectFile('Di_Chuyen_Anh_R2_Cloudflare.bat');

  assert.match(autoSetup, /clearWranglerAccountCache/);
  assert.match(autoSetup, /CLOUDFLARE_ACCOUNT_ID/);
  assert.match(autoSetup, /isR2NotEnabledError/);

  assert.match(migrateR2, /clearWranglerAccountCache/);
  assert.match(migrateR2, /extractPhotoKeysFromBackupSql/);
  assert.match(migrateR2, /resolveWranglerInvocation/);
  assert.match(migrateR2, /extractJsonArrayFromCliOutput/);
  assert.match(migrateR2, /'--command'/);
  assert.match(migrateR2, /'--file'/);
  assert.match(migrateR2, /'r2',\s*'object',\s*'get'/);
  assert.match(migrateR2, /'r2',\s*'object',\s*'put'/);
  assert.match(migrateR2, /'--remote'/);
  assert.match(migrateR2, /isR2NotEnabledError/);
  assert.doesNotMatch(migrateR2, /shell:\s*true/);

  assert.match(batFile, /\r\n/);
  assert.equal(/[^\r]\n/.test(batFile), false);
  assert.match(batFile, /\bpause\b/i);
});

test('resolveWranglerInvocation prefers local wrangler, then npx-cli, then quoted shell fallback on Windows', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crystal5s-wrangler-inv-'));
  try {
    const rootWithLocal = path.join(tmpDir, 'with-local');
    const localWranglerPath = path.join(rootWithLocal, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    fs.mkdirSync(path.dirname(localWranglerPath), { recursive: true });
    fs.writeFileSync(localWranglerPath, '// mock', 'utf-8');

    const rootNoLocal = path.join(tmpDir, 'no-local');
    fs.mkdirSync(rootNoLocal, { recursive: true });

    const nodeBinDir = path.join(tmpDir, 'node-bin');
    const fakeNodeExe = path.join(nodeBinDir, 'node.exe');
    const fakeNpxCli = path.join(nodeBinDir, 'node_modules', 'npm', 'bin', 'npx-cli.js');
    fs.mkdirSync(path.dirname(fakeNpxCli), { recursive: true });
    fs.writeFileSync(fakeNodeExe, '', 'utf-8');
    fs.writeFileSync(fakeNpxCli, '// mock npx-cli', 'utf-8');

    const sqlArgs = ['d1', 'execute', 'cetvn-5s-db', '--command', 'SELECT r2_key FROM photos ORDER BY id ASC'];

    const localInv = resolveWranglerInvocation(rootWithLocal, sqlArgs, fakeNodeExe, 'win32');
    assert.equal(localInv.mode, 'local-wrangler');
    assert.equal(localInv.shell, false);
    assert.equal(localInv.command, fakeNodeExe);
    assert.deepEqual(localInv.args, [localWranglerPath, ...sqlArgs]);

    const npxInv = resolveWranglerInvocation(rootNoLocal, sqlArgs, fakeNodeExe, 'win32');
    assert.equal(npxInv.mode, 'npx-cli');
    assert.equal(npxInv.shell, false);
    assert.equal(npxInv.command, fakeNodeExe);
    assert.deepEqual(npxInv.args, [fakeNpxCli, '--yes', 'wrangler', ...sqlArgs]);

    const missingExecPath = path.join(tmpDir, 'isolated-node', 'node.exe');
    const fallbackInv = resolveWranglerInvocation(rootNoLocal, sqlArgs, missingExecPath, 'win32');
    assert.equal(fallbackInv.mode, 'shell-fallback');
    assert.equal(fallbackInv.shell, true);
    assert.equal(fallbackInv.command, 'npx');
    assert.equal(fallbackInv.args.at(-1), '"SELECT r2_key FROM photos ORDER BY id ASC"');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('extractJsonArrayFromCliOutput parses JSON arrays even with leading warning banners', () => {
  const clean = extractJsonArrayFromCliOutput('[{"results":[{"r2_key":"a.jpg"}]}]');
  assert.deepEqual(clean, [{ results: [{ r2_key: 'a.jpg' }] }]);

  const withBanner = extractJsonArrayFromCliOutput(`
▲ [WARNING] \`cf\` 1.0 is now Cloudflare's recommended default CLI.

  Use it alongside Wrangler for account and platform resource tasks.

[
  {
    "results": [
      { "r2_key": "f/1/before/x.jpg" }
    ],
    "success": true
  }
]
`);
  assert.deepEqual(withBanner, [{ results: [{ r2_key: 'f/1/before/x.jpg' }], success: true }]);

  assert.equal(extractJsonArrayFromCliOutput('X [ERROR] Unknown arguments: r2_key'), null);
  assert.equal(extractJsonArrayFromCliOutput(''), null);
});
