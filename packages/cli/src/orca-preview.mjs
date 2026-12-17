// Explicit local preview only. Nothing in this module feeds the sync pipeline.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { loadSqliteSync } from '../../core/src/quiet-sqlite-warning.mjs';
import { orcaDataDir, scanLocalUsage, stepFingerprint, STEP_USAGE_WHERE } from '../../core/src/scanner.mjs';
import { clientConfigDir, readJsonSafe, writeJsonAtomic } from './client-state.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const group = /^[1-6p]$/;

// IDs are supplied once by the user. Never invoke Orca or inspect authentication files.
async function mapAccounts(path, scope) {
  console.log('用 orca account list --agent antigravity 核对已保存的账号 ID。每行输入「家庭编号 账号ID」或「p 账号ID」。');
  console.log('家庭编号为 1–6，p 表示个人。空行保存并替换本机此配置的映射。请勿输入邮箱或凭据。');
  const lines = createInterface({ input: process.stdin, terminal: false });
  const accounts = {};
  try {
    for await (const line of lines) {
      if (!line.trim()) break;
      const [label, id, extra] = line.trim().split(/\s+/);
      const key = digest(scope + ':' + id);
      if (!group.test(label) || !id || /^system$/i.test(id) || !/^[\w-]{1,200}$/.test(id) || extra || accounts[key]) {
        throw new Error('账号映射格式错误或 ID 重复，未保存。');
      }
      accounts[key] = label;
    }
  } finally { lines.close(); }
  if (!Object.keys(accounts).length) throw new Error('未输入账号，映射未更改。');
  try { writeJsonAtomic(path, accounts, 0o600); }
  catch { throw new Error('无法保存本机映射。'); }
  console.log('映射已保存。完全退出 Orca 后运行 agy-family orca-preview。');
}

// Only these messages may cross the CLI boundary. SQLite errors can contain paths.
class PreviewError extends Error {}

// SQLite readOnly may still create or modify a shared WAL index. Immutable is safe only
// for a closed store. Reject sidecars and recheck every file before returning estimates.
function closedFile(path) {
  const st = lstatSync(path, { bigint: true });
  if (!st.isFile() || st.nlink !== 1n) throw new PreviewError('非普通文件或链接');
  if (lstatSync(path + '.migrating', { throwIfNoEntry: false })) throw new PreviewError('迁移中');
  if (['-wal', '-shm', '-journal'].some(suffix => lstatSync(path + suffix, { throwIfNoEntry: false }))) {
    throw new PreviewError('有 WAL、SHM 或回滚日志旁文件');
  }
  return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':');
}

function readClosed(path, files, tables, read) {
  const stamp = closedFile(path);
  const { DatabaseSync } = loadSqliteSync();
  const db = new DatabaseSync(pathToFileURL(path).href + '?immutable=1', { readOnly: true });
  let result;
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    const schema = db.prepare('PRAGMA main.table_list').all();
    if (!tables.every(name => schema.some(t => t.name === name && t.type === 'table'))) {
      throw new PreviewError('表结构不兼容');
    }
    result = read(db);
  } finally { db.close(); }
  files.set(path, stamp);
  return result;
}

