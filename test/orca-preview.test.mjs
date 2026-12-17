import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { makeStepMetadata } from './fixtures/usage.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const hour = Date.UTC(2026, 11, 17, 4);
const mapping = '1 saved-U\n2 saved-B\np saved-P\n\n';

// Compare every file, including SQLite sidecars and pre-existing sync state.
function snapshot(home) {
  return readdirSync(home, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => {
    const file = join(e.parentPath, e.name);
    return [file, hash(readFileSync(file))];
  }).sort();
}

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'agy-preview-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const profile = join(home, 'private-profile');
  const config = join(home, '.config', 'agy-family');
  mkdirSync(profile);
  mkdirSync(config, { recursive: true });
  for (const name of ['client', 'account-ledger', 'pending-buckets', 'scan-cache', 'replay-totals', 'synced-hashes']) {
    writeFileSync(join(config, name + '.json'), '{"secret":"private-marker"}');
  }
  const guard = join(home, 'guard.cjs');
  writeFileSync(guard, `
    const block = () => process.exit(99);
    global.fetch = require('node:net').Socket.prototype.connect = block;
    const child = require('node:child_process');
    child.spawn = child.exec = child.spawnSync = child.execFileSync = child.execSync = block;
    const fs = require('node:fs'), read = fs.readFileSync;
    fs.readFileSync = (p, ...a) => /oauth-token|acp_token|client\\.json|settings\\.json/.test(String(p)) ? block() : read(p, ...a);
    require('node:module').syncBuiltinESMExports();
  `);
  function run(args = [], input = '', ok = true) {
    const before = snapshot(home);
    const result = spawnSync(process.execPath, ['--require', guard, 'packages/cli/bin/agy-family.mjs', 'orca-preview', ...args], {
      input, encoding: 'utf8', env: { HOME: home, USERPROFILE: home, ORCA_USER_DATA_PATH: profile },
    });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, ok ? 0 : 1, output);
    assert.doesNotMatch(output, /private-marker|private-profile|saved-|@|session-one|conversation\.db/);
    if (!args.length || !ok) assert.deepEqual(snapshot(home), before);
    return output;
  }

  const journal = join(profile, 'agent-session-domain.db');
  function sql(file, query, ...params) {
    const db = new DatabaseSync(file);
    try {
      if (params.length) db.prepare(query).run(...params);
      else db.exec(query);
    } finally { db.close(); }
  }
  sql(journal, `PRAGMA user_version=2;
    CREATE TABLE agent_session_records(session_id TEXT PRIMARY KEY, record_json TEXT);
    CREATE TABLE journal_chat_state(session_id TEXT PRIMARY KEY, epoch TEXT);
    CREATE TABLE journal_items(session_id, epoch, item_id, turn_id, root, hidden, subagent_row,
      turn_marker, kind, lifecycle_state, owner_fence, execution_owner, launch_account_json, payload_json, turn_completed_at);`);
  function session(id = 'session-one', location = { executionHostId: 'local', wslDistro: null }, ids = ['conversation']) {
    const dir = join(profile, 'agy-sessions', hash(id).slice(0, 32), 'conversations');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'conversation.db');
    sql(file, 'CREATE TABLE steps(step_type INTEGER, status INTEGER, metadata BLOB, body TEXT)');
    sql(journal, 'INSERT INTO agent_session_records VALUES(?,?)', id, JSON.stringify({
      schemaVersion: 2, sessionId: id, location, provider: 'antigravity',
      providerHandleChain: ids.map(nativeId => ({ handle: { nativeId, agent: 'antigravity', transport: 'acp' } })),
    }));
    sql(journal, "INSERT INTO journal_chat_state VALUES(?, 'current')", id);
    let index = 0;
    function turn(at, account, end = at + 800) {
      const turnId = 'turn-' + ++index;
      const proof = account && JSON.stringify({ accountId: 'saved-' + account, route: 'managed', fence: index });
      const payload = JSON.stringify({ body: { kind: 'turn', turnId, startedAt: hour + at, completedAt: hour + end } });
      sql(journal, "INSERT INTO journal_items VALUES(?, 'current', ?, ?, 1, 0, 0, 1, 'turn', 'completed', ?, NULL, ?, ?, ?)",
        id, turnId, turnId, index, proof, payload, hour + end);
    }
    function step(at, input, type = 15, status = 3) {
      sql(file, "INSERT INTO steps VALUES(?,?,?,'private-marker')", type, status,
        makeStepMetadata({ tsMs: hour + at, input, output: 0, cacheRead: 0, thinking: 0 }));
    }
    return { file, turn, step };
  }
  return { home, config, profile, journal, sql, run, session };
}

test('Orca preview maps locally once, recovers A/P/A on incremental and cold reads, and never syncs', t => {
  const { run, session, config } = fixture(t);
  const s = session();
  run(['--map'], mapping);
  const saved = readdirSync(config).find(name => name.startsWith('orca-preview'));
  assert.doesNotMatch(readFileSync(join(config, saved), 'utf8'), /saved-|private-profile|@/);
  s.turn(100, 'U'); s.step(500, 7);
  assert.match(run(), /家庭 1：7/);
  s.turn(1100, 'P'); s.step(1500, 2);
  assert.match(run(), /家庭 1：7[\s\S]*个人排除：2/);
  s.turn(2100, 'U'); s.step(2500, 3);
  const cold = run();
  assert.match(cold, /家庭 1：10[\s\S]*个人排除：2[\s\S]*未知：0/);
  assert.equal(run(), cold);
  run(['--map'], '1 secret@example.invalid\n\n', false);
  run(['--map'], '1 saved-U\np saved-U\n\n', false);
  assert.equal(run(), cold);
});

