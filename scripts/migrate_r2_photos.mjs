// Crystal 5S Audit — Automated R2 Photo Migration Tool (Browser OAuth, Zero S3 Keys Required)
// Copies 100% of Before/After photos (preserving exact r2_key) from an old Cloudflare account's
// R2 bucket to a new Cloudflare account's R2 bucket via Wrangler OAuth (`wrangler login`).

import { execSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  parseWranglerWhoami,
  buildWranglerEnv,
  clearWranglerAccountCache,
  extractPhotoKeysFromBackupSql,
  guessPhotoContentType,
  isR2NotEnabledError,
  resolveWranglerInvocation,
  extractJsonArrayFromCliOutput,
} from './lib/setupHelpers.mjs';

const ROOT = process.cwd();
const WRANGLER_PATH = path.join(ROOT, 'wrangler.jsonc');

function ask(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(q, (ans) => {
      rl.close();
      try {
        process.stdin.pause();
      } catch {}
      resolve(ans.trim());
    });
  });
}

function getCliArg(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).replace(/^['"]|['"]$/g, '').trim() : null;
}

function hasCliFlag(name) {
  return process.argv.includes(`--${name}`);
}

function readDefaultsFromWrangler() {
  try {
    const raw = fs.readFileSync(WRANGLER_PATH, 'utf-8');
    const dbMatch = raw.match(/"database_name"\s*:\s*"([^"]+)"/);
    const bucketMatch = raw.match(/"bucket_name"\s*:\s*"([^"]+)"/);
    return {
      dbName: dbMatch ? dbMatch[1] : 'cetvn-5s-db',
      bucketName: bucketMatch ? bucketMatch[1] : 'cetvn-5s-photos',
    };
  } catch {
    return {
      dbName: 'cetvn-5s-db',
      bucketName: 'cetvn-5s-photos',
    };
  }
}

function execWrangler(args, env = process.env) {
  return new Promise((resolve) => {
    const inv = resolveWranglerInvocation(ROOT, args);
    const child = spawn(inv.command, inv.args, {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: inv.shell,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout, stderr, output: `${stdout}\n${stderr}` });
    });
    child.on('error', (err) => {
      resolve({ code: 1, stdout, stderr: err.message, output: `${stdout}\n${err.message}` });
    });
  });
}

function runInteractiveWrangler(args, env = process.env) {
  try {
    process.stdin.pause();
  } catch {}
  const inv = resolveWranglerInvocation(ROOT, args);
  const res = spawnSync(inv.command, inv.args, {
    cwd: ROOT,
    env,
    stdio: 'inherit',
    shell: inv.shell,
  });
  if (res.error) {
    throw new Error(`Không chạy được Wrangler (${args.join(' ')}): ${res.error.message}`);
  }
  if (typeof res.status === 'number' && res.status !== 0) {
    throw new Error(`Lệnh "wrangler ${args.join(' ')}" kết thúc với mã lỗi ${res.status}.`);
  }
}

