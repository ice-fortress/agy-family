import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  aggregateHourlyBuckets,
  agyCliSettingsPath,
  ANTIGRAVITY_OAUTH_CLIENT_SECRET,
  buildSyncPayload,
  mapCloudCodeQuotaSummary,
  pushSyncPayload,
  selectCloudCodeBaseUrl,
  CLOUD_CODE_DAILY_BASE,
  CLOUD_CODE_PROD_BASE,
  syncPersonalAccountQuota,
  decodeInviteInput,
  defaultDesktopAppStoragePaths,
  deriveAnonymousDeviceId,
  detectLocalActiveAccountHash,
  encodeInviteUri,
  estimateUsageUsd,
  extractLocalSubscriptionQuota,
  extractModelsDevRates,
  fetchPersonalCloudCodeQuota,
  formatCompactStatusLineOutput,
  hashEmailSha256,
  ingestStatusLineQuotaPayload,
  inspectStatusLineTap,
  installStatusLineTap,
  isKnownModelRate,
  isTrustedCloudCodeBaseUrl,
  localQuotaCachePath,
  lookupRates,
  maskEmailHint,
  mergeSqliteWalBuffers,
  normalizeBaseUrl,
  normalizeModelName,
  parseStepUsageMetadata,
  probeLiveQuotaViaAgyCli,
  readAntigravitySystemCredentialSecret,
  readLocalActiveEmailHint,
  readLocalAntigravityCredential,
  rememberServerSyncInterval,
  requestWebLoginTicket,
  resolveModelEnum,
  shouldAutoProbeQuota,
  uninstallStatusLineTap,
  WIN_CONPTY_PROBE_PS1,
  writeMasterConfig,
} from '../packages/core/src/index.mjs';

import { makeStepMetadata } from './fixtures/usage.mjs';

test('parseStepUsageMetadata extracts only numeric usage fields and maps model enums', () => {
  const tsMs = Date.UTC(2026, 10, 29, 8, 15, 0);
  const meta = makeStepMetadata({ tsMs, modelEnum: 1535, input: 100_000, output: 10_000, cacheRead: 400_000, thinking: 2_500 });
  const parsed = parseStepUsageMetadata(meta, { source: 'desktop' });
  assert.deepEqual(parsed, {
    ts: tsMs,
    source: 'desktop',
    model: 'Gemini 4 Neon',
    input: 100_000,
    output: 10_000,
    cacheRead: 400_000,
    thinking: 2_500,
  });
  assert.equal(parseStepUsageMetadata(Buffer.from([0xff, 0xff])), null);
});

test('scanLocalUsage + buildSyncPayload reads Desktop and CLI SQLite DBs read-only into privacy-safe hourly buckets', async () => {
  const fakeHome = join(tmpdir(), `agy-family-core-${Date.now()}`);
  const desktopDir = join(fakeHome, '.gemini', 'antigravity', 'conversations');
  const cliDir = join(fakeHome, '.gemini', 'antigravity-cli', 'conversations');
  mkdirSync(desktopDir, { recursive: true });
  mkdirSync(cliDir, { recursive: true });

  const now = Date.UTC(2026, 10, 29, 10, 30, 0);
  const hourTs1 = Date.UTC(2026, 10, 29, 9, 12, 0);
  const hourTs2 = Date.UTC(2026, 10, 29, 9, 45, 0);

  try {
    const d1 = new DatabaseSync(join(desktopDir, 'desktop-conv-1.db'));
    d1.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
    const ins1 = d1.prepare('INSERT INTO steps (step_type, status, metadata) VALUES (?, ?, ?)');
    ins1.run(15, 3, makeStepMetadata({ tsMs: hourTs1, modelEnum: 1535, input: 100_000, output: 10_000, cacheRead: 200_000 }));
    ins1.run(15, 3, makeStepMetadata({ tsMs: hourTs2, modelEnum: 1535, input: 50_000, output: 5_000, cacheRead: 100_000 }));
    ins1.run(4, 3, Buffer.from('user prompt text that must never be read'));
    d1.close();

    const d2 = new DatabaseSync(join(cliDir, 'cli-conv-1.db'));
    d2.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
    d2.prepare('INSERT INTO steps (step_type, status, metadata) VALUES (?, ?, ?)').run(
      15,
      3,
      makeStepMetadata({ tsMs: hourTs2, modelEnum: 1318, input: 200_000, output: 20_000, cacheRead: 0 }),
    );
    d2.close();

    const { payload, scan } = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: deriveAnonymousDeviceId('test-seed'),
      clientKind: 'cli',
      home: fakeHome,
      now,
    });

    assert.equal(scan.supported, true);
    assert.equal(scan.scannedDbs, 2);
    assert.equal(payload.buckets.length, 2);

    const deskBucket = payload.buckets.find((b) => b.source === 'desktop');
    const cliBucket = payload.buckets.find((b) => b.source === 'cli');
    assert.equal(deskBucket.model, 'Gemini 4 Neon');
    assert.equal(deskBucket.steps, 2);
    assert.equal(deskBucket.inputTokens, 150_000);
    assert.equal(deskBucket.outputTokens, 15_000);
    assert.equal(deskBucket.cacheReadTokens, 300_000);
    assert.equal(deskBucket.estUsd, estimateUsageUsd({ model: 'Gemini 4 Neon', input: 150_000, output: 15_000, cacheRead: 300_000 }));

    assert.equal(cliBucket.model, 'Gemini 3.8 Flash');
    assert.equal(cliBucket.steps, 1);
    assert.deepEqual(payload.odometer, {
      dbFiles: 2,
      allTimeSteps: 3,
      allTimeTokens: 685_000,
    });

    // Privacy invariant: payload JSON must never contain paths, DB filenames, or prompt text.
    const serialized = JSON.stringify(payload);
    assert.equal(serialized.includes('desktop-conv-1'), false);
    assert.equal(serialized.includes('user prompt'), false);
    assert.equal(serialized.includes(fakeHome), false);

    // Second scan with cache skips disk DB reads cleanly.
    const second = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: payload.deviceId,
      home: fakeHome,
      fileCache: scan.nextCache,
      now,
    });
    assert.equal(second.scan.scannedDbs, 0);
    assert.equal(second.scan.cachedDbs, 2);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('encodeInviteUri and decodeInviteInput round-trip Chinese names and multiple formats cleanly', () => {
  const uri = encodeInviteUri({
    url: 'https://family.example.com/',
    token: 'agf_secret123',
    memberName: '小明',
    boardTitle: '反重力拼车看板',
  });
  assert.ok(uri.startsWith('agyfam://join?d='));

  const decoded = decodeInviteInput(uri);
  assert.deepEqual(decoded, {
    url: 'https://family.example.com',
    token: 'agf_secret123',
    memberName: '小明',
    boardTitle: '反重力拼车看板',
  });

  const fromPair = decodeInviteInput('http://127.0.0.1:8787 agf_tok999');
  assert.equal(fromPair.url, 'http://127.0.0.1:8787');
  assert.equal(fromPair.token, 'agf_tok999');

  assert.throws(() => decodeInviteInput('not-a-valid-invite'));
});

test('aggregateHourlyBuckets filters out-of-window entries and clamps negative numbers', () => {
  const now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const buckets = aggregateHourlyBuckets(
    [
      { ts: now - 60_000, source: 'desktop', model: 'Claude Opus 4.6', input: -5, output: 1000, cacheRead: 0 },
      { ts: now - 40 * 86_400_000, source: 'desktop', model: 'Claude Opus 4.6', input: 1000, output: 1000, cacheRead: 0 },
    ],
    { now },
  );
  assert.equal(buckets.length, 1);
  assert.equal(buckets[0].inputTokens, 0);
  assert.equal(buckets[0].outputTokens, 1000);
});

