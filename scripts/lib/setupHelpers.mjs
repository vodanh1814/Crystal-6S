/**
 * Pure helper utilities for Crystal 5S Audit CLI/EXE Setup, Cloudflare account
 * switching, R2 photo migration, and D1 backup SQL sanitization.
 */

import fs from 'node:fs';
import path from 'node:path';

export const RESTORE_DELETE_ORDER = [
  'photos',
  'findings',
  'audit_area_scores',
  'audits',
  'historical_monthly_scores',
  'area_item_na',
  'user_areas',
  'yearly_targets',
  'checklist_items',
  'areas',
  'users',
  'app_settings',
];

const RESTORE_TABLE_SET = new Set(RESTORE_DELETE_ORDER);

/**
 * Parses `npx wrangler whoami` output to extract login status, email, account name, and account ID.
 */
export function parseWranglerWhoami(output) {
  const text = String(output || '');
  const trimmed = text.trim();
  if (
    !trimmed ||
    /not authenticated/i.test(trimmed) ||
    /you are not logged in/i.test(trimmed)
  ) {
    return {
      authenticated: false,
      email: null,
      accountName: null,
      accountId: null,
    };
  }

  const emailMatch =
    trimmed.match(/associated with the email\s+([^\s,]+@[^\s,]+\.[^\s.,;]+)/i) ||
    trimmed.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  const email = emailMatch ? emailMatch[1].replace(/[.,;]+$/, '') : null;

  let accountName = null;
  let accountId = null;

  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    // Match Wrangler table rows: │ Account Name │ 32-hex-id │
    const rowMatch = line.match(/[│|]\s*([^│|]+?)\s*[│|]\s*([a-f0-9]{32})\s*[│|]/i);
    if (rowMatch) {
      const candidateName = rowMatch[1].trim();
      if (!/^account\s*name$/i.test(candidateName)) {
        accountName = candidateName;
        accountId = rowMatch[2].trim();
        break;
      }
    }
  }

  if (!accountId) {
    const hexMatch = trimmed.match(/\b([a-f0-9]{32})\b/i);
    if (hexMatch) {
      accountId = hexMatch[1];
    }
  }

  const authenticated = Boolean(
    email ||
      accountId ||
      /logged in/i.test(trimmed) ||
      /api token/i.test(trimmed)
  );

  return {
    authenticated,
    email,
    accountName,
    accountId,
  };
}

/**
 * Builds an environment object for Wrangler subprocesses, injecting
 * CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID when provided.
 */
export function buildWranglerEnv(baseEnv = {}, { cfToken = '', cfAccountId = '' } = {}) {
  const nextEnv = { ...baseEnv };
  const cleanToken = String(cfToken || '').trim();
  const cleanAccountId = String(cfAccountId || '').trim();

  if (cleanToken) {
    nextEnv.CLOUDFLARE_API_TOKEN = cleanToken;
  }
  if (cleanAccountId) {
    nextEnv.CLOUDFLARE_ACCOUNT_ID = cleanAccountId;
  }

  return nextEnv;
}

/**
 * Extracts a standard UUID (e.g. D1 database_id) from Wrangler CLI output.
 */
export function extractD1Uuid(output) {
  const match = String(output || '').match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  );
  return match ? match[0] : null;
}

/**
 * Masks sensitive strings such as API tokens for console logs.
 */