// Orca v1.4.312 internal schema. Project scalars for root turns only, never the
// transcript, current login, account home or raw JSON. A resumed handle must still
// identify one conversation. Reject NULs in SQL before older node:sqlite builds
// truncate returned strings. Keep unmapped windows in the overlap check.
function turnWindows(db, scope) {
  if (db.prepare('PRAGMA user_version').get().user_version !== 2) throw new PreviewError('域库版本不兼容');
  const rows = db.prepare(`
    SELECT r.session_id AS id,
      json_extract(record_json,'$.providerHandleChain[0].handle.nativeId') AS native,
      CASE WHEN kind='status' AND json_type(payload_json,'$.body.turnLifecycle.startedAt') IN ('integer','real')
        THEN json_extract(payload_json,'$.body.turnLifecycle.startedAt')
        WHEN kind='turn' AND json_type(payload_json,'$.body.startedAt') IN ('integer','real')
        THEN json_extract(payload_json,'$.body.startedAt') END AS start,
      CASE WHEN json_type(payload_json, CASE kind WHEN 'status' THEN '$.body.turnLifecycle.completedAt'
        ELSE '$.body.completedAt' END) IN ('integer','real')
        AND json_extract(payload_json, CASE kind WHEN 'status' THEN '$.body.turnLifecycle.completedAt'
        ELSE '$.body.completedAt' END)=turn_completed_at THEN turn_completed_at END AS end,
      CASE WHEN hidden=0 AND kind='turn' AND json_extract(payload_json,'$.body.kind')='turn'
        AND lifecycle_state='completed' AND json_extract(payload_json,'$.body.state')=lifecycle_state
        AND length(turn_id)>0 AND instr(turn_id,char(0))=0 AND json_type(payload_json,'$.body.turnId')='text'
        AND json_extract(payload_json,'$.body.turnId')=turn_id
        AND json_extract(launch_account_json,'$.route')='managed'
        AND json_type(launch_account_json,'$.accountId')='text'
        AND length(json_extract(launch_account_json,'$.accountId')) BETWEEN 1 AND 200
        AND instr(json_extract(launch_account_json,'$.accountId'),char(0))=0
        AND json_extract(launch_account_json,'$.accountId') NOT GLOB '*[^A-Za-z0-9_-]*'
        AND json_type(launch_account_json,'$.fence')='integer' AND coalesce(execution_owner,owner_fence)>0
        AND json_extract(launch_account_json,'$.fence')=coalesce(execution_owner,owner_fence)
        AND json_type(launch_account_json,'$.accountHome.kind') IS NULL
        AND json_extract(launch_account_json,'$.accountHome.variable')='GEMINI_HOME'
        AND json_type(launch_account_json,'$.accountHome.path')='text'
        AND length(json_extract(launch_account_json,'$.accountHome.path')) BETWEEN 1 AND 4096
        AND instr(json_extract(launch_account_json,'$.accountHome.path'),char(0))=0
        THEN json_extract(launch_account_json,'$.accountId') END AS account
    FROM agent_session_records r JOIN journal_chat_state c USING(session_id)
    JOIN journal_items j ON j.session_id=r.session_id AND j.epoch=c.epoch
    WHERE CASE WHEN json_valid(record_json) THEN json_extract(record_json,'$.schemaVersion')=2
      AND json_extract(record_json,'$.provider')='antigravity'
      AND typeof(r.session_id)='text' AND length(r.session_id) BETWEEN 8 AND 128
      AND r.session_id NOT GLOB '*[^A-Za-z0-9_-]*'
      AND instr(r.session_id,char(0))=0 AND json_type(record_json,'$.sessionId')='text'
      AND json_extract(record_json,'$.sessionId')=r.session_id
      AND json_extract(record_json,'$.location.executionHostId')='local'
      AND json_type(record_json,'$.location.wslDistro')='null'
      AND json_array_length(record_json,'$.providerHandleChain')>0
      AND json_type(record_json,'$.providerHandleChain[0].handle.nativeId')='text'
      AND length(json_extract(record_json,'$.providerHandleChain[0].handle.nativeId')) BETWEEN 1 AND 512
      AND instr(json_extract(record_json,'$.providerHandleChain[0].handle.nativeId'),char(0))=0
      AND instr(json_extract(record_json,'$.providerHandleChain[0].handle.nativeId'),'/')=0
      AND instr(json_extract(record_json,'$.providerHandleChain[0].handle.nativeId'),char(92))=0
      AND NOT EXISTS (SELECT 1 FROM json_each(record_json,'$.providerHandleChain') h
        WHERE json_extract(h.value,'$.handle.agent') IS NOT 'antigravity'
           OR json_extract(h.value,'$.handle.transport') IS NOT 'acp'
           OR json_extract(h.value,'$.handle.nativeId') IS NOT json_extract(record_json,'$.providerHandleChain[0].handle.nativeId'))
      END AND root=1 AND subagent_row=0 AND turn_marker=1 AND kind IN ('turn','status')
  `).all();
  const windows = new Map();
  for (const row of rows) {
    if (!row.native || typeof row.native !== 'string') continue;
    const session = 'orca:' + digest(row.id).slice(0, 32) + ':' + row.native + '.db';
    const list = windows.get(session) || [];
    // Hidden and legacy rows veto overlap only. An interrupted turn with a known
    // opening cannot invalidate earlier steps. Never infer its end from the next turn.
    const start = Number.isSafeInteger(row.start) && row.start > 0 ? row.start : -Infinity;
    const end = Number.isFinite(start) && Number.isSafeInteger(row.end) && row.end >= start ? row.end : Infinity;
    const proven = Number.isFinite(start) && Number.isFinite(end) && end > start && row.account;
    list.push({ start, end, key: proven ? digest(scope + ':' + row.account) : null });
    windows.set(session, list);
  }
  return windows;
}

