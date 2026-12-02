import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getOrCreateSharedDeviceId, rememberServerSyncInterval } from '../packages/core/src/index.mjs';
import {
  agyHooksPath,
  agySkillPath,
  FAMILY_HOOK_NAME,
  handlePreInvocation,
  alignInstalledDaemonInterval,
  handleStop,
  inspectAntigravityIntegration,
  inspectBackgroundDaemon,
  installAntigravityIntegration,
  installBackgroundDaemon,
  parseFamilySlashCommand,
  uninstallAntigravityIntegration,
  uninstallBackgroundDaemon,
} from '../packages/cli/src/hook.mjs';

test('getOrCreateSharedDeviceId persists a single anonymous ID shared across CLI and IDE extension', () => {
  const home = mkdtempSync(join(tmpdir(), 'agf-dev-'));
  try {
    const id1 = getOrCreateSharedDeviceId({ home });
    const id2 = getOrCreateSharedDeviceId({ home });
    assert.equal(id1, id2);
    assert.match(id1, /^[a-f0-9]{16}$/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('installAntigravityIntegration merges cleanly with existing hooks.json and uninstalls without touching peers', () => {
  const home = mkdtempSync(join(tmpdir(), 'agf-hook-'));
  try {
    const hooksFile = agyHooksPath(home);
    mkdirSync(join(home, '.gemini', 'config'), { recursive: true });
    writeFileSync(
      hooksFile,
      JSON.stringify({ 'agy-bar-tui': { PreInvocation: [{ type: 'command', command: 'echo ok' }] } }, null, 2),
      'utf8',
    );

    const installed = installAntigravityIntegration({
      home,
      executable: '/usr/local/bin/node',
      cliPath: '/opt/agy-family/packages/cli/bin/agy-family.mjs',
      platform: 'darwin',
    });
    assert.equal(installed.installed, true);
    assert.equal(existsSync(agySkillPath(home)), true);

    const merged = JSON.parse(readFileSync(hooksFile, 'utf8'));
    assert.ok(merged['agy-bar-tui'], 'Existing hooks must be preserved');
    assert.ok(merged[FAMILY_HOOK_NAME]?.PreInvocation?.[0]?.command.includes('hook-run pre-invocation'));
    assert.ok(merged[FAMILY_HOOK_NAME]?.Stop?.[0]?.command.includes('hook-run stop'));

    const status = inspectAntigravityIntegration({ home });
    assert.equal(status.hookInstalled, true);
    assert.equal(status.hookEnabled, true);
    assert.equal(status.skillInstalled, true);

    const removed = uninstallAntigravityIntegration({ home });
    assert.equal(removed.removedHook, true);
    assert.equal(removed.removedSkill, true);
    assert.equal(existsSync(agySkillPath(home)), false);

    const after = JSON.parse(readFileSync(hooksFile, 'utf8'));
    assert.ok(after['agy-bar-tui'], 'Peer hooks must survive uninstall');
    assert.equal(after[FAMILY_HOOK_NAME], undefined);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('parseFamilySlashCommand distinguishes bare zero-token commands from natural language questions', () => {
  assert.deepEqual(parseFamilySlashCommand('/family'), { kind: 'status', period: 'today' });
  assert.deepEqual(parseFamilySlashCommand('/family 7d'), { kind: 'status', period: '7d' });
  assert.deepEqual(parseFamilySlashCommand('/family status cycle'), { kind: 'status', period: 'cycle' });
  assert.deepEqual(parseFamilySlashCommand('/family sync'), { kind: 'sync', fullSync: false });
  assert.deepEqual(parseFamilySlashCommand('/family sync --full'), { kind: 'sync', fullSync: true });
  assert.deepEqual(parseFamilySlashCommand('/family audit'), { kind: 'audit' });
  assert.deepEqual(parseFamilySlashCommand('/family ls'), { kind: 'ls' });
  assert.deepEqual(parseFamilySlashCommand('/family open group2'), { kind: 'open', linkOnly: false, group: 'group2', joined: false });
  assert.deepEqual(parseFamilySlashCommand('/family open --joined'), { kind: 'open', linkOnly: false, group: '', joined: true });
  assert.deepEqual(parseFamilySlashCommand('/family join "agyfam://join?d=abc"'), {
    kind: 'join',
    invite: 'agyfam://join?d=abc',
  });
  // Natural language follow-ups must pass through to the model via SKILL.md
  assert.equal(parseFamilySlashCommand('/family 为什么今天消费这么高'), null);
  assert.equal(parseFamilySlashCommand('帮我看一下 family 用量'), null);
});

test('handlePreInvocation renders /family inline with 0 tokens and injects throttled non-blocking over-cap reminder', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agf-pre-'));
  try {
    const cfgDir = join(home, '.config', 'agy-family');
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, 'client.json'),
      JSON.stringify({ url: 'https://fam.example.com', token: 'agf_test', memberId: 'mem_1' }),
      'utf8',
    );
    writeFileSync(
      join(cfgDir, 'last-result.json'),
      JSON.stringify({
        member: {
          id: 'mem_1',
          name: 'Alice',
          capStatus: 'over',
          capReason: 'daily',
          dailyUsedUsd: 12.5,
          dailyCapUsd: 10,
          dailyPct: 125,
        },
      }),
      'utf8',
    );

    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          boardTitle: 'Google 家庭组',
          period: '7d',
          summary: { totalUsd: 42.5, totalCapUsd: 200, onlineCount: 3, memberCount: 4, maxMembers: 6 },
          masterSubscriptionQuota: {
            configured: true,
            planTier: 'Google AI Ultra',
            gemini: { fiveHourPct: 80, weeklyPct: 45, fiveHourResetInMs: 3_600_000, weeklyResetInMs: 86_400_000 },
            thirdParty: { fiveHourPct: 100, weeklyPct: 100 },
          },
          members: [
            { id: 'mem_1', name: 'Alice', role: 'manager', usedUsd: 22.5, capUsd: 50, capPct: 45, capStatus: 'ok', sharePct: 52.9, online: true },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    // 1. Bare /family 7d -> 0-token inline Markdown table + terminate
    const res1 = await handlePreInvocation(
      { invocationNum: 0, lastUserInput: '/family 7d' },
      { home, fetchFn: mockFetch, now: 1_000_000 },
    );
    assert.equal(res1.terminationBehavior, 'terminate');
    const md = res1.injectSteps[0].systemMessage.metadata.user_markdown;
    assert.ok(md.includes('Google 家庭组'));
    assert.ok(md.includes('Alice'));
    assert.ok(md.includes('主号'));
    assert.ok(md.includes('Google AI Ultra'));
    assert.ok(md.includes('80%'));

    // 2. Normal user turn while over cap -> gentle non-blocking reminder once per 30m
    const rem1 = await handlePreInvocation(
      { invocationNum: 0, lastUserInput: 'Fix this bug please' },
      { home, fetchFn: mockFetch, now: 1_000_000 },
    );
    assert.equal(rem1.terminationBehavior, '');
    assert.ok(rem1.injectSteps[0].systemMessage.metadata.user_markdown.includes('$12.50 / $10.00'));

    // Second turn 2 minutes later is cooled down
    const rem2 = await handlePreInvocation(
      { invocationNum: 0, lastUserInput: 'Another prompt' },
      { home, fetchFn: mockFetch, now: 1_000_000 + 120_000 },
    );
    assert.deepEqual(rem2, {});

    // 3. Bare /family ls -> 0-token summary of hosted family groups + joined group
    writeFileSync(
      join(cfgDir, 'hosts.json'),
      JSON.stringify({
        version: 1,
        active: 'group-a',
        hosts: [
          { id: 'group-a', boardTitle: '家庭组 A', url: 'https://group-a.workers.dev', adminKey: 'adm_a' },
          { id: 'group-b', boardTitle: '家庭组 B', url: 'https://group-b.workers.dev', adminKey: 'adm_b' },
        ],
      }),
      'utf8',
    );
    const lsRes = await handlePreInvocation(
      { invocationNum: 0, lastUserInput: '/family ls' },
      { home, fetchFn: mockFetch, now: 1_000_000 },
    );
    assert.equal(lsRes.terminationBehavior, 'terminate');
    const lsMd = lsRes.injectSteps[0].systemMessage.metadata.user_markdown;
    assert.ok(lsMd.includes('家庭组 A'));
    assert.ok(lsMd.includes('https://group-a.workers.dev'));
    assert.ok(lsMd.includes('家庭组 B'));
    assert.ok(lsMd.includes('https://fam.example.com'));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('handleStop follows the board sync interval (default 180s) and the daemon installs at that interval', () => {
  const home = mkdtempSync(join(tmpdir(), 'agf-stop-'));
  try {
    const cfgDir = join(home, '.config', 'agy-family');
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, 'client.json'),
      JSON.stringify({ url: 'https://fam.example.com', token: 'agf_test' }),
      'utf8',
    );
    writeFileSync(
      join(cfgDir, 'sync-schedule.json'),
      JSON.stringify({ intervalSeconds: 45, intervalSource: 'local' }),
      'utf8',
    );

    const spawned = [];
    const fakeSpawn = (exe, args, opts) => {
      spawned.push({ exe, args, opts });
      return { unref() {} };
    };

    handleStop({ home, executable: '/bin/node', cliPath: '/bin/cli.mjs', now: 100_000, spawnFn: fakeSpawn });
    handleStop({ home, executable: '/bin/node', cliPath: '/bin/cli.mjs', now: 110_000, spawnFn: fakeSpawn });
    handleStop({ home, executable: '/bin/node', cliPath: '/bin/cli.mjs', now: 160_000, spawnFn: fakeSpawn });
    handleStop({ home, executable: '/bin/node', cliPath: '/bin/cli.mjs', now: 280_000, spawnFn: fakeSpawn });

    assert.equal(spawned.length, 2);
    assert.deepEqual(spawned[0].args, ['/bin/cli.mjs', 'sync', '--quiet']);
    assert.equal(spawned[0].opts.detached, true);
    assert.equal(spawned[0].opts.env.AGY_FAMILY_SYNC_CLAIMED, '1');

    rememberServerSyncInterval({ home, intervalSeconds: 60, now: 300_000 });
    handleStop({ home, executable: '/bin/node', cliPath: '/bin/cli.mjs', now: 300_000, spawnFn: fakeSpawn });
    handleStop({ home, executable: '/bin/node', cliPath: '/bin/cli.mjs', now: 340_000, spawnFn: fakeSpawn });
    handleStop({ home, executable: '/bin/node', cliPath: '/bin/cli.mjs', now: 360_000, spawnFn: fakeSpawn });
    handleStop({ home, executable: '/bin/node', cliPath: '/bin/cli.mjs', now: 400_000, spawnFn: fakeSpawn });
    assert.equal(spawned.length, 4);

    const inst = installBackgroundDaemon({
      home,
      executable: '/bin/node',
      cliPath: '/bin/cli.mjs',
      intervalSeconds: 60,
      platform: 'darwin',
      dryRunSystemctl: true,
    });
    assert.equal(inst.kind, 'launchd');
    assert.equal(inst.intervalSeconds, 60);
    assert.equal(existsSync(inst.path), true);
    assert.match(readFileSync(inst.path, 'utf8'), /<key>StartInterval<\/key>\s*<integer>60<\/integer>/);
    const same = alignInstalledDaemonInterval({
      home,
      executable: '/bin/node',
      cliPath: '/bin/cli.mjs',
      intervalSeconds: 60,
      platform: 'darwin',
      dryRunSystemctl: true,
    });
    assert.equal(same.aligned, false);
    const moved = alignInstalledDaemonInterval({
      home,
      executable: '/bin/node',
      cliPath: '/bin/cli.mjs',
      intervalSeconds: 180,
      platform: 'darwin',
      dryRunSystemctl: true,
    });
    assert.equal(moved.aligned, true);
    assert.match(readFileSync(inst.path, 'utf8'), /<key>StartInterval<\/key>\s*<integer>180<\/integer>/);
    const rem = uninstallBackgroundDaemon({ home, platform: 'darwin', dryRunSystemctl: true });
    assert.equal(rem.removed, true);
    assert.equal(existsSync(inst.path), false);

    // Windows Task Scheduler + silent VBScript launcher (zero console flash)
    const winInst = installBackgroundDaemon({
      home,
      executable: 'C:\\Program Files\\nodejs\\node.exe',
      cliPath: 'C:\\Users\\Alice\\agy-family.mjs',
      platform: 'win32',
      dryRunSystemctl: true,
    });
    assert.equal(winInst.kind, 'schtasks');
    assert.equal(existsSync(winInst.path), true);
    const vbsContent = readFileSync(winInst.path, 'utf8');
    assert.ok(vbsContent.includes('WScript.Shell'));
    assert.ok(vbsContent.includes('sync --quiet'));
    assert.ok(vbsContent.includes(', 0, False'));
    assert.equal(inspectBackgroundDaemon({ home, platform: 'win32', dryRunSystemctl: true }).installed, true);
    const winRem = uninstallBackgroundDaemon({ home, platform: 'win32', dryRunSystemctl: true });
    assert.equal(winRem.removed, true);
    assert.equal(existsSync(winInst.path), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a 5 second board interval is installed below the old 60 second floor', () => {
  const home = mkdtempSync(join(tmpdir(), 'agf-5s-'));
  try {
    const mac = installBackgroundDaemon({
      home,
      executable: '/bin/node',
      cliPath: '/bin/cli.mjs',
      intervalSeconds: 5,
      platform: 'darwin',
      dryRunSystemctl: true,
    });
    assert.equal(mac.intervalSeconds, 5);
    assert.match(readFileSync(mac.path, 'utf8'), /<integer>5<\/integer>/);

    const linux = installBackgroundDaemon({
      home,
      executable: '/bin/node',
      cliPath: '/bin/cli.mjs',
      intervalSeconds: 3,
      platform: 'linux',
      dryRunSystemctl: true,
    });
    assert.equal(linux.intervalSeconds, 5);
    assert.match(linux.line, /sleep 5/);

    const win = installBackgroundDaemon({
      home,
      executable: 'C:\\Program Files\\nodejs\\node.exe',
      cliPath: 'C:\\Users\\Alice\\agy-family.mjs',
      intervalSeconds: 5,
      platform: 'win32',
      dryRunSystemctl: true,
    });
    assert.equal(win.intervalSeconds, 5);
    assert.match(readFileSync(win.path, 'utf8'), /WScript\.Sleep 5000/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