async function runPool(items, concurrency, workerFn) {
  let cursor = 0;
  const results = new Array(items.length);
  const workerCount = Math.min(concurrency, Math.max(1, items.length));

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await workerFn(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function keyToLocalPath(cacheDir, r2Key) {
  const segments = String(r2Key)
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..')
    .map((s) => s.replace(/[<>:"|?*]/g, '_'));
  if (segments.length === 0) {
    segments.push('unnamed_object.bin');
  }
  return path.join(cacheDir, 'objects', ...segments);
}

function loadManifest(manifestPath, defaults) {
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      return {
        sourceBucket: parsed.sourceBucket || defaults.sourceBucket,
        keys: Array.isArray(parsed.keys) ? parsed.keys : [],
        downloaded: parsed.downloaded && typeof parsed.downloaded === 'object' ? parsed.downloaded : {},
        uploaded: parsed.uploaded && typeof parsed.uploaded === 'object' ? parsed.uploaded : {},
      };
    } catch {}
  }
  return {
    sourceBucket: defaults.sourceBucket,
    keys: [],
    downloaded: {},
    uploaded: {},
  };
}

function saveManifest(manifestPath, manifest) {
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
}

async function inspectWhoami(env = process.env) {
  clearWranglerAccountCache(ROOT);
  const res = await execWrangler(['whoami'], env);
  return parseWranglerWhoami(res.output);
}

async function ensureAccountLogin(roleLabel, disallowAccountId = null) {
  let info = await inspectWhoami(process.env);

  if (info.authenticated) {
    console.log(
      `\nℹ Tài khoản Cloudflare đang đăng nhập: ${info.email || info.accountName || 'Đã xác thực'}${
        info.accountId ? ` (Account ID: ${info.accountId})` : ''
      }`
    );

    if (disallowAccountId && info.accountId === disallowAccountId) {
      console.log(`⚠ Tài khoản hiện tại trùng với tài khoản NGUỒN. Cần đăng nhập sang ${roleLabel}!`);
      try {
        await execWrangler(['logout'], process.env);
      } catch {}
      clearWranglerAccountCache(ROOT);
      runInteractiveWrangler(['login'], process.env);
      clearWranglerAccountCache(ROOT);
      info = await inspectWhoami(process.env);
    } else if (process.stdin.isTTY) {
      const ans = await ask(
        `Đây có phải ${roleLabel} không? [1] Đúng, dùng tài khoản này / [2] Đăng xuất & đăng nhập tài khoản khác (Mặc định = 1): `
      );
      if (ans === '2') {
        try {
          await execWrangler(['logout'], process.env);
        } catch {}
        clearWranglerAccountCache(ROOT);
        runInteractiveWrangler(['login'], process.env);
        clearWranglerAccountCache(ROOT);
        info = await inspectWhoami(process.env);
      }
    }
  } else {
    console.log(`\n▶ Chưa đăng nhập Cloudflare. Đang mở trình duyệt để đăng nhập ${roleLabel}...`);
    clearWranglerAccountCache(ROOT);
    runInteractiveWrangler(['login'], process.env);
    clearWranglerAccountCache(ROOT);
    info = await inspectWhoami(process.env);
  }

  if (!info.authenticated) {
    throw new Error(`Không thể xác thực ${roleLabel} trên Cloudflare.`);
  }

  console.log(
    `✔ Đã xác nhận ${roleLabel}: ${info.email || info.accountName || 'OK'}${
      info.accountId ? ` (${info.accountId})` : ''
    }`
  );
  return info;
}

async function queryPhotoKeysFromRemoteD1(sourceDb, sourceEnv) {
  // Check if source account has sourceDb and verify its UUID
  const listRes = await execWrangler(['d1', 'list', '--json'], sourceEnv);
  if (listRes.code === 0) {
    const dbs = extractJsonArrayFromCliOutput(listRes.stdout);
    const found = Array.isArray(dbs) ? dbs.find((d) => d.name === sourceDb) : null;
    if (Array.isArray(dbs) && !found) {
      console.warn(`⚠ Không thấy D1 "${sourceDb}" trên tài khoản nguồn.`);
    }
  }

  const queryRes = await execWrangler(
    [
      'd1',
      'execute',
      sourceDb,
      '--remote',
      '--yes',
      '--json',
      '--command',
      'SELECT r2_key FROM photos ORDER BY id ASC',
    ],
    sourceEnv
  );
  if (queryRes.code !== 0) {
    throw new Error(`Không đọc được danh sách ảnh từ D1 "${sourceDb}": ${queryRes.output}`);
  }

  const parsed = extractJsonArrayFromCliOutput(queryRes.stdout);
  if (!parsed) {
    throw new Error(
      `Không phân tích được JSON kết quả D1 "${sourceDb}": ${queryRes.output.slice(0, 400)}`
    );
  }
  const rows = parsed[0]?.results ? parsed[0].results : [];
  const keys = [];
  const seen = new Set();
  for (const r of rows) {
    const k = typeof r?.r2_key === 'string' ? r.r2_key.trim() : '';
    if (k && !seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }
  return keys;
}

async function ensureDestinationBucket(destBucket, destEnv, destAccountId) {
  const createRes = await execWrangler(['r2', 'bucket', 'create', destBucket], destEnv);
  if (
    createRes.code === 0 ||
    createRes.output.includes('already exists') ||
    createRes.output.includes('10004')
  ) {
    console.log(`✔ Kho ảnh R2 đích "${destBucket}" đã sẵn sàng.`);
    return;
  }

  if (isR2NotEnabledError(createRes.output)) {
    const r2Url = destAccountId
      ? `https://dash.cloudflare.com/${destAccountId}/r2/overview`
      : 'https://dash.cloudflare.com/?to=/:account/r2/overview';
    console.log('\n⚠ Tài khoản Cloudflare MỚI chưa kích hoạt R2 Object Storage (miễn phí 10 GB/tháng).');
    console.log(`   🌐 Đang mở trang R2 Dashboard: ${r2Url}`);
    console.log('   👉 Hãy bấm "Enable R2" / "Get Started" (gói Free), sau đó quay lại nhấn Enter.');
    if (process.stdin.isTTY) {
      try {
        execSync(`start ${r2Url}`, { stdio: 'ignore', shell: 'cmd.exe' });
      } catch {}
      await ask('   Nhấn Enter sau khi đã kích hoạt R2 trên Cloudflare Dashboard...');
      const retryRes = await execWrangler(['r2', 'bucket', 'create', destBucket], destEnv);
      if (
        retryRes.code === 0 ||
        retryRes.output.includes('already exists') ||
        retryRes.output.includes('10004')
      ) {
        console.log(`✔ Đã tạo kho ảnh R2 đích "${destBucket}" thành công!`);
        return;
      }
      throw new Error(`Không thể tạo bucket R2 đích "${destBucket}": ${retryRes.output}`);
    }
  }

  throw new Error(`Không thể tạo/kiểm tra bucket R2 đích "${destBucket}": ${createRes.output}`);
}

async function main() {
  console.log('======================================================================');
  console.log('   CRYSTAL 5S AUDIT — DI CHUYỂN TOÀN BỘ ẢNH R2 SANG CLOUDFLARE MỚI');
  console.log('   (Đăng nhập trình duyệt OAuth — KHÔNG cần S3 Access Key / Secret)');
  console.log('======================================================================');

  const defaults = readDefaultsFromWrangler();
  const stepMode = (getCliArg('step') || 'all').toLowerCase();
  let backupSqlPath = getCliArg('backup-sql') || '';
  const sourceBucket = getCliArg('source-bucket') || defaults.bucketName;
  const sourceDb = getCliArg('source-db') || defaults.dbName;
  const destBucket = getCliArg('dest-bucket') || defaults.bucketName || sourceBucket;
  const cacheDir = path.resolve(ROOT, getCliArg('cache-dir') || '.r2_migration_cache');
  const concurrencyRaw = parseInt(getCliArg('concurrency') || '3', 10);
  const concurrency = Number.isFinite(concurrencyRaw)
    ? Math.max(1, Math.min(6, concurrencyRaw))
    : 3;
  const dryRun = hasCliFlag('dry-run');

  const manifestPath = path.join(cacheDir, 'manifest.json');
  const manifest = loadManifest(manifestPath, { sourceBucket });

  let sourceInfo = null;
  let downloadedCount = 0;
  let downloadFailed = [];

  // ── PHASE 1: EXPORT FROM OLD CLOUDFLARE R2 ──
  if (stepMode === 'all' || stepMode === 'export') {
    console.log('\n▶ GIAI ĐOẠN 1/2: TẢI ẢNH TỪ KHO R2 CLOUDFLARE CŨ');
    sourceInfo = await ensureAccountLogin('Tài khoản Cloudflare CŨ (chứa ảnh R2 gốc)');
    const sourceEnv = buildWranglerEnv(process.env, { cfAccountId: sourceInfo.accountId || '' });

    if (!backupSqlPath && manifest.keys.length === 0 && process.stdin.isTTY) {
      const sqlInput = await ask(
        '\nNhập đường dẫn file backup .sql để lấy danh sách ảnh (Enter để tự truy vấn D1 cũ): '
      );
      if (sqlInput) {
        backupSqlPath = sqlInput.replace(/^['"]|['"]$/g, '');
      }
    }

    let keys = manifest.keys;
    if (backupSqlPath) {
      const resolvedSql = path.isAbsolute(backupSqlPath)
        ? backupSqlPath
        : path.join(ROOT, backupSqlPath);
      if (!fs.existsSync(resolvedSql)) {
        throw new Error(`Không tìm thấy file backup SQL tại: ${resolvedSql}`);
      }
      const rawSql = fs.readFileSync(resolvedSql, 'utf-8');
      keys = extractPhotoKeysFromBackupSql(rawSql);
      console.log(`✔ Đã đọc ${keys.length} mã ảnh (r2_key) từ file backup SQL.`);
    } else if (keys.length === 0) {
      console.log(`▶ Đang truy vấn danh sách r2_key từ D1 "${sourceDb}" trên tài khoản cũ...`);
      keys = await queryPhotoKeysFromRemoteD1(sourceDb, sourceEnv);
      console.log(`✔ Đã tìm thấy ${keys.length} mã ảnh từ D1 "${sourceDb}".`);
    } else {
      console.log(`ℹ Tiếp tục sử dụng danh sách ${keys.length} ảnh đã lưu từ phiên trước.`);
    }

    if (keys.length === 0) {
      console.log('\nℹ Không có ảnh nào cần di chuyển (0 bản ghi trong bảng photos).');
      return;
    }

    if (dryRun) {
      console.log(`\n[DRY-RUN] Sẽ tải từ "${sourceBucket}" -> đẩy lên "${destBucket}": ${keys.length} ảnh.`);
      console.log('Mẫu tối đa 10 key đầu tiên:', keys.slice(0, 10));
      return;
    }

    manifest.sourceBucket = sourceBucket;
    manifest.keys = keys;
    saveManifest(manifestPath, manifest);

    let completed = 0;
    const total = keys.length;
    console.log(`\n▶ Bắt đầu tải ${total} ảnh từ bucket "${sourceBucket}" (luồng song song: ${concurrency})...`);

    await runPool(keys, concurrency, async (r2Key) => {
      const localFile = keyToLocalPath(cacheDir, r2Key);
      fs.mkdirSync(path.dirname(localFile), { recursive: true });

      if (manifest.downloaded[r2Key] && fs.existsSync(localFile) && fs.statSync(localFile).size > 0) {
        downloadedCount++;
        completed++;
        return;
      }

      let ok = false;
      let lastErr = '';
      for (let attempt = 0; attempt <= 2; attempt++) {
        const res = await execWrangler(
          ['r2', 'object', 'get', `${sourceBucket}/${r2Key}`, '--file', localFile, '--remote'],
          sourceEnv
        );
        if (res.code === 0 && fs.existsSync(localFile) && fs.statSync(localFile).size > 0) {
          ok = true;
          break;
        }
        lastErr = res.output.trim();
      }

      completed++;
      if (ok) {
        manifest.downloaded[r2Key] = true;
        downloadedCount++;
        console.log(`   [${completed}/${total}] ✔ Tải xong: ${r2Key}`);
      } else {
        downloadFailed.push({ key: r2Key, error: lastErr.slice(0, 180) });
        console.warn(`   [${completed}/${total}] ⚠ Lỗi tải ${r2Key}: ${lastErr.slice(0, 140)}`);
      }
      saveManifest(manifestPath, manifest);
    });

    console.log(`\n✔ Hoàn tất tải về máy: ${downloadedCount}/${total} ảnh.`);
    if (stepMode === 'export') {
      return;
    }
  }

  // ── PHASE 2: IMPORT INTO NEW CLOUDFLARE R2 ──
  if (stepMode === 'all' || stepMode === 'import') {
    console.log('\n▶ GIAI ĐOẠN 2/2: TẢI ẢNH LÊN KHO R2 CLOUDFLARE MỚI');
    const keys = manifest.keys || [];
    if (keys.length === 0) {
      throw new Error('Chưa có danh sách ảnh trong .r2_migration_cache/manifest.json. Hãy chạy --step=export hoặc chế độ mặc định trước.');
    }

    const destInfo = await ensureAccountLogin(
      'Tài khoản Cloudflare MỚI (nhận ảnh R2)',
      sourceInfo?.accountId || null
    );
    const destEnv = buildWranglerEnv(process.env, { cfAccountId: destInfo.accountId || '' });
    const uploadScopeKey = `${destInfo.accountId || 'default'}:${destBucket}`;
    if (!manifest.uploaded[uploadScopeKey]) {
      manifest.uploaded[uploadScopeKey] = {};
    }

    await ensureDestinationBucket(destBucket, destEnv, destInfo.accountId || '');

    let uploadedCount = 0;
    const uploadFailed = [];
    let completed = 0;
    const total = keys.length;

    console.log(`\n▶ Bắt đầu đẩy ${total} ảnh lên bucket "${destBucket}"...`);
    await runPool(keys, concurrency, async (r2Key) => {
      const localFile = keyToLocalPath(cacheDir, r2Key);
      if (manifest.uploaded[uploadScopeKey][r2Key]) {
        uploadedCount++;
        completed++;
        return;
      }
      if (!fs.existsSync(localFile) || fs.statSync(localFile).size === 0) {
        completed++;
        uploadFailed.push({ key: r2Key, error: 'Missing local cached file from export phase' });
        return;
      }

      const ct = guessPhotoContentType(r2Key);
      let ok = false;
      let lastErr = '';
      for (let attempt = 0; attempt <= 2; attempt++) {
        const res = await execWrangler(
          [
            'r2',
            'object',
            'put',
            `${destBucket}/${r2Key}`,
            '--file',
            localFile,
            '--content-type',
            ct,
            '--remote',
          ],
          destEnv
        );
        if (res.code === 0) {
          ok = true;
          break;
        }
        lastErr = res.output.trim();
      }

      completed++;
      if (ok) {
        manifest.uploaded[uploadScopeKey][r2Key] = true;
        uploadedCount++;
        console.log(`   [${completed}/${total}] ✔ Đã tải lên R2 mới: ${r2Key}`);
      } else {
        uploadFailed.push({ key: r2Key, error: lastErr.slice(0, 180) });
        console.warn(`   [${completed}/${total}] ⚠ Lỗi tải lên ${r2Key}: ${lastErr.slice(0, 140)}`);
      }
      saveManifest(manifestPath, manifest);
    });

    console.log('\n======================================================================');
    console.log('   📊 TỔNG KẾT DI CHUYỂN ẢNH R2 CLOUDFLARE');
    console.log('======================================================================');
    console.log(`   • Tổng số mã ảnh (r2_key) : ${keys.length}`);
    if (stepMode === 'all') {
      console.log(`   • Tải về từ R2 cũ         : ${downloadedCount}/${keys.length} (Lỗi: ${downloadFailed.length})`);
    }
    console.log(`   • Tải lên R2 mới          : ${uploadedCount}/${keys.length} (Lỗi: ${uploadFailed.length})`);
    console.log('======================================================================');
    if (uploadFailed.length === 0 && downloadFailed.length === 0) {
      console.log('✔ HOÀN TẤT 100%! Bạn có thể tiếp tục chạy Crystal_5S_Setup.exe để nạp file .sql và deploy Worker.');
    } else {
      console.log('⚠ Một số ảnh bị lỗi; bạn có thể chạy lại lệnh này — hệ thống sẽ tự bỏ qua các ảnh đã xong.');
    }
  }
}

main().catch((err) => {
  console.error(`\n❌ Lỗi di chuyển ảnh R2: ${err.message}`);
  process.exit(1);
});