async function estimate(profile, scope, accounts) {
  const files = new Map();
  const skipped = new Map();
  function skip(reason) {
    skipped.set(reason, (skipped.get(reason) || 0) + 1);
  }
  const windows = readClosed(join(profile, 'agent-session-domain.db'), files,
    ['agent_session_records', 'journal_chat_state', 'journal_items'], db => turnWindows(db, scope));

  // Restrict discovery to native slots in this profile. Do not follow aliases outside it.
  const parent = join(profile, 'agy-sessions');
  const store = lstatSync(parent, { throwIfNoEntry: false });
  if (store && !store.isDirectory()) throw new PreviewError('槽位目录不是本机普通目录');
  const roots = [];
  for (const slot of store ? readdirSync(parent, { withFileTypes: true }) : []) {
    if (!/^[a-f0-9]{32}$/.test(slot.name)) continue;
    if (!slot.isDirectory()) { skip('非目录或链接'); continue; }
    const dir = join(parent, slot.name, 'conversations');
    const st = lstatSync(dir, { throwIfNoEntry: false });
    if (!st) continue;
    if (!st.isDirectory()) { skip('非目录或链接'); continue; }
    roots.push({ source: 'orca', rootId: slot.name, dir });
  }

  // Keep the scanner's fork reconciliation and repeated occurrences. Its normal
  // metadata-only projection omits the type needed to withhold compaction calls.
  const withheld = new Set();
  const reader = {
    name: 'orca-preview',
    readStepMetadata(path) {
      // Only store access and schema failures are local skips.
      let rows;
      try {
        rows = readClosed(path, files, ['steps'], db => db.prepare(
          "SELECT step_type, status, CASE WHEN typeof(metadata)='blob' THEN metadata END AS metadata FROM steps WHERE " +
          STEP_USAGE_WHERE,
        ).all());
      } catch (error) {
        skip(error instanceof PreviewError ? error.message : '会话库不可读或结构不兼容');
        return [];
      }

      // Bad data must invalidate the scan. Publish no fingerprints until every row is usable.
      const excluded = [];
      const blobs = rows.map(({ step_type, status, metadata }) => {
        if (!metadata?.byteLength) throw new PreviewError('步骤元数据损坏');
        if (step_type !== 15 || (status !== 3 && status !== 5)) excluded.push(stepFingerprint(metadata));
        return metadata;
      });
      for (const fingerprint of excluded) withheld.add(fingerprint);
      return blobs;
    },
  };
  const scan = await scanLocalUsage({
    roots, reader,
    onSkippedDatabase(reason) {
      skip({ symlink: '符号链接', migrating: '迁移中', 'non-file': '非普通文件' }[reason]);
    },
  });
  if (roots.length && !scan.complete) throw new PreviewError('扫描或步骤解析不完整');
  const reasons = [...skipped].map(([reason, count]) => reason + ' × ' + count).join('，');
  if (files.size === 1 && reasons) throw new PreviewError('无安全可读会话库，' + reasons);
  for (const [path, stamp] of files) {
    if (closedFile(path) !== stamp) throw new PreviewError('读取期间数据库发生变化');
  }

  // The scanner elects one copy of fork history. A digest claimed by different
  // accounts must not inherit whichever session happened to be visited first.
  function claim(session, ts) {
    const matches = windows.get(session)?.filter(w => w.start <= ts && ts <= w.end);
    if (!matches?.length) return undefined;
    return matches.length === 1 ? matches[0].key : null;
  }
  const claims = new Map();
  for (const record of Object.values(scan.nextCache)) {
    record.entries.forEach((entry, index) => {
      const key = claim(record.session, entry.ts);
      if (key === undefined) return;
      const fp = record.fingerprints[index];
      if (claims.has(fp) && claims.get(fp) !== key) withheld.add(fp);
      claims.set(fp, key);
    });
  }
  const totals = { p: 0, '?': 0 };
  for (const label of Object.values(accounts)) totals[label] = 0;
  scan.visitCountedSteps((entry, session, _file, fingerprint) => {
    const key = withheld.has(fingerprint) ? null : claim(session, entry.ts);
    const label = accounts[key] || '?';
    totals[label] += entry.input + entry.output + entry.cacheRead;
  });
  return { totals, reasons, empty: files.size === 1 };
}

