import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { makeStepMetadata } from './fixtures/usage.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const hour = Date.UTC(2026, 11, 17, 4);
const mapping = '1 saved-U\n2 saved-B\np saved-P\n\n';

// Some early node:sqlite builds interpret a URI as a literal filename.
const supportsUri = (() => {
  try {
    const db = new DatabaseSync('file::memory:?immutable=1', { readOnly: true });
    db.close();
    return true;
  } catch { return false; }
})();
const previewTest = supportsUri ? test : test.skip;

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
    // Reject sensitive values even when a caller would suppress them at display time.
    const sqlite = require('node:sqlite');
    const { StatementSync } = sqlite;
    sqlite.DatabaseSync = new Proxy(sqlite.DatabaseSync, {
      construct(target, args) {
        if (String(args[0]).startsWith('file:///')) {
          const db = require('node:url').fileURLToPath(args[0]);
          if (fs.lstatSync(db).isSymbolicLink() || fs.existsSync(db + '.migrating')) block();
        }
        return Reflect.construct(target, args);
      },
    });
    const all = StatementSync.prototype.all;
    StatementSync.prototype.all = function (...args) {
      const rows = all.apply(this, args);
      if (/private-marker|private-profile|turnLifecycle|GEMINI_HOME/.test(JSON.stringify(rows))) block();
      return rows;
    };
    require('node:module').syncBuiltinESMExports();
  `);
  function run(args = [], input = '', ok = true) {
    const before = snapshot(home);
    const cli = fileURLToPath(new URL('../packages/cli/bin/agy-family.mjs', import.meta.url));
    const result = spawnSync(process.execPath, ['--require', guard, cli, 'orca-preview', ...args], {
      input, cwd: home, encoding: 'utf8', env: { HOME: home, USERPROFILE: home, ORCA_USER_DATA_PATH: profile },
    });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, ok ? 0 : 1, output);
    assert.doesNotMatch(output, /private-marker|private-profile|saved-|@|session-one|conversation\.db/);
    if (!args.length || !ok) assert.deepEqual(snapshot(home), before);
    return ok ? result.stdout : output;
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
      turn_marker, kind, lifecycle_state, owner_fence, execution_owner, launch_account_json, payload_json, turn_completed_at REAL);`);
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
      const proof = account && JSON.stringify({ accountId: 'saved-' + account, route: 'managed', fence: index,
        accountHome: { variable: 'GEMINI_HOME', path: '/private-marker' } });
      const payload = JSON.stringify({ body: { kind: 'turn', turnId, state: 'completed', startedAt: hour + at, completedAt: hour + end } });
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

test('Orca preview rejects system IDs and requires immutable URI support', t => {
  const { run, session } = fixture(t);
  session();
  assert.match(run(['--map'], '1 system\n\n', false), /--agent antigravity/);
  if (!supportsUri) {
    run(['--map'], mapping);
    assert.match(run([], '', false), /SQLite URI/);
  }
});