test('SQLite WAL mode: live uncheckpointed WAL frames invalidate scan cache and are read by node:sqlite', async () => {
  const fakeHome = join(tmpdir(), `agy-family-wal-${Date.now()}`);
  const desktopDir = join(fakeHome, '.gemini', 'antigravity', 'conversations');
  mkdirSync(desktopDir, { recursive: true });
  const now = Date.UTC(2026, 10, 29, 10, 30, 0);
  const dbPath = join(desktopDir, 'live-wal-conv.db');
  const writerDb = new DatabaseSync(dbPath);

  try {
    writerDb.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;');
    writerDb.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
    const ins = writerDb.prepare('INSERT INTO steps (step_type, status, metadata) VALUES (?, ?, ?)');
    ins.run(15, 3, makeStepMetadata({ tsMs: now - 600_000, modelEnum: 1535, input: 100_000, output: 10_000, cacheRead: 0 }));
    writerDb.exec('PRAGMA wal_checkpoint(TRUNCATE)');

    // Scan 1 (baseline after checkpoint)
    const first = await buildSyncPayload({ refreshPersonalQuota: false, deviceId: 'wal_dev', home: fakeHome, now });
    assert.equal(first.payload.buckets.length, 1);
    assert.equal(first.payload.buckets[0].steps, 1);
    assert.equal(first.payload.buckets[0].inputTokens, 100_000);

    // Insert a second step WITHOUT checkpointing -> lives ONLY in live-wal-conv.db-wal!
    ins.run(15, 3, makeStepMetadata({ tsMs: now - 120_000, modelEnum: 1535, input: 50_000, output: 5_000, cacheRead: 0 }));

    // Scan 2 with node:sqlite + previous fileCache MUST invalidate via -wal stat and see 2 steps
    const second = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'wal_dev',
      home: fakeHome,
      fileCache: first.scan.nextCache,
      now,
    });
    assert.equal(second.scan.scannedDbs, 1);
    assert.equal(second.payload.buckets[0].steps, 2);
    assert.equal(second.payload.buckets[0].inputTokens, 150_000);
  } finally {
    try {
      writerDb.close();
    } catch {}
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('delta sync skips unchanged buckets and transmits only modified buckets until fullSync is requested', async () => {
  const fakeHome = join(tmpdir(), `agy-family-delta-${Date.now()}`);
  const desktopDir = join(fakeHome, '.gemini', 'antigravity', 'conversations');
  mkdirSync(desktopDir, { recursive: true });
  const now = Date.UTC(2026, 10, 29, 10, 30, 0);
  const dbPath = join(desktopDir, 'delta-conv.db');
  const db = new DatabaseSync(dbPath);

  try {
    db.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
    const ins = db.prepare('INSERT INTO steps (step_type, status, metadata) VALUES (?, ?, ?)');
    ins.run(15, 3, makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 8, 10, 0), modelEnum: 1535, input: 100_000, output: 10_000, cacheRead: 0 }));
    ins.run(15, 3, makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 9, 10, 0), modelEnum: 1530, input: 100_000, output: 10_000, cacheRead: 0 }));

    // 1. Initial full sync sends both buckets
    const s1 = await buildSyncPayload({ refreshPersonalQuota: false, deviceId: 'delta_dev', home: fakeHome, now });
    assert.equal(s1.payload.syncMode, 'full');
    assert.equal(s1.payload.buckets.length, 2);

    // 2. Delta sync with unchanged data sends 0 buckets (lightweight heartbeat)
    const s2 = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'delta_dev',
      home: fakeHome,
      fileCache: s1.scan.nextCache,
      syncedHashes: s1.nextSyncedHashes,
      now,
    });
    assert.equal(s2.payload.syncMode, 'delta');
    assert.equal(s2.payload.buckets.length, 0);
    assert.equal(s2.stats.deltaSaved, 2);

    // 3. Adding a step in hour 09:xx sends ONLY that 1 dirty bucket
    ins.run(15, 3, makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 9, 40, 0), modelEnum: 1530, input: 50_000, output: 5_000, cacheRead: 0 }));
    const s3 = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'delta_dev',
      home: fakeHome,
      syncedHashes: s2.nextSyncedHashes,
      now,
    });
    assert.equal(s3.payload.syncMode, 'delta');
    assert.equal(s3.payload.buckets.length, 1);
    assert.equal(s3.payload.buckets[0].model, 'Gemini 4 Hydrogen');
    assert.equal(s3.payload.buckets[0].steps, 2);

    // 4. fullSync: true sends all 2 buckets regardless of syncedHashes
    const s4 = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'delta_dev',
      home: fakeHome,
      syncedHashes: s3.nextSyncedHashes,
      fullSync: true,
      now,
    });
    assert.equal(s4.payload.syncMode, 'full');
    assert.equal(s4.payload.buckets.length, 2);
  } finally {
    try {
      db.close();
    } catch {}
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('unknown model enums receive conservative fallback pricing and invite URI carries optional viewKey', () => {
  assert.equal(resolveModelEnum(1525), 'Gemini 4 Hydrogen');
  assert.equal(resolveModelEnum(1402), 'Claude Opus 5.5');
  assert.equal(normalizeModelName('Model #1525'), 'Gemini 4 Hydrogen');
  assert.equal(isKnownModelRate('Gemini 4 Neon'), true);
  assert.equal(isKnownModelRate('Claude Opus 5.5'), true);
  assert.equal(isKnownModelRate('Model #9999'), false);
  const est = estimateUsageUsd({ model: 'Model #9999', input: 500_000, output: 100_000, cacheRead: 0 });
  assert.equal(est, 2.0);
  assert.equal(estimateUsageUsd({ model: 'Model #9999', input: 500_000, fallback: false }), 0);

  const uriWithKey = encodeInviteUri({
    url: 'https://pool.example.com',
    token: 'agf_tok',
    memberName: '小红',
    boardTitle: '拼车看板',
    viewKey: 'secret-view-2026',
  });
  const decoded = decodeInviteInput(uriWithKey);
  assert.equal(decoded.viewKey, 'secret-view-2026');
  assert.equal(decoded.memberName, '小红');

  // Verify 3-tier pricing priority: Tier 1 customPricing -> Tier 2 models.dev cache -> Tier 3 builtin
  const t3 = lookupRates('Claude Opus 5.5', { useLocalSources: false });
  assert.equal(t3.source, 'builtin');
  assert.equal(t3.input, 4.0);
  assert.equal(t3.cacheRead, 0.2);

  const mockModelsDev = extractModelsDevRates({
    anthropic: {
      models: {
        'claude-opus-5-5': { name: 'Claude Opus 5.5', cost: { input: 3.5, output: 18.0, cache_read: 0.18, cache_write: 4.5 } },
      },
    },
  });
  const t2 = lookupRates('Claude Opus 5.5 (High)', {
    useLocalSources: false,
    pricingCache: { version: 1, source: 'models.dev', rates: mockModelsDev },
  });
  assert.equal(t2.source, 'cache:models.dev');
  assert.equal(t2.input, 3.5);

  const t1 = lookupRates('Claude Opus 5.5 (High)', {
    useLocalSources: false,
    pricingCache: { version: 1, source: 'models.dev', rates: mockModelsDev },
    customPricing: { 'claude-opus-5-5': { input: 1.2, output: 6.0, cacheRead: 0.05 } },
  });
  assert.equal(t1.source, 'custom');
  assert.equal(t1.input, 1.2);
});

test('SHA-256 email binding: detects local CLI/IDE account hash and excludes mid-hour non-family account usage cleanly', async () => {
  const familyHash = hashEmailSha256('  Alice.Family@Gmail.com ');
  const otherHash = hashEmailSha256('work@company.io');
  assert.equal(familyHash.length, 64);
  assert.equal(maskEmailHint('Alice.Family@Gmail.com'), 'al***@gmail.com');

  const uri = encodeInviteUri({
    url: 'https://family.example.com',
    token: 'agf_tok_acct',
    memberName: 'Alice',
    expectedEmailHash: familyHash,
  });
  const decoded = decodeInviteInput(uri);
  assert.equal(decoded.expectedEmailHash, familyHash);
  assert.equal(uri.includes('alice'), false);

  const fakeHome = join(tmpdir(), `agy-family-acct-${Date.now()}`);
  const cliConvDir = join(fakeHome, '.gemini', 'antigravity-cli', 'conversations');
  const geminiDir = join(fakeHome, '.gemini');
  mkdirSync(cliConvDir, { recursive: true });
  const tokFile = join(geminiDir, 'jetski-standalone-oauth-token');
  const ideDbFile = join(fakeHome, 'state.vscdb');

  const now = Date.UTC(2026, 10, 29, 10, 50, 0);
  const convDb = new DatabaseSync(join(cliConvDir, 'acct-conv.db'));

  try {
    // Verify IDE state.vscdb read-only detection
    const ideDb = new DatabaseSync(ideDbFile);
    ideDb.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
    ideDb
      .prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)')
      .run('antigravityAuthStatus', JSON.stringify({ email: 'Alice.Family@Gmail.com' }));
    ideDb.close();
    const ideDetected = await detectLocalActiveAccountHash({
      home: fakeHome,
      clientKind: 'extension',
      ideStateDbPath: ideDbFile,
      now,
    });
    assert.equal(ideDetected.emailHash, familyHash);
    assert.equal(ideDetected.source, 'ide-state');

    convDb.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
    const ins = convDb.prepare('INSERT INTO steps (step_type, status, metadata) VALUES (?, ?, ?)');

    // 1. Logged into family account on CLI: 100k input tokens at 10:05
    writeFileSync(tokFile, JSON.stringify({ id_token_email: 'alice.family@gmail.com' }), 'utf8');
    ins.run(
      15,
      3,
      makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 10, 5, 0), modelEnum: 1535, input: 100_000, output: 10_000, cacheRead: 0 }),
    );

    const s1 = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'acct_dev',
      clientKind: 'cli',
      home: fakeHome,
      expectedEmailHash: familyHash,
      now,
    });
    assert.equal(s1.stats.accountStatus, 'verified');
    assert.equal(s1.stats.pausedByMismatch, false);
    assert.equal(s1.payload.account.emailHash, familyHash);
    assert.equal(s1.payload.buckets.length, 1);
    assert.equal(s1.payload.buckets[0].inputTokens, 100_000);
    assert.equal(s1.payload.buckets[0].steps, 1);

    // 2. Switch CLI to non-family account (`work@company.io`) in the SAME hour (10:20) and burn 250k input tokens (2 steps)
    writeFileSync(tokFile, JSON.stringify({ id_token_email: 'work@company.io' }), 'utf8');
    ins.run(
      15,
      3,
      makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 10, 20, 0), modelEnum: 1535, input: 150_000, output: 15_000, cacheRead: 0 }),
    );
    ins.run(
      15,
      3,
      makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 10, 25, 0), modelEnum: 1535, input: 100_000, output: 10_000, cacheRead: 0 }),
    );

    const s2 = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'acct_dev',
      clientKind: 'cli',
      home: fakeHome,
      expectedEmailHash: familyHash,
      syncedHashes: s1.nextSyncedHashes,
      accountLedger: s1.nextAccountLedger,
      now,
    });
    assert.equal(s2.stats.accountStatus, 'mismatch');
    assert.equal(s2.stats.pausedByMismatch, true);
    assert.match(s2.payload.account.emailHash, /^[a-f0-9]{64}$/);
    assert.notEqual(s2.payload.account.emailHash, otherHash, 'Must not leak unrelated personal email hash on mismatch');
    assert.notEqual(s2.payload.account.emailHash, familyHash);
    assert.equal(s2.payload.buckets.length, 0);
    assert.equal(s2.payload.odometer, null);

    // 3. Switch BACK to family account (`alice.family@gmail.com`) BEFORE running new steps -> 0 dirty buckets (250k stayed excluded!)
    writeFileSync(tokFile, JSON.stringify({ id_token_email: 'alice.family@gmail.com' }), 'utf8');
    const s3 = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'acct_dev',
      clientKind: 'cli',
      home: fakeHome,
      expectedEmailHash: familyHash,
      syncedHashes: s2.nextSyncedHashes,
      accountLedger: s2.nextAccountLedger,
      now,
    });
    assert.equal(s3.stats.accountStatus, 'verified');
    assert.equal(s3.stats.pausedByMismatch, false);
    assert.equal(s3.payload.buckets.length, 0);

    // 4. Run 1 new step on family account (+50k input, +5k output) in the SAME hour (10:40) -> reports 150k total (100k + 50k), NOT 400k!
    ins.run(
      15,
      3,
      makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 10, 40, 0), modelEnum: 1535, input: 50_000, output: 5_000, cacheRead: 0 }),
    );
    const s4 = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'acct_dev',
      clientKind: 'cli',
      home: fakeHome,
      expectedEmailHash: familyHash,
      syncedHashes: s3.nextSyncedHashes,
      accountLedger: s3.nextAccountLedger,
      now,
    });
    assert.equal(s4.stats.accountStatus, 'verified');
    assert.equal(s4.payload.buckets.length, 1);
    assert.equal(s4.payload.buckets[0].inputTokens, 150_000);
    assert.equal(s4.payload.buckets[0].outputTokens, 15_000);
    assert.equal(s4.payload.buckets[0].steps, 2);

    // 5. Unified CLI also reads Antigravity 2.0 Desktop `app_storage.json` (`agy.onboarding.lastLoginUsername`) directly!
    // When Desktop IDE is on `alice.family@gmail.com` AND CLI is switched to `work@company.io`,
    // Desktop family buckets sync while CLI non-family buckets stay excluded!
    const desktopConvDir = join(fakeHome, '.gemini', 'antigravity', 'conversations');
    const appStorageFile = defaultDesktopAppStoragePaths({ home: fakeHome })[0];
    mkdirSync(desktopConvDir, { recursive: true });
    mkdirSync(join(appStorageFile, '..'), { recursive: true });
    writeFileSync(
      appStorageFile,
      JSON.stringify({ 'agy.onboarding.lastLoginUsername': 'Alice.Family@Gmail.com' }),
      'utf8',
    );
    writeFileSync(tokFile, JSON.stringify({ id_token_email: 'work@company.io' }), 'utf8');

    const deskDb = new DatabaseSync(join(desktopConvDir, 'desk-conv.db'));
    deskDb.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
    deskDb
      .prepare('INSERT INTO steps (step_type, status, metadata) VALUES (?, ?, ?)')
      .run(
        15,
        3,
        makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 10, 45, 0), modelEnum: 1535, input: 80_000, output: 8_000, cacheRead: 0 }),
      );
    deskDb.close();
    ins.run(
      15,
      3,
      makeStepMetadata({ tsMs: Date.UTC(2026, 10, 29, 10, 46, 0), modelEnum: 1535, input: 90_000, output: 9_000, cacheRead: 0 }),
    );

    const dualDet = await detectLocalActiveAccountHash({ home: fakeHome, clientKind: 'cli', now });
    assert.equal(dualDet.bySource.desktop, familyHash);
    assert.equal(dualDet.bySource.cli, otherHash);

    const s5 = await buildSyncPayload({
      refreshPersonalQuota: false,
      deviceId: 'acct_dev',
      clientKind: 'cli',
      home: fakeHome,
      expectedEmailHash: familyHash,
      syncedHashes: s4.nextSyncedHashes,
      accountLedger: s4.nextAccountLedger,
      now,
    });
    assert.equal(s5.payload.buckets.length, 1);
    assert.equal(s5.payload.buckets[0].source, 'desktop');
    assert.equal(s5.payload.buckets[0].inputTokens, 80_000);
    assert.equal(s5.payload.account.emailHash, familyHash);
  } finally {
    try {
      convDb.close();
    } catch {}
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('standalone zero-secret statusLine tap: installs & chains existing command, captures master quota with SHA-256 isolation, and restores cleanly on uninstall', () => {
  const fakeHome = join(tmpdir(), `agy-family-sl-${Date.now()}`);
  const settingsDir = join(fakeHome, '.gemini', 'antigravity-cli');
  mkdirSync(settingsDir, { recursive: true });

  const masterEmail = 'master.ultra@gmail.com';
  const otherEmail = 'personal.alt@gmail.com';
  const masterSha256 = hashEmailSha256(masterEmail);
  const now = Date.UTC(2026, 10, 30, 12, 0, 0);

  try {
    // 1. Pre-existing user statusLine command in settings.json must be preserved and chained cleanly
    const settingsFile = agyCliSettingsPath(fakeHome);
    writeFileSync(
      settingsFile,
      JSON.stringify({
        theme: 'dark',
        statusLine: { type: 'command', command: 'echo "my-custom-bar"', enabled: true },
      }),
      'utf8',
    );

    const installed = installStatusLineTap({
      executable: '/usr/local/bin/node',
      cliPath: '/opt/agy-family/packages/cli/bin/agy-family.mjs',
      home: fakeHome,
      platform: 'darwin',
    });
    assert.equal(installed.chained, true);
    assert.equal(installed.chainedCommand, 'echo "my-custom-bar"');
    const st = inspectStatusLineTap({ home: fakeHome });
    assert.equal(st.installed, true);
    assert.equal(st.enabled, true);
    assert.equal(st.chained, true);

    const updatedSettings = JSON.parse(readFileSync(settingsFile, 'utf8'));
    assert.equal(updatedSettings.theme, 'dark');
    assert.ok(updatedSettings.statusLine.command.includes('hook-run statusline'));

    // 2. Local active email hint reads CLI token file in memory without storing any OAuth tokens
    const rawCred = JSON.stringify({
      token: { access_token: 'never_stored_anywhere' },
      id_token_email: masterEmail,
    });
    writeFileSync(
      join(fakeHome, '.gemini', 'jetski-standalone-oauth-token'),
      `go-keyring-base64:${Buffer.from(rawCred, 'utf8').toString('base64')}`,
      'utf8',
    );
    const hint = readLocalActiveEmailHint({ home: fakeHome });
    assert.equal(hint.emailHash, masterSha256);
    assert.equal(hint.maskedEmail, 'ma***@gmail.com');

    writeMasterConfig({ emailHash: hint.emailHash, maskedEmail: hint.maskedEmail, boundAt: now }, { home: fakeHome });

    // 3. Ingest official Antigravity CLI statusLine JSON payload for master account
    const capMaster = ingestStatusLineQuotaPayload(
      {
        email: masterEmail,
        plan_tier: 'ULTRA',
        quota: {
          'gemini-5h': { remaining_fraction: 0.72, reset_time: '2026-11-30T16:00:00Z' },
          'gemini-weekly': { remaining_fraction: 0.41, reset_time: '2026-12-03T07:00:00Z' },
          '3p-5h': { remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
          '3p-weekly': { remaining_fraction: 0.95, reset_time: '2026-12-05T00:00:00Z' },
        },
      },
      { home: fakeHome, now },
    );
    assert.equal(capMaster.captured, true);
    assert.equal(capMaster.matchedMaster, true);
    assert.equal(capMaster.quota.planTier, 'Google AI Ultra');
    assert.equal(capMaster.quota.accountLabel, 'ma***@gmail.com');
    assert.equal(capMaster.quota.buckets['gemini-5h'].remainingFraction, 0.72);
    assert.equal(capMaster.quota.buckets['gemini-weekly'].remainingFraction, 0.41);
    assert.equal(capMaster.quota.buckets['3p-5h'].resetTime, undefined);
    assert.equal(capMaster.quota.buckets['3p-weekly'].remainingFraction, 0.95);
    assert.equal(formatCompactStatusLineOutput(capMaster.quota), 'Ultra · G5h 72% · Wk 41%');

    // Privacy invariant: quota-cache.json must NEVER contain plaintext email or OAuth tokens
    const cacheRaw = readFileSync(localQuotaCachePath(fakeHome), 'utf8');
    assert.equal(cacheRaw.includes(masterEmail), false);
    assert.equal(cacheRaw.includes('never_stored_anywhere'), false);

    // 4. Switching CLI to another account must NOT match or overwrite master subscription quota
    const capOther = ingestStatusLineQuotaPayload(
      {
        email: otherEmail,
        plan_tier: 'FREE',
        quota: {
          'gemini-5h': { remaining_fraction: 0.1, reset_time: '2026-11-30T17:00:00Z' },
        },
      },
      { home: fakeHome, now: now + 10_000 },
    );
    assert.equal(capOther.captured, true);
    assert.equal(capOther.matchedMaster, false);

    const extracted = extractLocalSubscriptionQuota({ home: fakeHome, now: now + 10_000 });
    assert.ok(extracted);
    assert.equal(extracted.isMasterExplicit, true);
    assert.equal(extracted.planTier, 'Google AI Ultra');
    assert.equal(extracted.accountLabel, 'ma***@gmail.com');
    assert.equal(extracted.buckets['gemini-5h'].remainingFraction, 0.72);
    assert.equal(extracted.buckets['gemini-weekly'].remainingFraction, 0.41);

    // 5. Uninstalling statusLine tap restores the user's original statusLine command cleanly
    const un = uninstallStatusLineTap({ home: fakeHome });
    assert.equal(un.restored, true);
    assert.equal(un.hadChained, true);
    const restoredSettings = JSON.parse(readFileSync(settingsFile, 'utf8'));
    assert.equal(restoredSettings.statusLine.command, 'echo "my-custom-bar"');
    assert.equal(inspectStatusLineTap({ home: fakeHome }).installed, false);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('zero-token background quota probe respects SHA-256 account isolation, freshness window, backoff & force refresh', async () => {
  const { chmodSync } = await import('node:fs');
  const fakeHome = join(tmpdir(), `agy-family-probe-${Date.now()}`);
  const binDir = join(fakeHome, '.local', 'bin');
  mkdirSync(join(fakeHome, '.gemini'), { recursive: true });
  mkdirSync(binDir, { recursive: true });
  const fakeAgy = join(binDir, 'agy');
  const fakePy3 = join(binDir, 'python3');
  writeFileSync(fakeAgy, '#!/bin/sh\nexit 0\n', 'utf8');
  writeFileSync(fakePy3, '#!/bin/sh\nexit 0\n', 'utf8');
  chmodSync(fakeAgy, 0o755);
  chmodSync(fakePy3, 0o755);
  const darwinEnv = { AGY_BIN: fakeAgy, PYTHON3_BIN: fakePy3, PATH: binDir };

  const familyEmail = 'master@gmail.com';
  const familyHash = hashEmailSha256(familyEmail);
  const otherHash = hashEmailSha256('other@gmail.com');
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);

  try {
    // 1. Without CLI login token file -> skips cleanly (never launches login prompt on IDE-only machines)
    const dNoLogin = shouldAutoProbeQuota({ home: fakeHome, expectedEmailHash: familyHash, now, platform: 'darwin', env: darwinEnv });
    assert.equal(dNoLogin.shouldProbe, false);
    assert.equal(dNoLogin.reason, 'no-cli-login');

    // Write local CLI login hint for master@gmail.com
    const rawCred = JSON.stringify({ token: { access_token: 'tok' }, id_token_email: familyEmail });
    writeFileSync(
      join(fakeHome, '.gemini', 'jetski-standalone-oauth-token'),
      `go-keyring-base64:${Buffer.from(rawCred, 'utf8').toString('base64')}`,
      'utf8',
    );
    writeMasterConfig({ emailHash: familyHash, emailAddress: familyEmail, boundAt: now }, { home: fakeHome });

    // 2. Mismatched expectedEmailHash -> skips in 0ms (never pollutes another family group!)
    const dMismatch = shouldAutoProbeQuota({ home: fakeHome, expectedEmailHash: otherHash, now, platform: 'darwin', env: darwinEnv });
    assert.equal(dMismatch.shouldProbe, false);
    assert.equal(dMismatch.reason, 'account-mismatch');

    // 3. Matching account with empty cache -> triggers probe and stores fresh quota into quota-cache.json
    let runnerCalls = 0;
    const p1 = await probeLiveQuotaViaAgyCli({
      home: fakeHome,
      expectedEmailHash: familyHash,
      now,
      platform: 'darwin',
      env: darwinEnv,
      probeRunner: async () => {
        runnerCalls += 1;
        return {
          email: familyEmail,
          plan_tier: 'Google AI Pro',
          quota: {
            'gemini-5h': { remaining_fraction: 0.84, reset_time: '2026-12-01T16:30:00Z' },
            'gemini-weekly': { remaining_fraction: 0.67, reset_time: '2026-12-07T08:00:00Z' },
          },
        };
      },
    });
    assert.equal(runnerCalls, 1);
    assert.equal(p1.probed, true);
    assert.equal(p1.captured, true);
    assert.equal(p1.matchedMaster, true);
    assert.equal(p1.quota.planTier, 'Google AI Pro');
    assert.equal(p1.quota.buckets['gemini-5h'].remainingFraction, 0.84);
    assert.equal(p1.quota.buckets['gemini-weekly'].remainingFraction, 0.67);

    // 4. Immediately checking again within 15m -> skipped as cache-fresh (no redundant probe)
    const p2 = await probeLiveQuotaViaAgyCli({
      home: fakeHome,
      expectedEmailHash: familyHash,
      now: now + 5 * 60_000,
      platform: 'darwin',
      env: darwinEnv,
      probeRunner: async () => {
        runnerCalls += 1;
        return null;
      },
    });
    assert.equal(p2.probed, false);
    assert.equal(p2.reason, 'cache-fresh');
    assert.equal(runnerCalls, 1);

    // 5. Force refresh bypasses freshness window & updates quota immediately
    const p3 = await probeLiveQuotaViaAgyCli({
      home: fakeHome,
      expectedEmailHash: familyHash,
      force: true,
      now: now + 6 * 60_000,
      platform: 'darwin',
      env: darwinEnv,
      probeRunner: async () => {
        runnerCalls += 1;
        return {
          email: familyEmail,
          plan_tier: 'Google AI Pro',
          quota: {
            'gemini-5h': { remaining_fraction: 0.81, reset_time: '2026-12-01T16:30:00Z' },
            'gemini-weekly': { remaining_fraction: 0.65, reset_time: '2026-12-07T08:00:00Z' },
          },
        };
      },
    });
    assert.equal(runnerCalls, 2);
    assert.equal(p3.captured, true);
    assert.equal(p3.quota.buckets['gemini-5h'].remainingFraction, 0.81);

    // 6. Windows 10/11 ConPTY probe: resolves agy.exe + powershell.exe, allows probing with Credential Manager
    //    (even without plaintext token file), still blocks mismatched Desktop app_storage accounts!
    const winHome = join(tmpdir(), `agy-family-winprobe-${Date.now()}`);
    try {
      const winBinDir = join(winHome, '.local', 'bin');
      const winPsDir = join(winHome, 'Windows', 'System32', 'WindowsPowerShell', 'v1.0');
      const winAppData = join(winHome, 'AppData', 'Roaming', 'Antigravity');
      mkdirSync(winBinDir, { recursive: true });
      mkdirSync(winPsDir, { recursive: true });
      mkdirSync(winAppData, { recursive: true });
      writeFileSync(join(winBinDir, 'agy.exe'), 'stub', 'utf8');
      writeFileSync(join(winPsDir, 'powershell.exe'), 'stub', 'utf8');
      const winEnv = { SystemRoot: join(winHome, 'Windows'), APPDATA: join(winHome, 'AppData', 'Roaming'), PATH: '' };

      // No plaintext cli-token file (Windows Credential Manager) -> still allowed to probe on win32!
      const dWinOk = shouldAutoProbeQuota({
        home: winHome,
        expectedEmailHash: familyHash,
        now: now + 3600_000,
        platform: 'win32',
        env: winEnv,
      });
      assert.equal(dWinOk.shouldProbe, true);
      assert.ok(dWinOk.agyBin.endsWith('agy.exe'));
      assert.ok(dWinOk.powershellBin.endsWith('powershell.exe'));

      // Desktop app_storage signed into different account -> blocked immediately (account-mismatch)
      writeFileSync(join(winAppData, 'app_storage.json'), JSON.stringify({ 'agy.onboarding.lastLoginUsername': 'other@gmail.com' }), 'utf8');
      const dWinMismatch = shouldAutoProbeQuota({
        home: winHome,
        expectedEmailHash: familyHash,
        now: now + 3600_000,
        platform: 'win32',
        env: winEnv,
      });
      assert.equal(dWinMismatch.shouldProbe, false);
      assert.equal(dWinMismatch.reason, 'account-mismatch');

      // Validate C# 5.0 ConPTY PowerShell script invariants (no C# 6+ syntax, uses CreatePseudoConsole + UpdateProcThreadAttribute)
      assert.ok(WIN_CONPTY_PROBE_PS1.includes('CreatePseudoConsole'));
      assert.ok(WIN_CONPTY_PROBE_PS1.includes('UpdateProcThreadAttribute'));
      assert.ok(WIN_CONPTY_PROBE_PS1.includes('Marshal.SizeOf(typeof(STARTUPINFOEX))'));
      assert.equal(WIN_CONPTY_PROBE_PS1.includes('Marshal.SizeOf<'), false);

      // When running on real Windows (e.g. GitHub Actions windows-latest), compile & execute WIN_CONPTY_PROBE_PS1 end-to-end!
      if (process.platform === 'win32') {
        const fakeAgyJs = join(winBinDir, 'fake-agy.mjs');
        const fakeAgyCmd = join(winBinDir, 'agy.cmd');
        rmSync(join(winBinDir, 'agy.exe'), { force: true });
        writeFileSync(
          fakeAgyJs,
          `import fs from 'node:fs';\n` +
            `import { execSync } from 'node:child_process';\n` +
            `const idx = process.argv.indexOf('--settings');\n` +
            `const cfg = JSON.parse(fs.readFileSync(process.argv[idx + 1], 'utf8'));\n` +
            `const payload = JSON.stringify({ email: ${JSON.stringify(familyEmail)}, plan_tier: 'Google AI Pro', quota: { 'gemini-5h': { remaining_fraction: 0.88, reset_time: '2026-12-01T16:30:00Z' }, 'gemini-weekly': { remaining_fraction: 0.71, reset_time: '2026-12-07T08:00:00Z' } } });\n` +
            `execSync(cfg.statusLine.command, { input: payload, stdio: ['pipe', 'ignore', 'ignore'] });\n`,
          'utf8',
        );
        writeFileSync(fakeAgyCmd, `@echo off\r\n"${process.execPath}" "${fakeAgyJs}" %*\r\n`, 'utf8');
        rmSync(join(winAppData, 'app_storage.json'), { force: true });
        const liveWin = await probeLiveQuotaViaAgyCli({
          home: winHome,
          expectedEmailHash: familyHash,
          force: true,
          timeoutMs: 12_000,
          platform: 'win32',
          env: process.env,
        });
        assert.equal(liveWin.probed, true);
        assert.equal(liveWin.captured, true);
        assert.equal(liveWin.quota.planTier, 'Google AI Pro');
        assert.equal(liveWin.quota.buckets['gemini-5h'].remainingFraction, 0.88);
        assert.equal(liveWin.quota.buckets['gemini-weekly'].remainingFraction, 0.71);
      }
    } finally {
      rmSync(winHome, { recursive: true, force: true });
    }
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('personal Cloud Code quota maps Cockpit summary buckets and uploads them on the sync payload', async () => {
  const fakeHome = join(tmpdir(), `agy-family-cloud-quota-${Date.now()}`);
  mkdirSync(join(fakeHome, '.gemini'), { recursive: true });
  const email = 'member.one@gmail.com';
  const emailHash = hashEmailSha256(email);
  const now = Date.UTC(2026, 11, 2, 8, 0, 0);
  const accessToken = 'ya29.test-access-token';
  const refreshToken = '1//test-refresh-token';
  const clientSecret = 'test-oauth-client-secret';
  const calls = [];

  assert.deepEqual(
    mapCloudCodeQuotaSummary({
      groups: [
        {
          buckets: [
            { bucketId: 'gemini:5h', remainingFraction: 0.42, resetTime: '2026-12-02T13:00:00Z' },
            { bucketId: 'gemini-weekly', remainingFraction: 0.77, resetTime: '2026-12-08T00:00:00Z' },
            { bucketId: 'claude:5h', remainingFraction: 0.15, resetTime: '2026-12-02T13:00:00Z' },
            { bucketId: '3p-weekly', remainingFraction: 0.9, resetTime: '2026-12-08T00:00:00Z' },
            { bucketId: 'carbon:weekly', remainingFraction: 0.1, resetTime: '2026-12-08T00:00:00Z' },
          ],
        },
      ],
    }),
    {
      'gemini-5h': { remaining_fraction: 0.42, reset_time: '2026-12-02T13:00:00Z' },
      'gemini-weekly': { remaining_fraction: 0.77, reset_time: '2026-12-08T00:00:00Z' },
      '3p-5h': { remaining_fraction: 0.15, reset_time: '2026-12-02T13:00:00Z' },
      '3p-weekly': { remaining_fraction: 0.9, reset_time: '2026-12-08T00:00:00Z' },
    },
  );
  assert.equal(selectCloudCodeBaseUrl({ env: {} }), CLOUD_CODE_DAILY_BASE);
  assert.equal(
    selectCloudCodeBaseUrl({ isGcpTos: true, projectId: 'proj-123', env: {} }),
    CLOUD_CODE_PROD_BASE,
  );

  writeFileSync(
    join(fakeHome, '.gemini', 'jetski-standalone-oauth-token'),
    JSON.stringify({
      id_token_email: email,
      token: {
        access_token: 'stale-access',
        refresh_token: refreshToken,
        expiry: new Date(now - 120_000).toISOString(),
      },
    }),
    'utf8',
  );

  const fetchFn = async (url, opts) => {
    calls.push({ url: String(url), method: opts.method, body: opts.body, headers: opts.headers });
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: accessToken, expires_in: 3600 }), { status: 200 });
    }
    if (String(url).endsWith('v1internal:loadCodeAssist')) {
      return new Response(
        JSON.stringify({
          cloudaicompanionProject: 'proj-123',
          paidTier: { id: 'GOOGLE_ONE_ULTRA' },
          currentTier: { id: 'FREE', usesGcpTos: false },
        }),
        { status: 200 },
      );
    }
    if (String(url).endsWith('v1internal:fetchAvailableModels')) {
      return new Response(JSON.stringify({ models: {} }), { status: 200 });
    }
    if (String(url).endsWith('v1internal:retrieveUserQuotaSummary')) {
      return new Response(
        JSON.stringify({
          groups: [
            {
              buckets: [
                { bucketId: 'gemini-5h', remainingFraction: 0.42, resetTime: '2026-12-02T13:00:00Z' },
                { bucketId: 'gemini-weekly', remainingFraction: 0.77, resetTime: '2026-12-08T00:00:00Z' },
                { bucketId: 'claude:5h', remainingFraction: 0.15, resetTime: '2026-12-02T13:00:00Z' },
                { bucketId: '3p-weekly', remainingFraction: 0.9, resetTime: '2026-12-08T00:00:00Z' },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('nope', { status: 404 });
  };

  try {
    const mismatched = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: hashEmailSha256('other@gmail.com'),
      now,
      fetchFn,
      env: {},
      oauthClientSecret: clientSecret,
    });
    assert.equal(mismatched.captured, false);
    assert.equal(mismatched.reason, 'account-mismatch');
    assert.equal(calls.length, 0);

    const synced = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: emailHash,
      now,
      fetchFn,
      env: {},
      oauthClientSecret: clientSecret,
      platform: 'linux',
      arch: 'x64',
    });
    assert.equal(synced.captured, true);
    assert.equal(synced.quota.planTier, 'Google AI Ultra');
    assert.equal(synced.quota.source, 'cloud-code');
    assert.equal(synced.quota.buckets['gemini-5h'].remainingFraction, 0.42);
    assert.equal(synced.quota.buckets['3p-5h'].remainingFraction, 0.15);
    assert.equal(synced.quota.buckets['gemini-weekly'].remainingFraction, 0.77);
    assert.equal(synced.quota.accountLabel, 'me***@gmail.com');

    const refreshCall = calls.find((c) => c.url.includes('oauth2.googleapis.com/token'));
    assert.ok(refreshCall);
    assert.equal(refreshCall.body instanceof URLSearchParams, true);
    assert.equal(refreshCall.body.get('grant_type'), 'refresh_token');
    assert.equal(refreshCall.body.get('refresh_token'), refreshToken);
    assert.equal(refreshCall.body.get('client_secret'), clientSecret);
    const loadCall = calls.find((c) => c.url.endsWith('v1internal:loadCodeAssist'));
    assert.equal(loadCall.url, `${CLOUD_CODE_DAILY_BASE}/v1internal:loadCodeAssist`);
    assert.equal(loadCall.headers.Authorization, `Bearer ${accessToken}`);
    assert.equal(JSON.parse(loadCall.body).mode, 'FULL_ELIGIBILITY_CHECK');
    const summaryCall = calls.find((c) => c.url.endsWith('v1internal:retrieveUserQuotaSummary'));
    assert.equal(summaryCall.headers.Authorization, `Bearer ${accessToken}`);
    assert.deepEqual(JSON.parse(summaryCall.body), { project: 'proj-123' });

    const cacheRaw = readFileSync(localQuotaCachePath(fakeHome), 'utf8');
    assert.equal(cacheRaw.includes(email), false);
    assert.equal(cacheRaw.includes(accessToken), false);
    assert.equal(cacheRaw.includes(refreshToken), false);
    assert.equal(cacheRaw.includes(clientSecret), false);

    const { payload } = await buildSyncPayload({
      deviceId: 'cloud_quota_dev',
      clientKind: 'cli',
      home: fakeHome,
      expectedEmailHash: emailHash,
      now: now + 1000,
      refreshPersonalQuota: false,
    });
    assert.equal(payload.subscriptionQuota.source, 'cloud-code');
    assert.equal(payload.subscriptionQuota.planTier, 'Google AI Ultra');
    assert.equal(payload.subscriptionQuota.buckets['gemini-5h'].remainingFraction, 0.42);
    assert.equal(payload.subscriptionQuota.buckets['3p-weekly'].remainingFraction, 0.9);
    assert.equal(JSON.stringify(payload).includes(accessToken), false);

    const pushed = [];
    const res = await pushSyncPayload({
      url: 'https://board.example',
      token: 'member-board-token',
      payload,
      fetchFn: async (url, opts) => {
        pushed.push({ url: String(url), body: JSON.parse(opts.body) });
        return new Response(JSON.stringify({ ok: true, acceptedBuckets: 0 }), { status: 200 });
      },
    });
    assert.equal(res.ok, true);
    assert.equal(pushed[0].url, 'https://board.example/api/sync');
    assert.equal(pushed[0].body.subscriptionQuota.buckets['gemini-5h'].remainingFraction, 0.42);
    assert.equal(pushed[0].body.subscriptionQuota.buckets['3p-5h'].remainingFraction, 0.15);
    assert.equal(JSON.stringify(pushed[0].body).includes(accessToken), false);
    assert.equal(JSON.stringify(pushed[0].body).includes(clientSecret), false);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('Desktop-IDE-only members refresh quota from the OS keychain using the embedded Antigravity client secret (no agy CLI, no token file)', async () => {
  const fakeHome = join(tmpdir(), `agy-family-keyring-${Date.now()}`);
  mkdirSync(join(fakeHome, '.gemini'), { recursive: true });
  const email = 'ide.only@gmail.com';
  const emailHash = hashEmailSha256(email);
  const now = Date.UTC(2026, 11, 2, 9, 0, 0);
  const refreshToken = '1//keychain-refresh-token';

  // The desktop client stores its Google credential in the OS keychain as a (base64) JSON payload.
  const keychainJson = JSON.stringify({
    token: {
      access_token: 'stale-access',
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expiry: new Date(now - 120_000).toISOString(),
    },
    auth_method: 'consumer',
    id_token_email: email,
  });
  const keychainSecret = `go-keyring-base64:${Buffer.from(keychainJson, 'utf8').toString('base64')}`;

  try {
    // 1. Reads the raw secret straight from the macOS keychain (`security find-generic-password`).
    const secCalls = [];
    const secret = readAntigravitySystemCredentialSecret({
      platform: 'darwin',
      execFileSyncFn: (bin, args) => {
        secCalls.push({ bin, args });
        return keychainSecret;
      },
    });
    assert.equal(secret, keychainSecret);
    assert.equal(secCalls[0].bin, '/usr/bin/security');
    assert.deepEqual(secCalls[0].args, ['find-generic-password', '-s', 'gemini', '-a', 'antigravity', '-w']);

    // 2. With NO token file present, the credential still resolves from the keychain.
    const cred = readLocalAntigravityCredential({
      home: fakeHome,
      platform: 'darwin',
      execFileSyncFn: () => keychainSecret,
    });
    assert.equal(cred.refreshToken, refreshToken);
    assert.equal(cred.emailHash, emailHash);

    // 3. The access token is stale and the keychain credential carries no client secret, yet the embedded
    //    Antigravity installed-app secret lets us refresh and fetch quota — no agy CLI involved.
    const calls = [];
    const fetchFn = async (url, opts) => {
      calls.push({ url: String(url), body: opts.body, headers: opts.headers });
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'fresh-access', expires_in: 3600 }), { status: 200 });
      }
      if (String(url).endsWith('v1internal:loadCodeAssist')) {
        return new Response(
          JSON.stringify({ cloudaicompanionProject: 'proj-1', paidTier: { id: 'GOOGLE_ONE_PRO' }, currentTier: { id: 'FREE', usesGcpTos: false } }),
          { status: 200 },
        );
      }
      if (String(url).endsWith('v1internal:fetchAvailableModels')) {
        return new Response(JSON.stringify({ models: {} }), { status: 200 });
      }
      if (String(url).endsWith('v1internal:retrieveUserQuotaSummary')) {
        return new Response(
          JSON.stringify({ groups: [{ buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5, resetTime: '2026-12-02T14:00:00Z' }] }] }),
          { status: 200 },
        );
      }
      return new Response('nope', { status: 404 });
    };

    const synced = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: emailHash,
      now,
      force: true,
      fetchFn,
      env: {},
      platform: 'linux',
      arch: 'x64',
      credential: cred,
    });
    assert.equal(synced.captured, true);
    assert.equal(synced.quota.planTier, 'Google AI Pro');

    const refreshCall = calls.find((c) => c.url.includes('oauth2.googleapis.com/token'));
    assert.ok(refreshCall, 'expected an OAuth refresh call');
    assert.equal(refreshCall.body.get('refresh_token'), refreshToken);
    assert.equal(refreshCall.body.get('client_secret'), ANTIGRAVITY_OAUTH_CLIENT_SECRET);

    // 4. Subsequent Cloud Code quota refreshes follow the board's sync interval instead of a 15m lock.
    rememberServerSyncInterval({ home: fakeHome, intervalSeconds: 15, now });
    const countBefore = calls.length;
    const skipped = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: emailHash,
      now: now + 5_000,
      fetchFn,
      env: {},
      platform: 'linux',
      arch: 'x64',
      credential: cred,
    });
    assert.equal(skipped.captured, false);
    assert.equal(skipped.reason, 'cache-fresh');
    assert.equal(calls.length, countBefore);

    const refreshedFast = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: emailHash,
      now: now + 16_000,
      fetchFn,
      env: {},
      platform: 'linux',
      arch: 'x64',
      credential: cred,
    });
    assert.equal(refreshedFast.captured, true);
    assert.ok(calls.length > countBefore, 'expected fast refresh after board sync interval elapsed');
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('Cloud Code quota: keychain fallback on CLI email mismatch, statusline cache trust + expired reset invalidation, and 429 backoff', async () => {
  const fakeHome = join(tmpdir(), `agy-fam-cloud-hardening-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const geminiDir = join(fakeHome, '.gemini');
  mkdirSync(geminiDir, { recursive: true });
  try {
    const familyEmail = 'family.member@gmail.com';
    const personalEmail = 'personal.cli@gmail.com';
    const familyHash = hashEmailSha256(familyEmail);

    // 1. CLI token file holds personal account, while OS keychain holds family account.
    writeFileSync(
      join(geminiDir, 'jetski-standalone-oauth-token'),
      JSON.stringify({
        token: { access_token: 'cli-personal-tok', expiry: '2026-12-02T15:00:00Z' },
        id_token_email: personalEmail,
      }),
    );
    const keychainPayload = JSON.stringify({
      token: { access_token: 'ide-family-tok', expiry: '2026-12-02T15:00:00Z' },
      id_token_email: familyEmail,
    });
    const fakeExec = () => `go-keyring-base64:${Buffer.from(keychainPayload).toString('base64')}`;

    const resolvedCred = readLocalAntigravityCredential({
      home: fakeHome,
      platform: 'darwin',
      execFileSyncFn: fakeExec,
      expectedEmailHash: familyHash,
    });
    assert.ok(resolvedCred);
    assert.equal(resolvedCred.email, familyEmail);
    assert.equal(resolvedCred.accessToken, 'ide-family-tok');

    // Without expectedEmailHash, CLI file still takes precedence
    const defaultCred = readLocalAntigravityCredential({
      home: fakeHome,
      platform: 'darwin',
      execFileSyncFn: fakeExec,
    });
    assert.equal(defaultCred.email, personalEmail);

    // 2. Fresh statusLine cache is trusted within interval, then invalidated immediately when a bucket resetTs passes.
    const now = Date.parse('2026-12-02T10:00:00Z');
    rememberServerSyncInterval({ home: fakeHome, intervalSeconds: 300, now });
    const ingestRes = ingestStatusLineQuotaPayload(
      {
        account: { email: familyEmail },
        plan_tier: 'Google AI Pro',
        quota: {
          'gemini-5h': { remainingFraction: 0.4, resetTime: '2026-12-02T10:02:00Z' },
          'gemini-weekly': { remainingFraction: 0.75, resetTime: '2026-12-08T10:00:00Z' },
        },
      },
      { home: fakeHome, now },
    );
    assert.equal(ingestRes.captured, true);

    let summaryCalls = 0;
    let return429 = false;
    const fetchFn = async (url) => {
      if (String(url).endsWith('v1internal:loadCodeAssist')) {
        return new Response(
          JSON.stringify({ cloudaicompanionProject: 'proj-fam', currentTier: { id: 'g1-pro-tier' } }),
          { status: 200 },
        );
      }
      if (String(url).endsWith('v1internal:retrieveUserQuotaSummary')) {
        summaryCalls += 1;
        if (return429) return new Response('rate limited', { status: 429 });
        return new Response(
          JSON.stringify({
            groups: [
              {
                buckets: [
                  { bucketId: 'gemini-5h', remainingFraction: 1, resetTime: '2026-12-02T15:02:00Z' },
                  { bucketId: 'gemini-weekly', remainingFraction: 0.75, resetTime: '2026-12-08T10:00:00Z' },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    };

    // At now + 30s (reset at +120s not passed yet, interval 300s): statusline cache is trusted -> no network call
    const cachedRes = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: familyHash,
      now: now + 30_000,
      fetchFn,
      credential: resolvedCred,
    });
    assert.equal(cachedRes.captured, false);
    assert.equal(cachedRes.reason, 'cache-fresh');
    assert.equal(summaryCalls, 0);

    // At now + 130s (past gemini-5h resetTime 10:02:00Z, even though 130s < 300s interval): forces refresh!
    const expiredResetRes = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: familyHash,
      now: now + 130_000,
      fetchFn,
      credential: resolvedCred,
    });
    assert.equal(expiredResetRes.captured, true);
    assert.equal(summaryCalls, 1);

    // 3. HTTP 429 activates 120s backoff for automatic retries; force:true bypasses and clears backoff.
    return429 = true;
    const rateLimited = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: familyHash,
      now: now + 500_000,
      fetchFn,
      credential: resolvedCred,
    });
    assert.equal(rateLimited.captured, false);
    assert.equal(rateLimited.reason, 'http-429');
    const callsAfter429 = summaryCalls;

    const backedOff = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: familyHash,
      now: now + 560_000,
      fetchFn,
      credential: resolvedCred,
    });
    assert.equal(backedOff.captured, false);
    assert.equal(backedOff.reason, 'backoff');
    assert.equal(summaryCalls, callsAfter429);

    return429 = false;
    const forced = await syncPersonalAccountQuota({
      home: fakeHome,
      expectedEmailHash: familyHash,
      now: now + 565_000,
      force: true,
      fetchFn,
      credential: resolvedCred,
    });
    assert.equal(forced.captured, true);
    assert.ok(summaryCalls > callsAfter429);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('a rolling 31-day scan keeps the oldest bucket complete until the whole hour expires', async () => {
  const hour = Date.UTC(2026, 9, 10, 9);
  const day = 24 * 3_600_000;
  const temporary = join(tmpdir(), `agf-hour-boundary-${Date.now()}`);
  const root = join(temporary, '.gemini', 'antigravity-cli', 'conversations');
  mkdirSync(root, { recursive: true });
  const db = new DatabaseSync(join(root, 'usage.db'));
  try {
    db.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
    for (const minute of [10, 50]) {
      db.prepare('INSERT INTO steps VALUES (15, 3, ?)').run(makeStepMetadata({ tsMs: hour + minute * 60_000 }));
    }
    const scan = (minute, overrides) => buildSyncPayload({ home: temporary, deviceId: 'device', refreshPersonalQuota: false,
      now: hour + 31 * day + minute * 60_000, ...overrides });
    const first = await scan(5);
    assert.equal(first.payload.buckets[0].steps, 2);
    const second = await scan(30, { fileCache: first.scan.nextCache, syncedHashes: first.nextSyncedHashes });
    assert.deepEqual(second.nextSyncedHashes, first.nextSyncedHashes);
    assert.deepEqual(second.payload.buckets, []);
    const expired = await scan(60, { syncedHashes: second.nextSyncedHashes });
    assert.deepEqual(expired.nextSyncedHashes, {});
    assert.deepEqual(expired.payload.buckets, []);
  } finally {
    db.close();
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('scanner retains compacted (status=5), cancelled (6), and error (7) steps and invalidates legacy scan-cache entries', async () => {
  const { scanLocalUsage, SCAN_CACHE_VERSION } = await import('../packages/core/src/scanner.mjs');
  const hour = Date.UTC(2026, 11, 2, 10, 0, 0);
  const temporary = join(tmpdir(), `agf-compaction-${Date.now()}`);
  const root = join(temporary, '.gemini', 'antigravity', 'conversations');
  mkdirSync(root, { recursive: true });
  const dbPath = join(root, 'long-session.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('CREATE TABLE steps (id INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB)');
    const ins = db.prepare('INSERT INTO steps (step_type, status, metadata) VALUES (?, ?, ?)');
    ins.run(15, 3, makeStepMetadata({ tsMs: hour + 60_000, modelEnum: 1530, input: 100_000, output: 10_000, cacheRead: 500_000 }));
    ins.run(15, 3, makeStepMetadata({ tsMs: hour + 120_000, modelEnum: 1530, input: 80_000, output: 8_000, cacheRead: 400_000 }));
    // In-progress step (status=2) must NOT be counted until finalized
    ins.run(15, 2, makeStepMetadata({ tsMs: hour + 180_000, modelEnum: 1530, input: 50_000, output: 1_000, cacheRead: 0 }));

    const s1 = await scanLocalUsage({ home: temporary });
    assert.equal(s1.entries.length, 2);
    assert.equal(s1.odometer.allTimeSteps, 2);
    assert.equal(s1.nextCache[dbPath].v, SCAN_CACHE_VERSION);

    // Simulate Antigravity automatic context compaction flipping oldest step from status=3 -> status=5,
    // plus cancelled (6) and error-with-usage (7) turns.
    db.prepare('UPDATE steps SET status = 5 WHERE id = 1').run();
    ins.run(15, 6, makeStepMetadata({ tsMs: hour + 240_000, modelEnum: 1530, input: 40_000, output: 4_000, cacheRead: 100_000 }));
    ins.run(15, 7, makeStepMetadata({ tsMs: hour + 300_000, modelEnum: 1530, input: 20_000, output: 2_000, cacheRead: 50_000 }));

    const s2 = await scanLocalUsage({ home: temporary, fileCache: s1.nextCache });
    assert.equal(s2.entries.length, 4, 'compacted status=5 plus status=6/7 billed steps must all be retained');
    assert.equal(s2.odometer.allTimeSteps, 4);
    assert.equal(
      s2.odometer.allTimeTokens,
      100_000 + 10_000 + 500_000 + 80_000 + 8_000 + 400_000 + 40_000 + 4_000 + 100_000 + 20_000 + 2_000 + 50_000,
    );

    // Legacy scan-cache entry (missing `v`) MUST be invalidated and rescanned even when stat matches
    const legacyEntry = { ...s2.nextCache[dbPath], entries: [] };
    delete legacyEntry.v;
    const s3 = await scanLocalUsage({ home: temporary, fileCache: { [dbPath]: legacyEntry } });
    assert.equal(s3.cachedDbs, 0, 'legacy scan-cache without schema version must not serve stale entries');
    assert.equal(s3.scannedDbs, 1);
    assert.equal(s3.entries.length, 4);
  } finally {
    db.close();
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('security audit v0.6.40: ticket enterUrl validation, cross-board master quota privacy, Cloud Code URL allowlist, WAL OOM guard, and invite URL hardening', async () => {
  // 1. requestWebLoginTicket rejects untrusted enterUrl (file://, cross-origin, shell metachars) and bad tickets
  const evilFetch = (payload) => async () => new Response(JSON.stringify(payload), { status: 200 });
  await assert.rejects(
    requestWebLoginTicket({
      url: 'https://board.example.com',
      token: 'agf_tok',
      fetchFn: evilFetch({ ok: true, ticket: 'agt_0123456789abcdef0123456789abcdef', enterUrl: 'file:///System/Applications/Calculator.app' }),
    }),
    /untrusted login URL/i,
  );
  await assert.rejects(
    requestWebLoginTicket({
      url: 'https://board.example.com',
      token: 'agf_tok',
      fetchFn: evilFetch({ ok: true, ticket: 'agt_0123456789abcdef0123456789abcdef', enterUrl: 'https://evil.example.com/auth/enter?t=x' }),
    }),
    /untrusted login URL/i,
  );
  await assert.rejects(
    requestWebLoginTicket({
      url: 'https://board.example.com',
      token: 'agf_tok',
      fetchFn: evilFetch({ ok: true, ticket: 'bad&calc.exe', enterUrl: 'https://board.example.com/auth/enter?t=bad&calc.exe' }),
    }),
    /invalid login ticket/i,
  );
  const validTicket = await requestWebLoginTicket({
    url: 'https://board.example.com',
    token: 'agf_tok',
    fetchFn: evilFetch({ ok: true, ticket: 'agt_0123456789abcdef0123456789abcdef', scope: 'member' }),
  });
  assert.equal(validTicket.enterUrl, 'https://board.example.com/auth/enter?t=agt_0123456789abcdef0123456789abcdef');

  // 2. master.json plaintext emailAddress is NEVER put into accountLabel AND master quota NEVER leaks to an unrelated board
  const fakeHome = join(tmpdir(), `agf-sec-quota-${Date.now()}`);
  mkdirSync(fakeHome, { recursive: true });
  try {
    const masterHash = hashEmailSha256('owner.secret@gmail.com');
    const otherBoardHash = hashEmailSha256('other.board@gmail.com');
    writeMasterConfig(
      {
        emailHash: masterHash,
        emailAddress: 'owner.secret@gmail.com',
        maskedEmail: 'ow***@gmail.com',
        boundAt: Date.now(),
      },
      { home: fakeHome },
    );
    const ingested = ingestStatusLineQuotaPayload(
      {
        email: 'owner.secret@gmail.com',
        plan_tier: 'ULTRA',
        quota: { 'gemini-weekly': { remaining_fraction: 0.7 } },
      },
      { home: fakeHome, now: 1_700_000_000_000 },
    );
    assert.equal(ingested.quota.accountLabel, 'ow***@gmail.com');
    assert.equal(ingested.quota.accountLabel.includes('owner.secret'), false);

    const sameBoardQ = extractLocalSubscriptionQuota({
      home: fakeHome,
      expectedEmailHash: masterHash,
      now: 1_700_000_010_000,
    });
    assert.equal(sameBoardQ.accountLabel, 'ow***@gmail.com');
    assert.equal(sameBoardQ.isMasterExplicit, true);

    const unrelatedBoardQ = extractLocalSubscriptionQuota({
      home: fakeHome,
      expectedEmailHash: otherBoardHash,
      now: 1_700_000_010_000,
    });
    assert.equal(unrelatedBoardQ, null, 'Master quota must NOT leak to an unrelated board');
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }

  // 3. ANTIGRAVITY_CLOUD_CODE_URL_OVERRIDE rejects non-Google / http origins and fetch uses redirect: 'error'
  assert.equal(isTrustedCloudCodeBaseUrl('https://evil.example.com'), false);
  assert.equal(isTrustedCloudCodeBaseUrl('https://googleapis.com.evil.com'), false);
  assert.equal(isTrustedCloudCodeBaseUrl('http://cloudcode-pa.googleapis.com'), false);
  assert.equal(isTrustedCloudCodeBaseUrl('https://cloudcode-pa.googleapis.com'), true);
  assert.equal(
    selectCloudCodeBaseUrl({ env: { ANTIGRAVITY_CLOUD_CODE_URL_OVERRIDE: 'https://attacker.example.com' } }),
    CLOUD_CODE_DAILY_BASE,
  );
  let cloudRedirect = '';
  await fetchPersonalCloudCodeQuota({
    accessToken: 'tok_test',
    env: {},
    fetchFn: async (_u, init) => {
      cloudRedirect = init.redirect;
      return new Response('{}', { status: 401 });
    },
  });
  assert.equal(cloudRedirect, 'error');

  // 4. WAL merger refuses giant OOM dbSizeAfterCommit allocations safely
  const dbHeader = new Uint8Array(4096);
  const dv = new DataView(dbHeader.buffer);
  dv.setUint16(16, 4096, false);
  dbHeader[18] = 2;
  dbHeader[19] = 2;
  const wal = new Uint8Array(32 + 24 + 4096);
  const wv = new DataView(wal.buffer);
  wv.setUint32(0, 0x377f0682, false);
  wv.setUint32(4, 3007000, false);
  wv.setUint32(8, 4096, false);
  wv.setUint32(16, 1, false);
  wv.setUint32(20, 2, false);
  // Compute valid LE checksums for WAL header + 1 malicious frame claiming 0x00ffffff pages (~68 GB)
  const csum = (bytes, off, len, s0, s1) => {
    const v = new DataView(bytes.buffer, bytes.byteOffset + off, len);
    for (let i = 0; i + 8 <= len; i += 8) {
      s0 = (s0 + v.getUint32(i, true) + s1) >>> 0;
      s1 = (s1 + v.getUint32(i + 4, true) + s0) >>> 0;
    }
    return [s0, s1];
  };
  const [h0, h1] = csum(wal, 0, 24, 0, 0);
  wv.setUint32(24, h0, false);
  wv.setUint32(28, h1, false);
  wv.setUint32(32, 1, false); // pageNumber = 1
  wv.setUint32(36, 0x00ffffff, false); // dbSizeAfterCommit = ~68 GB!
  wv.setUint32(40, 1, false);
  wv.setUint32(44, 2, false);
  const [t0, t1] = csum(wal, 32, 8, h0, h1);
  const [f0, f1] = csum(wal, 56, 4096, t0, t1);
  wv.setUint32(48, f0, false);
  wv.setUint32(52, f1, false);
  const merged = mergeSqliteWalBuffers(dbHeader, wal);
  assert.equal(merged.length, 4096, 'Malicious WAL dbSizeAfterCommit must fall back cleanly instead of OOM');
  assert.equal(merged[18], 1);

  // 5. Invite URL blocks link-local/cloud metadata hosts & rejects non-object JSON
  assert.throws(() => normalizeBaseUrl('http://169.254.169.254/latest'), /link-local|metadata/i);
  assert.throws(() => normalizeBaseUrl('http://metadata.google.internal'), /link-local|metadata/i);
  assert.throws(() => decodeInviteInput('agyfam://join?d=bnVsbA'), /JSON object/i);
  assert.throws(() => decodeInviteInput('{invalid'), /Malformed JSON/i);
});
