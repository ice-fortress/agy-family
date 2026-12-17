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
  console.log('用 orca account list 核对已保存的 Antigravity 账号 ID。每行输入「家庭编号 账号ID」或「p 账号ID」。');
  console.log('家庭编号为 1–6，p 表示个人。空行保存并替换本机此配置的映射。请勿输入邮箱或凭据。');
  const lines = createInterface({ input: process.stdin, terminal: false });
  const accounts = {};
  try {
    for await (const line of lines) {
      if (!line.trim()) break;
      const [label, id, extra] = line.trim().split(/\s+/);
      const key = digest(scope + ':' + id);
      if (!group.test(label) || !id || !/^[\w-]{1,200}$/.test(id) || extra || accounts[key]) {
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

// SQLite readOnly may still create or modify a shared WAL index. Immutable is safe only
// for a closed store. Reject sidecars and recheck every file before returning estimates.
function closedFile(path) {
  const st = lstatSync(path, { bigint: true });
  if (!st.isFile() || st.nlink !== 1n ||
      ['-wal', '-shm', '-journal'].some(suffix => lstatSync(path + suffix, { throwIfNoEntry: false }))) {
    throw new Error('unsafe database');
  }
  return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':');
}

function readClosed(path, files, tables, read) {
  files.set(path, closedFile(path));
  const { DatabaseSync } = loadSqliteSync();
  const db = new DatabaseSync(pathToFileURL(path).href + '?immutable=1', { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    const schema = db.prepare('PRAGMA main.table_list').all();
    if (!tables.every(name => schema.some(t => t.name === name && t.type === 'table'))) {
      throw new Error('unsupported tables');
    }
    return read(db);
  } finally { db.close(); }
}

// Orca v1.4.312 internal schema. Project scalars for root turns only, never the
// transcript, current login, account home or raw JSON. A resumed handle must still
// identify one conversation. Keep unmapped windows in the overlap check.
function turnWindows(db, scope, accounts) {
  if (db.prepare('PRAGMA user_version').get().user_version !== 2) throw new Error('unsupported schema');
  const rows = db.prepare(`
    SELECT r.session_id AS id, j.turn_id AS turn,
      json_extract(record_json,'$.providerHandleChain[0].handle.nativeId') AS native,
      json_extract(payload_json,'$.body.startedAt') AS start, turn_completed_at AS end,
      json_extract(launch_account_json,'$.accountId') AS account,
      json_extract(launch_account_json,'$.route') AS route,
      json_type(launch_account_json,'$.fence')='integer' AND coalesce(execution_owner,owner_fence)>0
        AND json_extract(launch_account_json,'$.fence')=coalesce(execution_owner,owner_fence) AS pinned,
      lifecycle_state AS state
    FROM agent_session_records r JOIN journal_chat_state c USING(session_id)
    JOIN journal_items j ON j.session_id=r.session_id AND j.epoch=c.epoch
    WHERE json_extract(record_json,'$.schemaVersion')=2
      AND json_extract(record_json,'$.provider')='antigravity'
      AND json_extract(record_json,'$.sessionId')=r.session_id
      AND json_extract(record_json,'$.location.executionHostId')='local'
      AND json_type(record_json,'$.location.wslDistro')='null'
      AND json_array_length(record_json,'$.providerHandleChain')>0
      AND NOT EXISTS (SELECT 1 FROM json_each(record_json,'$.providerHandleChain') h
        WHERE json_extract(h.value,'$.handle.agent') IS NOT 'antigravity'
           OR json_extract(h.value,'$.handle.nativeId') IS NOT json_extract(record_json,'$.providerHandleChain[0].handle.nativeId'))
      AND root=1 AND hidden=0 AND subagent_row=0 AND turn_marker=1 AND kind='turn'
  `).all();
  const windows = new Map();
  for (const row of rows) {
    if (!row.native || typeof row.native !== 'string') continue;
    const session = 'orca:' + digest(row.id).slice(0, 32) + ':' + row.native + '.db';
    const list = windows.get(session) || [];
    const label = row.pinned && row.state === 'completed' && row.route === 'managed' && typeof row.account === 'string'
      ? accounts[digest(scope + ':' + row.account)] : null;
    list.push({ start: row.start, end: row.end, turn: row.turn, label: group.test(label) ? label : '?' });
    windows.set(session, list);
  }
  // An unbounded turn could overlap any other estimate in the same session.
  for (const [session, list] of windows) {
    if (list.some(w => !w.turn || !Number.isSafeInteger(w.start) || !Number.isSafeInteger(w.end) ||
        w.start <= 0 || w.start >= w.end)) windows.delete(session);
  }
  return windows;
}

async function estimate(profile, scope, accounts) {
  const files = new Map();
  const windows = readClosed(join(profile, 'agent-session-domain.db'), files,
    ['agent_session_records', 'journal_chat_state', 'journal_items'], db => turnWindows(db, scope, accounts));

  // Restrict discovery to native slots in this profile. Do not follow aliases outside it.
  const parent = join(profile, 'agy-sessions');
  if (!lstatSync(parent).isDirectory()) throw new Error('unsupported profile');
  const roots = [];
  for (const slot of readdirSync(parent, { withFileTypes: true })) {
    if (!slot.isDirectory() || !/^[a-f0-9]{32}$/.test(slot.name)) continue;
    const dir = join(parent, slot.name, 'conversations');
    if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
      roots.push({ source: 'orca', rootId: slot.name, dir });
    }
  }

  // Keep the scanner's fork reconciliation and repeated occurrences. Its normal
  // metadata-only projection omits the type needed to withhold compaction calls.
  const compact = new Set();
  const reader = {
    name: 'orca-preview',
    readStepMetadata(path) {
      return readClosed(path, files, ['steps'], db =>
        db.prepare('SELECT step_type, metadata FROM steps WHERE ' + STEP_USAGE_WHERE).all().map(row => {
          if (row.step_type === 23) compact.add(stepFingerprint(row.metadata));
          return row.metadata;
        }));
    },
  };
  const scan = await scanLocalUsage({ roots, reader });
  if (!scan.complete || !scan.scannedDbs) throw new Error('incomplete scan');
  for (const [path, stamp] of files) {
    if (closedFile(path) !== stamp) throw new Error('database changed');
  }

  const totals = { p: 0, '?': 0 };
  for (const label of Object.values(accounts)) if (group.test(label)) totals[label] = 0;
  scan.visitCountedSteps((entry, session, file, fingerprint) => {
    const matches = compact.has(fingerprint) ? [] :
      windows.get(session)?.filter(w => w.start <= entry.ts && entry.ts <= w.end);
    const label = matches?.length === 1 ? matches[0].label : '?';
    totals[label] += entry.input + entry.output + entry.cacheRead;
  });
  return totals;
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

  let totals;
  try { totals = await estimate(profile, scope, accounts); }
  catch { throw new Error('无法安全预览。请完全退出 Orca 后重试，并确认有兼容 v1.4.312 的本机会话库且无 WAL 旁文件。'); }
  console.log('Orca 本机估算（Token，仅本机标准槽位，未上传）');
  for (const [label, value] of Object.entries(totals)) {
    console.log((label === 'p' ? '个人排除' : label === '?' ? '未知' : '家庭 ' + label) + '：' + value);
  }
  console.log('仅估算已映射且唯一匹配的根轮次。缺失、重叠、压缩等计入未知。隐式切号或时间偏移可能误归。');
}