test('Orca preview separates gaps from invisible account changes and rejects stale or unproven turns', t => {
  const { run, session, journal, sql } = fixture(t);
  const s = session();
  s.turn(100, 'U'); s.step(500, 7); s.step(1500, 2); s.turn(2100, 'U'); s.step(2500, 3);
  assert.match(run([], '', false), /--map/);
  run(['--map'], mapping);
  assert.match(run(), /家庭 1：10[\s\S]*未知：2/);
  // No observable difference between an unrecorded mid-turn switch and a real A launch.
  s.turn(1100, 'U');
  assert.match(run(), /家庭 1：12[\s\S]*隐式切号/);
  sql(journal, "UPDATE journal_items SET execution_owner=99 WHERE turn_id='turn-3'");
  sql(journal, "UPDATE journal_items SET launch_account_json=NULL WHERE turn_id='turn-1'");
  sql(journal, "UPDATE journal_items SET epoch='old' WHERE turn_id='turn-2'");
  assert.match(run(), /家庭 1：0[\s\S]*未知：12/);
});

test('Orca preview isolates hosts, native IDs and concurrent families without leaking personal IDs', t => {
  const { session, run } = fixture(t);
  run(['--map'], mapping);
  const a = session();
  a.turn(100, 'U'); a.turn(900, 'P'); a.step(500, 7); a.step(900, 2);
  const b = session('session-two', undefined, ['conversation', 'conversation']);
  b.turn(100, 'B'); b.step(500, 4);
  const other = [
    session('session-three', { executionHostId: 'runtime:remote', wslDistro: null }),
    session('session-four', { executionHostId: 'local', wslDistro: 'Ubuntu' }),
    session('session-five', { wslDistro: null }),
    session('session-six', undefined, ['other']),
    session('session-seven', undefined, ['conversation', 'other']),
  ];
  for (const [i, s] of other.entries()) { s.turn(100, 'U'); s.step(600 + i, 1); }
  assert.match(run(), /家庭 1：7[\s\S]*家庭 2：4[\s\S]*个人排除：0[\s\S]*未知：7/);
});

test('Orca preview withholds compression, retains late timestamps, and counts copied history only once', t => {
  const { session, run } = fixture(t);
  run(['--map'], mapping);
  const s = session();
  s.turn(100, 'U'); s.turn(1100, 'P');
  s.step(500, 7, 15, 5); s.step(1500, 2); s.step(1600, 5, 23); s.step(1050, 3);
  assert.match(run(), /家庭 1：7[\s\S]*个人排除：2[\s\S]*未知：8/);
  // Late arrivals retain their original metadata clock. Identical occurrences in a DB count twice.
  s.step(500, 7, 15, 5);
  const fork = session('session-fork');
  copyFileSync(s.file, fork.file);
  fork.turn(2100, 'B'); fork.step(2200, 4);
  const result = run();
  assert.match(result, /家庭 1：14[\s\S]*家庭 2：4[\s\S]*个人排除：2[\s\S]*未知：8/);
  assert.equal(run(), result);
});

test('Orca preview never touches live WAL/SHM or recreates sidecars after a clean shutdown', t => {
  const { session, run, journal } = fixture(t);
  const s = session();
  s.turn(100, 'U'); s.step(500, 7);
  run(['--map'], mapping);
  for (const path of [journal, s.file]) {
    const db = new DatabaseSync(path);
    try {
      db.exec('PRAGMA journal_mode=WAL; CREATE TABLE change_in_wal(value)');
      assert.match(run([], '', false), /WAL/);
    } finally { db.close(); }
    assert.match(run(), /家庭 1：7/);
  }
});

test('Orca preview fails closed on a changed schema and masks paths and malformed JSON', t => {
  const { session, run, sql, journal } = fixture(t);
  const s = session();
  s.turn(100, 'U'); s.step(500, 7);
  run(['--map'], mapping);
  sql(journal, 'PRAGMA user_version=3');
  assert.match(run([], '', false), /无法安全预览/);
  sql(journal, "PRAGMA user_version=2; UPDATE journal_items SET launch_account_json='private-marker'");
  assert.match(run([], '', false), /无法安全预览/);
  sql(journal, 'ALTER TABLE journal_items DROP COLUMN launch_account_json');
  assert.match(run([], '', false), /无法安全预览/);
});

test('Orca preview keeps an unrecognized account, route or session version out of family estimates', t => {
  const { session, run, journal, sql, profile } = fixture(t);
  const s = session();
  s.turn(100, 'X'); s.step(500, 7);
  s.turn(1100, 'U'); s.step(1500, 2);
  run(['--map'], mapping);
  assert.match(run(), /家庭 1：2[\s\S]*未知：7/);
  sql(journal, "UPDATE journal_items SET launch_account_json=json_set(launch_account_json,'$.route','unknown')");
  assert.match(run(), /家庭 1：0[\s\S]*未知：9/);
  sql(journal, "UPDATE journal_items SET launch_account_json=json_set(launch_account_json,'$.route','managed')");
  sql(journal, "UPDATE agent_session_records SET record_json=json_set(record_json,'$.schemaVersion',3)");
  assert.match(run(), /家庭 1：0[\s\S]*未知：9/);
  renameSync(profile, profile + '-old');
  mkdirSync(profile);
  assert.match(run([], '', false), /--map/);
});