export async function runOrcaPreview(args) {
  if (args.length > 1 || (args.length && args[0] !== '--map')) throw new Error('用法：agy-family orca-preview [--map]');
  let profile, scope;
  try {
    profile = realpathSync.native(orcaDataDir(homedir(), process.platform, process.env));
    const st = lstatSync(profile, { bigint: true });
    if (!st.isDirectory()) throw new Error();
    // A recreated profile at the same path must not inherit the previous user's choices.
    scope = digest(JSON.stringify([profile, String(st.dev), String(st.ino)]));
  } catch { throw new Error('找不到本机 Orca 配置目录。'); }
  const path = join(clientConfigDir(), 'orca-preview-' + scope + '.json');
  if (args.length) return mapAccounts(path, scope);
  const accounts = readJsonSafe(path);
  if (!accounts || !Object.keys(accounts).length ||
      !Object.entries(accounts).every(([key, label]) => /^[0-9a-f]{64}$/.test(key) && typeof label === 'string' && group.test(label))) {
    throw new Error('请先运行 agy-family orca-preview --map。');
  }

  // Early Node 22 builds cannot open immutable URIs. Never fall back to a writable WAL index.
  try {
    const { DatabaseSync } = loadSqliteSync();
    new DatabaseSync('file::memory:?immutable=1', { readOnly: true }).close();
  } catch { throw new Error('当前 Node 不支持 SQLite URI，请升级到支持的版本后再预览。'); }
  let result;
  try { result = await estimate(profile, scope, accounts); }
  catch (error) {
    const reason = error instanceof PreviewError ? error.message : '域库或目录不可读、字段缺失或记录损坏';
    throw new Error('无法安全预览：' + reason + '。请完全退出 Orca 并核对兼容性，请勿删除旁文件。');
  }
  const { totals, reasons, empty } = result;
  console.log('Orca 本机估算（Token，仅本机标准槽位，未上传）');
  if (empty) console.log('没有会话库。');
  if (reasons) console.log('结果不完整，已跳过：' + reasons + '。跳过的用量不计入未知，无法排除副本冲突。请勿删除旁文件。');
  for (const [label, value] of Object.entries(totals)) {
    console.log((label === 'p' ? '个人排除' : label === '?' ? '未知' : '家庭 ' + label) + '：' + value);
  }
  console.log('仅估算已映射且唯一匹配的根轮次。缺失、重叠、压缩等计入未知。隐式切号或时间偏移可能误归。');
}