export function maskSecret(val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Sanitizes a Crystal 5S backup SQL dump (`crystal5s_backup_*.sql` or `wrangler d1 export`)
 * so it can be cleanly imported into a Cloudflare D1 remote database via
 * `wrangler d1 execute <db> --remote --yes --file=...`.
 */
export function sanitizeBackupSqlForD1(rawSql) {
  const normalized = String(rawSql || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const rawLines = normalized.split('\n');
  const bodyLines = [];
  const tablesFoundSet = new Set();
  let insertCount = 0;
  let strippedSecrets = 0;

  for (const line of rawLines) {
    const trimmed = line.trim();

    if (!trimmed) {
      continue;
    }

    // Preserve SQL comments
    if (trimmed.startsWith('--')) {
      bodyLines.push(line);
      continue;
    }

    // Strip transaction & pragma statements unsupported on D1 remote execution
    if (
      /^BEGIN(?:\s+TRANSACTION)?\s*;?$/i.test(trimmed) ||
      /^COMMIT\s*;?$/i.test(trimmed) ||
      /^ROLLBACK\s*;?$/i.test(trimmed) ||
      /^PRAGMA\s+(?:foreign_keys|defer_foreign_keys)\s*=.*;?$/i.test(trimmed)
    ) {
      continue;
    }

    // Strip internal Wrangler/SQLite migration & sequence statements
    if (
      /^(?:CREATE\s+TABLE|INSERT(?:\s+OR\s+(?:REPLACE|IGNORE))?\s+INTO|DELETE\s+FROM)\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?(?:d1_migrations|sqlite_sequence)["'`]?\b/i.test(
        trimmed
      )
    ) {
      continue;
    }

    // Strip inline DELETE FROM <table>; lines (we regenerate child-first DELETEs at the top)
    if (/^DELETE\s+FROM\s+["'`]?[a-zA-Z0-9_]+["'`]?\s*;?$/i.test(trimmed)) {
      continue;
    }

    // Make any CREATE TABLE / CREATE INDEX from `wrangler d1 export` idempotent
    if (/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)/i.test(trimmed)) {
      bodyLines.push(line.replace(/^(\s*CREATE\s+TABLE\s+)/i, '$1IF NOT EXISTS '));
      continue;
    }
    if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS\b)/i.test(trimmed)) {
      bodyLines.push(
        line.replace(/^(\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+)/i, '$1IF NOT EXISTS ')
      );
      continue;
    }

    // Strip encrypted secrets from app_settings that cannot decrypt under a new JWT_SECRET
    const appSettingsSecretMatch = trimmed.match(
      /^INSERT(?:\s+OR\s+(?:REPLACE|IGNORE))?\s+INTO\s+["'`]?app_settings["'`]?\b.*\bVALUES\s*\(\s*'(cf_api_token|github_token)'\s*,/i
    );
    if (appSettingsSecretMatch) {
      strippedSecrets += 1;
      bodyLines.push(
        `-- Stripped encrypted secret '${appSettingsSecretMatch[1]}' from app_settings (incompatible with new JWT_SECRET).`
      );
      continue;
    }

    // Track INSERT targets
    const insertMatch = trimmed.match(
      /^INSERT(?:\s+OR\s+(?:REPLACE|IGNORE))?\s+INTO\s+["'`]?([a-zA-Z0-9_]+)["'`]?\b/i
    );
    if (insertMatch) {
      const tableName = insertMatch[1].toLowerCase();
      if (RESTORE_TABLE_SET.has(tableName)) {
        tablesFoundSet.add(tableName);
      }
      insertCount += 1;
    }

    bodyLines.push(line);
  }

  const orderedTablesFound = RESTORE_DELETE_ORDER.filter((tbl) =>
    tablesFoundSet.has(tbl)
  );

  const headerLines = [
    '-- Sanitized Crystal 5S Backup SQL for Cloudflare D1 Restore',
  ];
  if (orderedTablesFound.length > 0) {
    headerLines.push('-- Child-first table cleanup to preserve foreign-key integrity');
    for (const tbl of orderedTablesFound) {
      headerLines.push(`DELETE FROM ${tbl};`);
    }
    headerLines.push('');
  }

  return {
    sql: [...headerLines, ...bodyLines, ''].join('\n'),
    tablesFound: orderedTablesFound,
    insertCount,
    hasUsers: tablesFoundSet.has('users'),
    strippedSecrets,
  };
}

/**
 * Deletes Wrangler's stale cached account selection file so switching Cloudflare
 * accounts does not send API requests to an old account ID (error code 10000).
 */
export function clearWranglerAccountCache(rootDir) {
  const cachePath = path.join(
    rootDir,
    'node_modules',
    '.cache',
    'wrangler',
    'wrangler-account.json'
  );
  if (!fs.existsSync(cachePath)) {
    return false;
  }
  try {
    fs.unlinkSync(cachePath);
    return true;
  } catch {
    return false;
  }
}

function parseSqlTupleValues(tupleBody) {
  const values = [];
  let i = 0;
  const len = tupleBody.length;

  while (i < len) {
    while (i < len && /\s/.test(tupleBody[i])) i++;
    if (i >= len) break;

    if (tupleBody[i] === "'") {
      i++;
      let str = '';
      while (i < len) {
        if (tupleBody[i] === "'") {
          if (i + 1 < len && tupleBody[i + 1] === "'") {
            str += "'";
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          str += tupleBody[i];
          i++;
        }
      }
      values.push(str);
      while (i < len && tupleBody[i] !== ',') i++;
      if (i < len && tupleBody[i] === ',') i++;
    } else {
      let token = '';
      while (i < len && tupleBody[i] !== ',') {
        token += tupleBody[i];
        i++;
      }
      const trimmed = token.trim();
      values.push(/^null$/i.test(trimmed) ? null : trimmed);
      if (i < len && tupleBody[i] === ',') i++;
    }
  }

  return values;
}

function extractSqlTupleStrings(valuesExpr) {
  const tuples = [];
  let inQuote = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < valuesExpr.length; i++) {
    const ch = valuesExpr[i];
    if (inQuote) {
      if (ch === "'") {
        if (i + 1 < valuesExpr.length && valuesExpr[i + 1] === "'") {
          i++;
        } else {
          inQuote = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inQuote = true;
    } else if (ch === '(') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0 && start !== -1) {
        tuples.push(valuesExpr.slice(start, i));
        start = -1;
      }
    }
  }

  return tuples;
}

/**
 * Extracts unique non-empty `r2_key` values from `INSERT INTO photos ...`
 * statements inside a Crystal 5S SQL backup or `wrangler d1 export` dump.
 */
export function extractPhotoKeysFromBackupSql(rawSql) {
  const normalized = String(rawSql || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const keys = [];
  const seen = new Set();
  const stmtRegex =
    /^\s*INSERT(?:\s+OR\s+(?:REPLACE|IGNORE))?\s+INTO\s+["'`]?photos["'`]?\s*(?:\(([^)]*)\))?\s*VALUES\s*(.+?)\s*;?\s*$/gim;

  let match;
  while ((match = stmtRegex.exec(normalized)) !== null) {
    const colListRaw = match[1];
    const valuesExpr = match[2];

    let r2KeyIdx = 3; // Default positional index in photos(id, finding_id, kind, r2_key, uploaded_by, created_at)
    if (colListRaw) {
      const cols = colListRaw
        .split(',')
        .map((c) => c.trim().replace(/^["'`]|["'`]$/g, '').toLowerCase());
      const foundIdx = cols.indexOf('r2_key');
      if (foundIdx === -1) continue;
      r2KeyIdx = foundIdx;
    }

    const tuples = extractSqlTupleStrings(valuesExpr);
    for (const tuple of tuples) {
      const parsed = parseSqlTupleValues(tuple);
      const rawKey = parsed[r2KeyIdx];
      if (typeof rawKey === 'string') {
        const cleanKey = rawKey.trim();
        if (cleanKey && !seen.has(cleanKey)) {
          seen.add(cleanKey);
          keys.push(cleanKey);
        }
      }
    }
  }

  return keys;
}

/**
 * Infers HTTP Content-Type from an R2 photo key's file extension.
 */
export function guessPhotoContentType(r2Key) {
  const ext = path.extname(String(r2Key || '').trim()).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  return 'image/jpeg';
}

/**
 * Detects Cloudflare API error 10042 ("Please enable R2 through the Cloudflare Dashboard").
 */
export function isR2NotEnabledError(output) {
  const text = String(output || '');
  return text.includes('10042') || /please enable r2/i.test(text);
}

function quoteCmdArg(arg) {
  const s = String(arg);
  if (s === '' || /[\s"&|<>^%]/.test(s)) {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return s;
}

/**
 * Resolves the safest Wrangler CLI invocation for a working directory, preferring
 * direct Node execution (`shell: false`) to prevent Windows cmd.exe argument splitting.
 */
export function resolveWranglerInvocation(
  rootDir,
  args = [],
  execPath = process.execPath,
  platform = process.platform
) {
  const argList = Array.isArray(args) ? args.map((a) => String(a)) : [];
  const localWrangler = path.join(rootDir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  if (fs.existsSync(localWrangler)) {
    return {
      command: execPath,
      args: [localWrangler, ...argList],
      shell: false,
      mode: 'local-wrangler',
    };
  }

  const npxCli = path.join(path.dirname(execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  if (fs.existsSync(npxCli)) {
    return {
      command: execPath,
      args: [npxCli, '--yes', 'wrangler', ...argList],
      shell: false,
      mode: 'npx-cli',
    };
  }

  if (platform === 'win32') {
    return {
      command: 'npx',
      args: ['--yes', 'wrangler', ...argList].map(quoteCmdArg),
      shell: true,
      mode: 'shell-fallback',
    };
  }

  return {
    command: 'npx',
    args: ['--yes', 'wrangler', ...argList],
    shell: false,
    mode: 'npx-fallback',
  };
}

/**
 * Extracts and parses the top-level JSON array from Wrangler CLI stdout even if
 * warning banners precede or follow the JSON payload.
 */
export function extractJsonArrayFromCliOutput(rawOutput) {
  const trimmed = String(rawOutput || '').trim();
  if (!trimmed) return null;

  try {
    const direct = JSON.parse(trimmed);
    if (Array.isArray(direct)) return direct;
  } catch {}

  let start = trimmed.indexOf('[');
  while (start !== -1) {
    let end = trimmed.lastIndexOf(']');
    while (end > start) {
      try {
        const sliced = JSON.parse(trimmed.slice(start, end + 1));
        if (Array.isArray(sliced)) return sliced;
      } catch {}
      end = trimmed.lastIndexOf(']', end - 1);
    }
    start = trimmed.indexOf('[', start + 1);
  }

  return null;
}