previewTest('Orca preview maps locally once, recovers A/P/A on incremental and cold reads, and never syncs', t => {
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

previewTest('Orca preview separates gaps from invisible account changes and rejects stale or unproven turns', t => {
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

previewTest('Orca preview isolates hosts, native IDs and concurrent families without leaking personal IDs', t => {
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

previewTest('Orca preview withholds compression, retains late timestamps, and counts copied history only once', t => {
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

previewTest('Orca preview never touches live WAL/SHM or recreates sidecars after a clean shutdown', t => {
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

previewTest('Orca preview fails closed on a changed schema and masks paths and malformed JSON', t => {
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

previewTest('Orca preview keeps an unrecognized account, route or session version out of family estimates', t => {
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

previewTest('legacy or hidden turns can veto an estimate but cannot claim a step', t => {
  const { session, run, journal, sql } = fixture(t);
  const s = session();
  s.turn(100, 'U'); s.step(500, 7); s.turn(200, 'P', 700);
  run(['--map'], mapping);
  sql(journal, "UPDATE journal_items SET hidden=1 WHERE turn_id='turn-2'");
  assert.match(run(), /未知：7/);
  sql(journal, `UPDATE journal_items SET hidden=0, kind='status',
    payload_json=json_object('body',json_object('kind','status','text','private-marker',
      'turnLifecycle',json_remove(json_extract(payload_json,'$.body'),'$.kind'))) WHERE turn_id='turn-2'`);
  assert.match(run(), /未知：7/);
  sql(journal, "DELETE FROM journal_items WHERE turn_id='turn-1'");
  assert.match(run(), /未知：7/);
});

previewTest('only consistent, proven ACP launches can receive estimates', t => {
  const { session, run, journal, sql } = fixture(t);
  const s = session();
  run(['--map'], mapping);
  const mutations = [
    "payload_json=json_set(payload_json,'$.body.state','running')",
    "payload_json=json_set(payload_json,'$.body.turnId','other')",
    "payload_json=json_remove(payload_json,'$.body.completedAt')",
    "launch_account_json=json_remove(launch_account_json,'$.accountHome')",
    "launch_account_json=json_set(launch_account_json,'$.accountHome.path',1)",
  ];
  for (const [i, mutation] of mutations.entries()) {
    s.turn(1000 * i + 100, 'U'); s.step(1000 * i + 500, 1);
    sql(journal, "UPDATE journal_items SET " + mutation + " WHERE turn_id=?", 'turn-' + (i + 1));
  }
  assert.match(run(), /未知：5/);
  s.turn(6000, 'U'); s.step(6200, 2);
  sql(journal, "UPDATE agent_session_records SET record_json=json_remove(record_json,'$.providerHandleChain[0].handle.transport')");
  assert.match(run(), /未知：7/);
});

previewTest('unclosed turns veto later overlap only, zero duration is local, absent starts remain unsafe', t => {
  const { session, run, journal, sql } = fixture(t);
  const s = session();
  run(['--map'], mapping);
  s.turn(100, 'U'); s.step(500, 7);
  s.turn(1000, 'P', 1000); s.step(1000, 1);
  s.turn(2000, 'P'); s.turn(3100, 'U'); s.step(3300, 3);
  assert.match(run(), /家庭 1：10[\s\S]*未知：1/);
  sql(journal, `UPDATE journal_items SET lifecycle_state='interrupted',turn_completed_at=NULL,
    payload_json=json_set(payload_json,'$.body.state','interrupted','$.body.completedAt',NULL) WHERE turn_id='turn-3'`);
  assert.match(run(), /家庭 1：7[\s\S]*未知：4/);
  sql(journal, "UPDATE journal_items SET payload_json=json_remove(payload_json,'$.body.startedAt') WHERE turn_id='turn-3'");
  assert.match(run(), /未知：11/);
});

previewTest('identical blobs from different accounts cannot be attributed by parent ordering', t => {
  const { session, run } = fixture(t);
  run(['--map'], mapping);
  const a = session(), p = session('personal');
  a.turn(100, 'U'); a.step(500, 7);
  p.turn(100, 'P'); p.step(500, 7);
  assert.match(run(), /家庭 1：0[\s\S]*个人排除：0[\s\S]*未知：7/);
});

previewTest('Orca preview reports empty and partial stores without losing independent safe sessions', t => {
  const { session, run, journal, sql, home, profile } = fixture(t);
  run(['--map'], mapping);
  mkdirSync(join(profile, 'agy-sessions'));
  assert.match(run(), /没有会话库/);
  const good = session();
  good.turn(100, 'U'); good.step(500, 7);
  const bad = session('other-provider');
  bad.turn(100, 'P'); bad.step(600, 2);
  sql(journal, "UPDATE agent_session_records SET record_json='{bad' WHERE session_id='other-provider'");
  assert.match(run(), /家庭 1：7[\s\S]*未知：2/);
  sql(journal, "UPDATE agent_session_records SET record_json='{\"provider\":\"codex\"}' WHERE session_id='other-provider'");
  sql(journal, "UPDATE journal_items SET launch_account_json='{bad' WHERE session_id='other-provider'");
  assert.match(run(), /家庭 1：7[\s\S]*未知：2/);
  writeFileSync(bad.file + '-wal', '');
  linkSync(session('hard-linked').file, join(home, 'link.db'));
  sql(session('stray-db').file, 'DROP TABLE steps');
  const result = run();
  assert.match(result, /家庭 1：7/);
  for (const reason of ['不完整', 'WAL', '链接', '结构']) assert.ok(result.includes(reason), result);
});

for (const kind of ['符号链接', '迁移中']) {
  previewTest('Orca preview reports excluded candidates without opening them: ' + kind, t => {
    const { session, run, home } = fixture(t);
    run(['--map'], mapping);
    const p = session('personal');
    p.turn(100, 'P'); p.step(500, 7); p.step(510, 2);
    if (kind === '符号链接') {
      const target = join(home, 'private-marker.db');
      renameSync(p.file, target);
      try { symlinkSync(target, p.file); }
      catch (error) {
        if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('symlink permission unavailable');
        throw error;
      }
    } else writeFileSync(p.file + '.migrating', '');
    const failed = run([], '', false);
    assert.match(failed, /无安全可读会话库/);
    assert.ok(failed.includes(kind));
    assert.doesNotMatch(failed, /没有会话库|家庭 1：/);
    const a = session();
    a.turn(100, 'U'); a.step(500, 7);
    const partial = run();
    assert.ok(partial.includes(kind + ' × 1'));
    assert.match(partial, /结果不完整[\s\S]*无法排除副本冲突[\s\S]*家庭 1：7[\s\S]*个人排除：0/);
  });
}

previewTest('Orca preview rejects embedded NULs in SQL before Node can truncate identifiers', t => {
  const { session, run, journal, sql } = fixture(t);
  run(['--map'], mapping);
  const s = session();
  s.turn(100, 'U'); s.step(500, 7);
  sql(journal, "UPDATE journal_items SET launch_account_json=json_set(launch_account_json,'$.accountId','saved-U'||char(0)||'other')");
  assert.match(run(), /未知：7/);
  sql(journal, "UPDATE journal_items SET launch_account_json=json_set(launch_account_json,'$.accountId','saved-U')");
  sql(journal, "UPDATE agent_session_records SET record_json=json_set(record_json,'$.providerHandleChain[0].handle.nativeId','conversation'||char(0)||'other')");
  assert.match(run(), /未知：7/);
  sql(journal, `UPDATE agent_session_records SET session_id=session_id||char(0)||'other',
    record_json=json_set(record_json,'$.providerHandleChain[0].handle.nativeId','conversation','$.sessionId',session_id||char(0)||'other');
    UPDATE journal_chat_state SET session_id=session_id||char(0)||'other';
    UPDATE journal_items SET session_id=session_id||char(0)||'other'`);
  assert.match(run(), /未知：7/);
});

previewTest('Orca preview does not coerce string timestamps or textual step types', t => {
  const { session, run, journal, sql } = fixture(t);
  run(['--map'], mapping);
  const s = session();
  s.turn(100, 'U'); s.step(500, 7);
  sql(journal, "UPDATE journal_items SET payload_json=json_set(payload_json,'$.body.completedAt',CAST(turn_completed_at AS TEXT))");
  assert.match(run(), /未知：7/);
  sql(journal, "UPDATE journal_items SET payload_json=json_set(payload_json,'$.body.completedAt',turn_completed_at)");
  assert.match(run(), /家庭 1：7/);
  sql(s.file, `ALTER TABLE steps RENAME TO old;
    CREATE TABLE steps(step_type TEXT,status INTEGER,metadata BLOB,body TEXT);
    INSERT INTO steps SELECT '23',status,metadata,body FROM old`);
  assert.match(run(), /未知：7/);
  sql(s.file, "UPDATE steps SET step_type='15'");
  assert.match(run(), /未知：7/);
  sql(s.file, 'DROP TABLE steps; ALTER TABLE old RENAME TO steps');
  s.step(550, 2, 15, 6); s.step(580, 3, 15, 7);
  assert.match(run(), /家庭 1：7[\s\S]*未知：5/);
});

for (const badFile of [0, 1]) {
  for (const badRow of [0, 1]) {
    previewTest(`invalid metadata aborts estimates (file ${badFile + 1}, row ${badRow + 1})`, t => {
      const { session, profile, run, sql } = fixture(t);
      run(['--map'], mapping);
      // Assign roles in the actual slot discovery order, independent of file creation order.
      const slots = new Map(['session-a', 'session-b'].map(id => [hash(id).slice(0, 32), session(id)]));
      const ordered = readdirSync(join(profile, 'agy-sessions'), { withFileTypes: true }).map(d => slots.get(d.name));
      const family = ordered[1 - badFile], personal = ordered[badFile];
      family.turn(100, 'U'); family.step(500, 7);
      personal.turn(100, 'P');
      const corrupt = () => sql(personal.file, "INSERT INTO steps VALUES(15,6,42,'private-marker')");
      if (badRow === 0) corrupt();
      personal.step(500, 7, 15, 6);
      if (badRow === 1) corrupt();
      const result = run([], '', false);
      assert.match(result, /步骤解析不完整/);
      assert.doesNotMatch(result, /家庭 1：|未知：|已跳过/);
    });
  }
}

previewTest('short session IDs cannot claim steps, and malformed protobuf blocks the preview', t => {
  const { session, run, sql } = fixture(t);
  run(['--map'], mapping);
  const short = session('shortId'), valid = session('valid-id');
  short.turn(100, 'U'); short.step(500, 7);
  valid.turn(100, 'U'); valid.step(510, 3);
  assert.match(run(), /家庭 1：3[\s\S]*未知：7/);
  sql(valid.file, "INSERT INTO steps VALUES(15,3,x'80','private-marker')");
  assert.match(run([], '', false), /步骤解析不完整/);
});
