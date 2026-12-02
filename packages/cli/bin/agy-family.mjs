#!/usr/bin/env node
// Zero-dependency unified CLI client, Antigravity /family Hook host, and self-host launcher for agy-family.

const _origEmitWarning = process.emitWarning;
process.emitWarning = function (warning, ...args) {
  const msg = typeof warning === 'string' ? warning : warning?.message || '';
  const type = typeof args[0] === 'string' ? args[0] : warning?.name || '';
  if (type === 'ExperimentalWarning' && /sqlite/i.test(msg)) return;
  return _origEmitWarning.call(this, warning, ...args);
};

import { execSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSyncPayload,
  claimAutoSyncSlot,
  decodeInviteInput,
  extractEmailFromHookPayload,
  extractLocalSubscriptionQuota,
  fetchBoardSummary,
  formatCompactStatusLineOutput,
  formatResetCountdown,
  getOrCreateSharedDeviceId,
  hashEmailSha256,
  ingestStatusLineQuotaPayload,
  inspectStatusLineTap,
  installStatusLineTap,
  isManagedStatusLineCommand,
  maskEmailHint,
  masterConfigPath,
  normalizePlanTier,
  probeLiveQuotaViaAgyCli,
  pushMasterQuotaToServer,
  syncPersonalAccountQuota,
  noteAutoSyncCompleted,
  pushSyncPayload,
  readLocalActiveEmailHint,
  rememberServerSyncInterval,
  resolveSyncIntervalSeconds,
  readLocalPricingSources,
  readMasterConfig,
  removeMasterConfig,
  requestWebLoginTicket,
  statusLineChainPath,
  syncLocalPricingCache,
  uninstallStatusLineTap,
  writeActiveAccountCache,
  writeMasterConfig,
} from '../../core/src/index.mjs';
import { startNodeServer } from '../../server-node/src/server.mjs';
import {
  handlePreInvocation,
  handleStop,
  alignInstalledDaemonInterval as alignDaemonToBoardInterval,
  inspectAntigravityIntegration,
  inspectBackgroundDaemon,
  installAntigravityIntegration,
  installBackgroundDaemon,
  uninstallAntigravityIntegration,
  uninstallBackgroundDaemon,
} from '../src/hook.mjs';
import {
  adminApiRequest,
  createMemberInvite,
  deployToCloudflare,
  deriveHostEntryId,
  hostConfigPath,
  hostsRegistryPath,
  readHostConfig,
  readHostsRegistry,
  removeHostEntry,
  resolveHostEntry,
  sanitizeWorkerName,
  setActiveHost,
  upsertHostEntry,
} from '../src/host.mjs';

const CLI_VERSION = '0.6.15';
const THIS_CLI_PATH = fileURLToPath(import.meta.url);
const PACKAGE_ROOT = resolve(dirname(THIS_CLI_PATH), '..', '..', '..');

function configBaseDir(home = homedir()) {
  return join(home, '.config', 'agy-family');
}

function clientConfigPath(home = homedir()) {
  return join(configBaseDir(home), 'client.json');
}

function lastPayloadPath(home = homedir()) {
  return join(configBaseDir(home), 'last-payload.json');
}

function lastResultPath(home = homedir()) {
  return join(configBaseDir(home), 'last-result.json');
}

function scanCachePath(home = homedir()) {
  return join(configBaseDir(home), 'scan-cache.json');
}

function syncedHashesPath(home = homedir()) {
  return join(configBaseDir(home), 'synced-hashes.json');
}

function accountLedgerPath(home = homedir()) {
  return join(configBaseDir(home), 'account-ledger.json');
}

function writePrivateJson(filePath, obj) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Ignore on platforms without POSIX chmod.
  }
}

function readJsonSafe(filePath) {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function getOrCreateClientConfig(home = homedir()) {
  const existing = readJsonSafe(clientConfigPath(home));
  const sharedDeviceId = getOrCreateSharedDeviceId({ home, fallbackId: existing?.deviceId || '' });
  if (existing && typeof existing === 'object') {
    return { ...existing, deviceId: sharedDeviceId };
  }
  return { deviceId: sharedDeviceId };
}

function readFlag(args, name) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === name) {
      const next = args[i + 1];
      return next !== undefined && !next.startsWith('--') ? next : '';
    }
    if (a.startsWith(`${name}=`)) {
      return a.slice(name.length + 1);
    }
  }
  return '';
}

function printHelp() {
  console.log(`agy-family v${CLI_VERSION} — Google Family Group Transparent Usage Board & /family Hook CLI
One CLI for both joining a Google Family Group and hosting your own family group board.

Overview & Quick Access:
  agy-family ls [--offline] [--json]            List all hosted & joined family groups, active Google account, members & daemon status
  agy-family open [group] [--joined] [--link] [--readonly] [--ttl 60]
                                                Open a family group board in your browser passwordlessly via a one-time CLI ticket

Join a Family Group (Member):
  agy-family join <agyfam://join?...> [--no-hook] [--daemon]
                                                Join a Google Family Group board & enable /family in IDE + CLI
  agy-family sync [--dry-run] [--watch] [--full] [--refresh-quota] [--no-probe] [--quiet]
                                                Sync local usage and upload personal 5h/weekly quota (Cloud Code, same calls as Cockpit Tools)
  agy-family status [--period today|7d|cycle|30d] [--group <name|index>]
                                                View your quota progress and family leaderboard
  agy-family audit                              Inspect the exact last transmitted JSON payload
  agy-family pricing [sync]                     View or sync 3-tier model pricing cache (models.dev / litellm)
  agy-family hook [on|off|status]               Manage Antigravity IDE + CLI /family command & Stop auto-sync hook
  agy-family daemon [install|uninstall|status]  Manage the OS heartbeat. Interval comes from the board (default 180s)
  agy-family leave                              Disconnect this device and delete local invite token
  agy-family uninstall                          Remove hook, /family skill, OS daemon, and local credentials

Host Your Own Board (Family Manager — supports multiple family groups):
  agy-family deploy [--name agy-family] [--title "..."] [--admin-key <key>] [--self] [--member <name>] [--email <gmail>] [--daemon]
                                                One-command deploy/upgrade on Cloudflare Workers + D1 (free tier, no git clone)
  agy-family host [show|ls|use <group>|link|unlink [group]]
                                                List, switch, link, or unlink hosted family group boards on this machine
  agy-family master [bind|sync|set|status|unlink] [--group <group>] [--email <gmail>] [--refresh] [--daemon]
                                                Bind master account & auto-refresh live 5h / weekly quota every 15m (0 tokens, zero secrets)
  agy-family invite <name> [--group <group>] [--email <gmail>] [--quota <pct>] [--role member|manager]
                                                Create a member and print their ready-to-paste one-line join command
  agy-family serve [--port 8787] [--db path] [--admin-key <key>] [--title "..."]
                                                Start a self-hosted Node.js + SQLite board server locally or on a VPS

Privacy guarantee:
  Only read-only numeric SQLite metadata (hour bucket, model, token counts, est. USD) is scanned.
  Prompts, replies, code, file paths, and Google credentials are NEVER read or uploaded.`);
}

function openUrlInSystemBrowser(targetUrl, platform = process.platform) {
  if (platform === 'darwin') {
    const child = spawn('open', [targetUrl], { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  }
  if (platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', targetUrl], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return true;
  }
  const child = spawn('xdg-open', [targetUrl], { detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

function formatMasterQuotaLine(mq) {
  if (!mq || !mq.configured) return '';
  const fmtSlot = (pct, resetAt) => {
    if (pct === null || pct === undefined) return '—';
    const cd = formatResetCountdown(resetAt);
    return `${pct}%${cd ? ` (${cd})` : ''}`;
  };
  const tier = mq.planTier ? ` (${mq.planTier})` : '';
  const g = mq.gemini || {};
  const tp = mq.thirdParty || {};
  return `Master${tier}: Gemini 5h ${fmtSlot(g.fiveHourPct, g.fiveHourResetAt)} · wk ${fmtSlot(g.weeklyPct, g.weeklyResetAt)} | 3P 5h ${fmtSlot(tp.fiveHourPct, tp.fiveHourResetAt)} · wk ${fmtSlot(tp.weeklyPct, tp.weeklyResetAt)}`;
}

async function runMasterQuotaSync({
  home = homedir(),
  quiet = false,
  urlOverride = '',
  adminKeyOverride = '',
  refresh = false,
  noProbe = false,
} = {}) {
  const mCfg = readMasterConfig({ home });
  const host = readHostConfig({ home });
  const targetUrl = urlOverride || host?.url || '';
  const targetKey = adminKeyOverride || host?.adminKey || '';
  if (!mCfg || !targetUrl || !targetKey) return null;

  if (!noProbe) {
    try {
      const probeRes = await probeLiveQuotaViaAgyCli({
        home,
        expectedEmailHash: mCfg.emailHash || '',
        force: refresh,
      });
      if (!quiet && refresh && probeRes.probed) {
        if (probeRes.captured) {
          console.log('✓ Probed live master subscription quota via agy CLI (0 tokens).');
        } else {
          console.warn(`! Live quota probe did not return data (${probeRes.reason}); using cached value if available.`);
        }
      }
    } catch {}
  }

  const quota = extractLocalSubscriptionQuota({ home, masterConfig: mCfg });
  if (!quota) {
    if (!quiet) {
      console.warn(
        '! No captured master subscription quota yet. Sign into the master account in `agy` CLI (auto-refreshes every 15m in background with 0 tokens), or calibrate manually with "agy-family master set".',
      );
    }
    return null;
  }

  const res = await pushMasterQuotaToServer({
    url: targetUrl,
    adminKey: targetKey,
    quota,
  });
  if (!quiet && res?.masterSubscriptionQuota) {
    console.log(`✓ Synced master subscription quota -> ${formatMasterQuotaLine(res.masterSubscriptionQuota)}`);
  }
  return res;
}

async function runSyncOnce({
  cfg,
  dryRun = false,
  fullSync = false,
  quiet = false,
  lookbackDays = 31,
  home = homedir(),
  noProbe = false,
  forceQuota = false,
} = {}) {
  if (quiet && !dryRun) {
    const slot = claimAutoSyncSlot({
      home,
      alreadyClaimed: process.env.AGY_FAMILY_SYNC_CLAIMED === '1',
    });
    if (!slot.claimed) return null;
  }
  if (!noProbe) {
    let personal = { captured: false, reason: 'skipped' };
    try {
      personal = await syncPersonalAccountQuota({
        home,
        expectedEmailHash: cfg.expectedEmailHash || '',
        force: forceQuota,
      });
    } catch {
      personal = { captured: false, reason: 'network' };
    }
    if (!quiet && forceQuota) {
      if (personal.captured) console.log('✓ Fetched personal subscription quota via Cloud Code.');
      else if (personal.reason && personal.reason !== 'cache-fresh') {
        console.log(`ℹ Cloud Code quota skipped (${personal.reason}).`);
      }
    }
    const haveFresh = personal.captured || personal.reason === 'cache-fresh';
    if (!dryRun && !haveFresh && cfg?.url && cfg?.token) {
      try {
        const pRes = await probeLiveQuotaViaAgyCli({
          home,
          expectedEmailHash: cfg.expectedEmailHash || '',
          force: forceQuota,
        });
        if (!quiet && forceQuota) {
          if (pRes.captured) console.log('✓ Probed live family subscription quota via agy CLI (0 tokens).');
          else if (!pRes.probed && pRes.reason !== 'cache-fresh') console.log(`ℹ Live quota probe skipped (${pRes.reason}).`);
        }
      } catch {
        // Usage sync still runs from the local cache.
      }
    }
  }

  const cache = fullSync ? null : readJsonSafe(scanCachePath(home));
  const prevHashes = dryRun || fullSync ? null : readJsonSafe(syncedHashesPath(home));
  const prevLedger = readJsonSafe(accountLedgerPath(home));
  const deviceId = getOrCreateSharedDeviceId({ home, fallbackId: cfg.deviceId || '' });

  const { payload, scan, nextSyncedHashes, nextAccountLedger, stats } = await buildSyncPayload({
    deviceId,
    clientKind: 'cli',
    clientVersion: CLI_VERSION,
    home,
    fileCache: cache,
    syncedHashes: prevHashes,
    expectedEmailHash: cfg.expectedEmailHash || '',
    accountLedger: prevLedger,
    fullSync: dryRun || fullSync,
    lookbackDays,
    refreshPersonalQuota: false,
  });

  if (!scan.supported) {
    throw new Error('Local SQLite reader unavailable. Please use Node.js >= 22.13.');
  }

  writePrivateJson(scanCachePath(home), scan.nextCache);

  if (dryRun) {
    console.log(JSON.stringify(payload, null, 2));
    console.error(
      `\n[dry-run] Scanned ${scan.scannedDbs} updated + ${scan.cachedDbs} cached DBs -> ${payload.buckets.length} hourly buckets (account: ${stats.accountStatus}, nothing sent).`,
    );
    return null;
  }

  if (!cfg.url || !cfg.token) {
    throw new Error('Not joined to any family group yet. Run: agy-family join <agyfam://join?...>');
  }

  if (nextAccountLedger) {
    writePrivateJson(accountLedgerPath(home), nextAccountLedger);
  }
  writePrivateJson(lastPayloadPath(home), payload);
  const res = await pushSyncPayload({ url: cfg.url, token: cfg.token, payload });
  writePrivateJson(syncedHashesPath(home), nextSyncedHashes);
  writePrivateJson(lastResultPath(home), res);
  const learned = rememberServerSyncInterval({ home, intervalSeconds: res?.syncIntervalSeconds });
  noteAutoSyncCompleted({ home });
  try {
    alignDaemonToBoardInterval({
      home,
      executable: process.execPath,
      cliPath: THIS_CLI_PATH,
      intervalSeconds: learned || resolveSyncIntervalSeconds({ home }),
    });
  } catch {
    // A missing OS scheduler must not fail the sync that just uploaded.
  }
  syncLocalPricingCache({ home, force: false }).catch(() => {});

  if (res?.member) {
    const serverExpected = res.member.expectedEmailHash || '';
    if (
      (res.member.id && cfg.memberId !== res.member.id) ||
      (res.member.expectedEmailHash !== undefined && (cfg.expectedEmailHash || '') !== serverExpected)
    ) {
      const updatedCfg = {
        ...cfg,
        deviceId,
        memberId: res.member.id || cfg.memberId,
        memberName: res.member.name || cfg.memberName || '',
        expectedEmailHash: serverExpected,
      };
      writePrivateJson(clientConfigPath(home), updatedCfg);
      cfg.memberId = updatedCfg.memberId;
      cfg.memberName = updatedCfg.memberName;
      cfg.expectedEmailHash = updatedCfg.expectedEmailHash;
    }
  }

  if (!quiet) {
    const m = res.member || {};
    if (res.pausedByAccountMismatch || m.accountStatus === 'mismatch') {
      console.log(
        `⏸ Paused sync as "${m.name || cfg.memberName || 'member'}": active Google account does not match your bound family email (non-family usage excluded).`,
      );
      return res;
    }
    const acctNote = m.accountStatus === 'verified' ? ' [✓ family account]' : '';
    console.log(
      `✓ Synced ${res.acceptedBuckets}/${stats.totalBuckets} buckets (${payload.syncMode}) as "${m.name || cfg.memberName || 'member'}"${acctNote} ` +
        `· Today share ${m.sharePct ?? 0}% (quota ${m.quotaPct ?? 100}% · ref $${Number(m.dailyUsedUsd || 0).toFixed(2)})`,
    );
    if (m.quotaStatus === 'over') {
      console.warn(
        `⚠ Usage share (${m.sharePct ?? 0}%) is above allocated family quota (${m.quotaPct ?? 100}%).`,
      );
    } else if (m.quotaStatus === 'warn') {
      console.warn(
        `! Usage share (${m.sharePct ?? 0}%) is approaching/exceeding allocated family quota (${m.quotaPct ?? 100}%).`,
      );
    }
  }
  return res;
}

async function runHookCommand(eventArg) {
  try {
    let raw = '';
    for await (const chunk of process.stdin) {
      raw += chunk;
    }
    const trimmed = raw.trim();
    let payload = {};
    if (trimmed) {
      try {
        payload = JSON.parse(trimmed);
      } catch {
        payload = {};
      }
    }

    if (eventArg === 'pre-invocation') {
      const response = await handlePreInvocation(payload, { home: homedir() });
      process.stdout.write(JSON.stringify(response || {}));
      return;
    }
    if (eventArg === 'statusline') {
      const home = homedir();
      let capturedRes = { captured: false, matchedMaster: false, quota: null };
      try {
        capturedRes = ingestStatusLineQuotaPayload(payload, { home });
      } catch {}

      if (capturedRes.matchedMaster) {
        try {
          const throttlePath = join(configBaseDir(home), 'last-master-push.json');
          const prev = readJsonSafe(throttlePath);
          const now = Date.now();
          if (!prev?.ts || now - Number(prev.ts) >= 60_000) {
            writePrivateJson(throttlePath, { ts: now });
            const child = spawn(process.execPath, [THIS_CLI_PATH, 'master', 'sync', '--quiet'], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            });
            child.unref();
          }
        } catch {}
      } else if (capturedRes.captured) {
        // Collaborative family quota sync: verified members passively help keep the shared family pool up to date!
        try {
          const clientCfg = readJsonSafe(clientConfigPath(home));
          const expectedHash = String(clientCfg?.expectedEmailHash || '').trim().toLowerCase();
          const capturedHash = String(capturedRes.emailHash || '').trim().toLowerCase();
          const memberMatches = Boolean(
            clientCfg?.url &&
              clientCfg?.token &&
              (!expectedHash || (capturedHash && capturedHash === expectedHash)),
          );
          if (memberMatches) {
            const throttlePath = join(configBaseDir(home), 'last-member-quota-push.json');
            const prev = readJsonSafe(throttlePath);
            const now = Date.now();
            if (!prev?.ts || now - Number(prev.ts) >= 60_000) {
              writePrivateJson(throttlePath, { ts: now });
              const child = spawn(process.execPath, [THIS_CLI_PATH, 'sync', '--quiet'], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true,
              });
              child.unref();
            }
          }
        } catch {}
      }

      const chain = readJsonSafe(statusLineChainPath(home));
      if (chain?.command && !isManagedStatusLineCommand(chain.command)) {
        try {
          const out = execSync(chain.command, {
            input: raw,
            encoding: 'utf8',
            timeout: 8_000,
            stdio: ['pipe', 'pipe', 'ignore'],
          });
          if (out) process.stdout.write(out);
          return;
        } catch {
          return;
        }
      }

      if (capturedRes.quota) {
        const compact = formatCompactStatusLineOutput(capturedRes.quota);
        if (compact) process.stdout.write(compact);
      }
      return;
    }
    if (eventArg === 'stop') {
      const hookEmail = extractEmailFromHookPayload(payload);
      if (hookEmail) {
        const h = hashEmailSha256(hookEmail);
        if (h) writeActiveAccountCache(h, { home: homedir(), slot: 'cli', source: 'hook' });
      }
      const response = handleStop({
        home: homedir(),
        executable: process.execPath,
        cliPath: THIS_CLI_PATH,
      });
      process.stdout.write(JSON.stringify(response || {}));
      return;
    }
    process.stdout.write('{}');
  } catch {
    // Always fail open so hook glitches never block Antigravity IDE or CLI turns.
    if (eventArg !== 'statusline') process.stdout.write('{}');
  }
}

async function performJoin({ rawInvite, noHook = false, withDaemon = false }) {
  const parsed = decodeInviteInput(rawInvite);
  const prev = getOrCreateClientConfig();
  const next = {
    deviceId: getOrCreateSharedDeviceId({ fallbackId: prev.deviceId }),
    url: parsed.url,
    token: parsed.token,
    memberName: parsed.memberName || prev.memberName || '',
    boardTitle: parsed.boardTitle || prev.boardTitle || '',
    ...(parsed.viewKey ? { viewKey: parsed.viewKey } : {}),
    ...(parsed.expectedEmailHash ? { expectedEmailHash: parsed.expectedEmailHash } : {}),
    joinedAt: Date.now(),
  };
  writePrivateJson(clientConfigPath(), next);
  rmSync(syncedHashesPath(), { force: true });
  rmSync(accountLedgerPath(), { force: true });
  console.log(`✓ Saved invite for "${next.memberName || 'member'}" -> ${next.url}`);

  if (!noHook) {
    const info = installAntigravityIntegration({
      executable: process.execPath,
      cliPath: THIS_CLI_PATH,
    });
    console.log(`✓ Installed /family zero-token command & auto-sync hook (${info.hooksFile})`);
    const tap = installStatusLineTap({
      executable: process.execPath,
      cliPath: THIS_CLI_PATH,
    });
    console.log(
      `✓ Enabled zero-secret statusLine quota capture (${tap.chained ? 'chained seamlessly with your existing statusLine' : 'standalone'})`,
    );
  }
  if (withDaemon) {
    const d = installBackgroundDaemon({
      executable: process.execPath,
      cliPath: THIS_CLI_PATH,
      intervalSeconds: resolveSyncIntervalSeconds(),
    });
    if (d.kind === 'launchd' || d.kind === 'cron' || d.kind === 'schtasks') {
      console.log(`✓ Installed background heartbeat (${d.kind}, every ${d.intervalSeconds}s)`);
    }
  }

  await runSyncOnce({ cfg: next, dryRun: false, fullSync: true });
  if (!noHook) {
    console.log('Tip: Type "/family" inside Antigravity IDE or agy CLI anytime (0 tokens).');
  }
  return next;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'help';

  if (cmd === 'hook-run') {
    await runHookCommand(args[1] || '');
    return;
  }

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  if (cmd === '--version' || cmd === '-v') {
    console.log(CLI_VERSION);
    return;
  }

  if (cmd === 'join') {
    const noHook = args.includes('--no-hook');
    const withDaemon = args.includes('--daemon');
    const inviteParts = args.slice(1).filter((a) => !a.startsWith('--'));
    const raw = inviteParts.join(' ').trim();
    if (!raw) {
      console.error('Usage: agy-family join <agyfam://join?...> [--no-hook] [--daemon]');
      process.exit(1);
    }
    await performJoin({ rawInvite: raw, noHook, withDaemon });
    return;
  }

  if (cmd === 'sync') {
    const dryRun = args.includes('--dry-run');
    const watch = args.includes('--watch');
    const fullSync = args.includes('--full');
    const quiet = args.includes('--quiet');
    const refreshQuota = args.includes('--refresh-quota') || args.includes('--refresh');
    const noProbe = args.includes('--no-probe');
    const daysIdx = args.indexOf('--days');
    const lookbackDays = daysIdx >= 0 ? Number(args[daysIdx + 1]) || 31 : 31;
    if (args.includes('--interval') && !quiet) {
      console.log('Sync interval is set on the family board. Local --interval is ignored.');
    }

    const cfg = getOrCreateClientConfig();
    const hasMasterHost = Boolean(readMasterConfig() && readHostConfig()?.url && readHostConfig()?.adminKey);
    const hasMemberClient = Boolean(cfg.url && cfg.token);

    const runTick = async (isFirst) => {
      const forceProbeNow = Boolean(isFirst && refreshQuota);
      if (!dryRun && hasMasterHost) {
        try {
          await runMasterQuotaSync({ quiet, refresh: forceProbeNow, noProbe });
        } catch (err) {
          if (!quiet) console.error(`Master quota sync error: ${err.message}`);
        }
      }
      if (dryRun || hasMemberClient || !hasMasterHost) {
        try {
          await runSyncOnce({
            cfg,
            dryRun,
            fullSync: isFirst && fullSync,
            quiet,
            lookbackDays,
            noProbe,
            forceQuota: forceProbeNow,
          });
        } catch (err) {
          // If this machine is also syncing master quota via daemon, don't fail the whole tick on a revoked member token.
          if (hasMasterHost && quiet) return;
          throw err;
        }
      }
    };

    await runTick(true);
    if (watch && !dryRun) {
      let announced = 0;
      const armWatch = () => {
        const sec = resolveSyncIntervalSeconds();
        if (!quiet && sec !== announced) {
          announced = sec;
          console.log(`Watching local usage every ${sec}s with delta sync (Ctrl+C to stop)...`);
        }
        setTimeout(() => {
          runTick(false)
            .catch((err) => {
              if (!quiet) console.error(`Sync error: ${err.message}`);
            })
            .finally(armWatch);
        }, sec * 1000);
      };
      armWatch();
    }
    return;
  }

  if (cmd === 'hook') {
    const action = (args[1] || 'status').toLowerCase();
    if (action === 'on' || action === 'install') {
      const info = installAntigravityIntegration({
        executable: process.execPath,
        cliPath: THIS_CLI_PATH,
      });
      const tap = installStatusLineTap({
        executable: process.execPath,
        cliPath: THIS_CLI_PATH,
      });
      console.log(
        `✓ Enabled /family slash command, Stop auto-sync & zero-secret statusLine quota capture:\n  Skill      : ${info.skillFile}\n  Hooks      : ${info.hooksFile}\n  statusLine : active (${tap.chained ? 'chained with existing statusLine' : 'standalone'})`,
      );
      return;
    }
    if (action === 'off' || action === 'uninstall' || action === 'remove') {
      const info = uninstallAntigravityIntegration();
      const sl = !readMasterConfig() ? uninstallStatusLineTap() : { restored: false };
      console.log(
        `✓ Removed agy-family hook (${info.removedHook ? 'deleted' : 'not present'}) and /family skill (${info.removedSkill ? 'deleted' : 'not present'})${sl.restored ? '; restored previous statusLine' : ''}.`,
      );
      return;
    }
    const status = inspectAntigravityIntegration();
    const tapStatus = inspectStatusLineTap();
    console.log(`Antigravity /family Integration:`);
    console.log(`  Hook       : ${status.hookInstalled ? (status.hookEnabled ? 'enabled' : 'disabled') : 'not installed'} (${status.hooksFile})`);
    console.log(`  Skill      : ${status.skillInstalled ? 'installed' : 'not installed'} (${status.skillFile})`);
    console.log(
      `  statusLine : ${tapStatus.installed ? `active (${tapStatus.chained ? 'chained' : 'standalone'})` : 'not installed'}`,
    );
    return;
  }

  if (cmd === 'daemon') {
    const action = (args[1] || 'status').toLowerCase();
    if (action === 'install' || action === 'on') {
      if (args.includes('--interval')) {
        console.log('Sync interval is set on the family board. Local --interval is ignored.');
      }
      const intervalSeconds = resolveSyncIntervalSeconds();
      const res = installBackgroundDaemon({
        executable: process.execPath,
        cliPath: THIS_CLI_PATH,
        intervalSeconds,
      });
      if (res.kind === 'unsupported') {
        console.log(`Background daemon auto-install is not supported on ${res.platform}; use "agy-family sync --watch" instead.`);
      } else {
        console.log(`✓ Installed background sync daemon (${res.kind}, every ${res.intervalSeconds}s, from the family board).`);
      }
      return;
    }
    if (action === 'uninstall' || action === 'off' || action === 'remove') {
      const res = uninstallBackgroundDaemon();
      console.log(`✓ Background daemon (${res.kind}): ${res.removed ? 'removed' : 'not installed'}.`);
      return;
    }
    const status = inspectBackgroundDaemon();
    const every = status.installed && status.intervalSeconds ? `, every ${status.intervalSeconds}s` : '';
    console.log(`Background heartbeat daemon (${status.kind}): ${status.installed ? 'installed' : 'not installed'}${every}`);
    return;
  }

  if (cmd === 'audit') {
    const last = readJsonSafe(lastPayloadPath());
    if (!last) {
      console.log('No payload has been synced from this device yet. Run "agy-family sync --dry-run" to preview.');
      return;
    }
    console.log(JSON.stringify(last, null, 2));
    return;
  }

  if (cmd === 'pricing') {
    const action = (args[1] || 'status').toLowerCase();
    const srcIdx = args.indexOf('--source');
    const source = srcIdx >= 0 ? args[srcIdx + 1] || 'auto' : 'auto';
    if (action === 'sync') {
      const res = await syncLocalPricingCache({ source, force: true });
      if (!res.ok) {
        console.error(`Pricing sync failed (${res.error || 'unknown error'}); falling back to ${res.source}.`);
        process.exit(1);
      }
      console.log(`✓ Synced ${res.count} model rates from ${res.source} -> ${res.cachePath}`);
      return;
    }
    const { customPricing, pricingCache } = readLocalPricingSources();
    const customCount = customPricing ? Object.keys(customPricing).length : 0;
    const cacheCount = pricingCache?.rates ? Object.keys(pricingCache.rates).length : 0;
    console.log('3-Tier Pricing Engine Status:');
    console.log(`  Tier 1 (Custom overrides) : ${customCount > 0 ? `${customCount} model(s)` : 'none'}`);
    console.log(
      `  Tier 2 (Live cache)       : ${cacheCount > 0 ? `${cacheCount} models (${pricingCache.source || 'models.dev'}, updated ${new Date(pricingCache.fetchedAt || 0).toISOString()})` : 'not synced yet (run "agy-family pricing sync")'}`,
    );
    console.log('  Tier 3 (Built-in table)   : active (calibrated from models.dev)');
    return;
  }

  if (cmd === 'ls' || cmd === 'list' || cmd === 'info' || cmd === 'groups') {
    const offline = args.includes('--offline') || args.includes('--no-net');
    const asJson = args.includes('--json');

    const reg = readHostsRegistry();
    const clientCfg = readJsonSafe(clientConfigPath());
    const localAcct = readLocalActiveEmailHint();
    const mCfg = readMasterConfig();
    const hookSt = inspectAntigravityIntegration();
    const daemonSt = inspectBackgroundDaemon();
    const tapSt = inspectStatusLineTap();

    const hostInfos = await Promise.all(
      reg.hosts.map(async (h, idx) => {
        const isActive = h.id === reg.active;
        let overview = null;
        let fetchError = null;
        if (!offline && h.url && h.adminKey) {
          try {
            overview = await adminApiRequest({
              url: h.url,
              adminKey: h.adminKey,
              path: '/api/admin/overview',
              timeoutMs: 6_000,
            });
          } catch (err) {
            fetchError = err?.message || 'unreachable';
          }
        }
        const activeMembers = (overview?.members || []).filter((m) => m.active);
        const nowMs = Date.now();
        const onlineWindowMs = 15 * 60 * 1000;
        return {
          index: idx + 1,
          id: h.id,
          name: h.name || h.workerName || h.id,
          active: isActive,
          url: h.url || '',
          provider: h.provider || 'cloudflare',
          workerName: h.workerName || '',
          databaseName: h.databaseName || '',
          boardTitle: overview?.settings?.boardTitle || h.boardTitle || 'Antigravity 家庭组',
          accessMode: overview?.settings?.boardAccessMode || '',
          memberCount: overview ? activeMembers.length : null,
          members: activeMembers.map((m) => {
            const lastSeenAt = Number(m.last_seen_at ?? m.lastSeenAt ?? 0) || 0;
            const isOnline =
              typeof m.online === 'boolean'
                ? m.online
                : Boolean(lastSeenAt && nowMs - lastSeenAt <= onlineWindowMs);
            return {
              id: m.id,
              name: m.name,
              role: m.role || 'member',
              emailHint: overview?.settings?.maskPublicEmail
                ? (m.email_hint || m.emailHint || '')
                : (m.email_address || m.email_hint || m.emailHint || ''),
              online: isOnline,
              lastSeenAt: lastSeenAt || null,
              quotaPct: m.effective_quota_pct ?? m.quotaPct ?? null,
              accountStatus: m.account_status || m.accountStatus || 'unbound',
            };
          }),
          masterSubscriptionQuota: overview?.masterSubscriptionQuota || null,
          fetchError,
        };
      }),
    );

    const joinedUrl = String(clientCfg?.url || '').replace(/\/+$/, '');
    const matchedHosted = joinedUrl ? hostInfos.find((h) => h.url === joinedUrl) || null : null;
    let joinedBoard = null;
    let joinedFetchError = null;
    if (!offline && joinedUrl && clientCfg?.token && !matchedHosted) {
      try {
        joinedBoard = await fetchBoardSummary({
          url: joinedUrl,
          token: clientCfg.token,
          viewKey: clientCfg.viewKey || '',
          period: 'today',
          timeoutMs: 6_000,
        });
      } catch (err) {
        joinedFetchError = err?.message || 'unreachable';
      }
    }

    const joinedMemberLive =
      matchedHosted?.members?.find((m) => (clientCfg?.memberId && m.id === clientCfg.memberId) || (clientCfg?.memberName && m.name === clientCfg.memberName)) ||
      joinedBoard?.members?.find((m) => (clientCfg?.memberId && m.id === clientCfg.memberId) || (clientCfg?.memberName && m.name === clientCfg.memberName)) ||
      null;

    let joinedAccountMatch = 'unbound';
    if (clientCfg?.expectedEmailHash) {
      if (!localAcct?.emailHash) joinedAccountMatch = 'unknown';
      else joinedAccountMatch = localAcct.emailHash === clientCfg.expectedEmailHash ? 'matched' : 'mismatch';
    }

    const joinedInfo = clientCfg?.url
      ? {
          url: joinedUrl,
          boardTitle: matchedHosted?.boardTitle || joinedBoard?.boardTitle || clientCfg.boardTitle || '',
          sameAsHostedIndex: matchedHosted?.index || null,
          sameAsHostedId: matchedHosted?.id || null,
          memberId: clientCfg.memberId || '',
          memberName: joinedMemberLive?.name || clientCfg.memberName || '',
          role: joinedMemberLive?.role || '',
          emailHint: joinedMemberLive?.emailHint || '',
          online: joinedMemberLive ? Boolean(joinedMemberLive.online) : null,
          accountMatch: joinedAccountMatch,
          hasExpectedEmailHash: Boolean(clientCfg.expectedEmailHash),
          deviceId: clientCfg.deviceId || '',
          fetchError: joinedFetchError,
        }
      : null;

    if (asJson) {
      console.log(
        JSON.stringify(
          {
            version: CLI_VERSION,
            localAccount: localAcct
              ? { maskedEmail: localAcct.maskedEmail, source: localAcct.source }
              : null,
            hosted: hostInfos,
            joined: joinedInfo,
            masterBinding: mCfg
              ? { maskedEmail: mCfg.maskedEmail || '', tapInstalled: tapSt.installed, tapChained: tapSt.chained }
              : null,
            integrations: {
              hookEnabled: Boolean(hookSt.hookInstalled && hookSt.hookEnabled),
              skillInstalled: Boolean(hookSt.skillInstalled),
              daemonInstalled: Boolean(daemonSt.installed),
              daemonKind: daemonSt.kind,
            },
          },
          null,
          2,
        ),
      );
      return;
    }

    const accessModeLabel = (mode) => {
      if (mode === 'cli-only') return 'cli-only (仅 CLI 免密登录)';
      if (mode === 'view-key') return 'view-key (访问口令)';
      if (mode === 'public') return 'public (公开只读)';
      return mode || '';
    };

    console.log(`agy-family v${CLI_VERSION} — 家庭组与账号总览\n`);

    console.log('👤 本机当前 Antigravity 账号:');
    if (localAcct) {
      console.log(`   ${localAcct.email || localAcct.maskedEmail}  (来源: ${localAcct.source})`);
    } else {
      console.log('   (未检测到本地已登录的 Antigravity 账号)');
    }

    console.log(`\n🏠 我管理的家庭组 (Hosted Groups — ${hostInfos.length}):`);
    if (hostInfos.length === 0) {
      console.log('   (暂无 — 运行 "agy-family deploy --self --daemon" 免费一键部署家庭组看板)');
    } else {
      for (const h of hostInfos) {
        const star = h.active ? '★ ' : '  ';
        const activeTag = h.active ? ' [当前默认]' : '';
        console.log(`   [${h.index}] ${star}${h.id}  (${h.boardTitle})${activeTag}`);
        console.log(`       网址   : ${h.url || '(未知)'}`);
        const infra = [
          h.provider,
          h.workerName ? `Worker: ${h.workerName}` : '',
          h.databaseName ? `D1: ${h.databaseName}` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        if (infra) console.log(`       部署   : ${infra}`);
        if (h.accessMode) console.log(`       权限   : ${accessModeLabel(h.accessMode)}`);
        const mqLine = formatMasterQuotaLine(h.masterSubscriptionQuota);
        if (mqLine) {
          const acctSuffix = h.masterSubscriptionQuota?.accountLabel
            ? ` (${h.masterSubscriptionQuota.accountLabel})`
            : '';
          console.log(`       主号   : ${mqLine}${acctSuffix}`);
        }
        if (h.fetchError) {
          console.log(`       状态   : 离线或无法连接 (${h.fetchError})`);
        } else if (offline) {
          console.log('       成员   : (已跳过联网查询，去掉 --offline 查看实时成员)');
        } else {
          console.log(`       成员   : ${h.memberCount}/6`);
          for (const m of h.members) {
            const roleTag = m.role === 'manager' ? '[主号]' : '[成员]';
            const emailStr = m.emailHint ? `  ${m.emailHint}` : '';
            const quotaStr = m.quotaPct != null ? ` · 份额 ${m.quotaPct}%` : '';
            const stateStr = m.online ? 'online' : 'offline';
            console.log(`         • ${m.name} ${roleTag}${emailStr}${quotaStr} · ${stateStr}`);
          }
        }
      }
    }

    console.log('\n👥 我加入的家庭组 (Joined Group):');
    if (!joinedInfo) {
      console.log('   (暂未加入 — 运行 "agy-family join <邀请码> --daemon" 加入家庭组)');
    } else {
      const sameTag = joinedInfo.sameAsHostedIndex
        ? `  (同我管理的家庭组 [${joinedInfo.sameAsHostedIndex}] ${joinedInfo.sameAsHostedId})`
        : '';
      console.log(`   网址   : ${joinedInfo.url}${sameTag}`);
      if (joinedInfo.boardTitle) console.log(`   看板   : ${joinedInfo.boardTitle}`);
      const roleTag = joinedInfo.role === 'manager' ? ' [主号]' : joinedInfo.role ? ' [成员]' : '';
      const onlineTag = joinedInfo.online === true ? ' · online' : joinedInfo.online === false ? ' · offline' : '';
      console.log(`   成员   : ${joinedInfo.memberName || '(已绑定)'}${roleTag}${onlineTag}`);
      if (joinedInfo.emailHint || joinedInfo.hasExpectedEmailHash) {
        const matchLabel =
          joinedInfo.accountMatch === 'matched'
            ? '✓ 与本机当前账号匹配'
            : joinedInfo.accountMatch === 'mismatch'
              ? `⚠ 与本机当前账号(${localAcct?.email || localAcct?.maskedEmail || '未知'})不匹配，已暂停上报`
              : '已绑定 SHA-256 邮箱';
        console.log(`   绑定号 : ${joinedInfo.emailHint ? `${joinedInfo.emailHint} · ` : ''}${matchLabel}`);
      }
      if (joinedInfo.deviceId) console.log(`   设备ID : ${joinedInfo.deviceId}`);
      if (joinedInfo.fetchError) console.log(`   状态   : 无法连接 (${joinedInfo.fetchError})`);
    }

    console.log('\n⚙ 本地自动化:');
    console.log(`   /family 钩子 : ${hookSt.hookInstalled && hookSt.hookEnabled ? '已启用' : '未启用'}`);
    console.log(`   定时守护进程 : ${daemonSt.installed ? `已安装 (${daemonSt.kind})` : '未安装'}`);
    const masterDisplay = mCfg?.emailAddress || mCfg?.maskedEmail || '已绑定';
    const masterMatchNote =
      mCfg?.emailHash && localAcct?.emailHash && mCfg.emailHash !== localAcct.emailHash
        ? ` · 当前本机为 ${localAcct.email || localAcct.maskedEmail}（已隔离保护，不覆盖主号）`
        : '';
    console.log(
      `   主号余量采集 : ${mCfg ? `${masterDisplay} · ${tapSt.installed ? (tapSt.chained ? '已激活 (与原状态栏链式共存)' : '已激活 (独立)') : '未安装 statusLine 钩子'}${masterMatchNote}` : '未绑定'}`,
    );

    console.log('\n快捷命令:');
    if (hostInfos.length > 1) {
      console.log('   切换默认家庭组 : agy-family host use <组名或序号>');
      console.log('   打开指定家庭组 : agy-family open <组名或序号>  |  agy-family open --joined');
      console.log('   邀请家庭成员   : agy-family invite "名字" --group <组名或序号> --email "xxx@gmail.com"');
    } else {
      console.log('   免密打开看板 : agy-family open');
      if (hostInfos.length === 1 && joinedInfo && !joinedInfo.sameAsHostedIndex) {
        console.log('   打开加入的组 : agy-family open --joined');
      }
      if (hostInfos.length === 1) {
        console.log('   新建家庭组   : agy-family deploy --name <组名> --title "<看板标题>"');
      }
    }
    return;
  }

  if (cmd === 'open') {
    const printLinkOnly = args.includes('--link') || args.includes('--print-link') || args.includes('--url-only');
    const readonly = args.includes('--readonly') || args.includes('--member');
    const openJoined = args.includes('--joined');
    const ttlFlag = readFlag(args, '--ttl');
    const ttlSec = ttlFlag ? Number(ttlFlag) || 60 : printLinkOnly ? 300 : 60;
    const urlOverride = readFlag(args, '--url');
    const adminKeyOverride = readFlag(args, '--admin-key');
    const groupFlag = readFlag(args, '--group') || readFlag(args, '--host');

    const openValueFlags = new Set(['--ttl', '--url', '--admin-key', '--group', '--host']);
    let groupPositional = '';
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (openValueFlags.has(a)) {
        i += 1;
        continue;
      }
      if (a.startsWith('--')) continue;
      if (!groupPositional) groupPositional = a;
    }
    const groupSelector = groupFlag || groupPositional;

    let selectedHost = null;
    if (groupSelector) {
      selectedHost = resolveHostEntry(groupSelector);
      if (!selectedHost) {
        console.error(`Hosted family group not found: "${groupSelector}". Run "agy-family ls" to see all family groups.`);
        process.exit(1);
      }
    } else if (!openJoined) {
      selectedHost = resolveHostEntry('');
    }

    const cfg = getOrCreateClientConfig();
    const targetUrl = (urlOverride || (openJoined ? cfg?.url : selectedHost?.url || cfg?.url) || '').replace(/\/+$/, '');
    if (!targetUrl) {
      console.error(
        openJoined
          ? 'Not joined to any family board yet. Run "agy-family join <invite>".'
          : 'Not joined or linked to any family board yet. Run "agy-family join <invite>" or "agy-family deploy".',
      );
      process.exit(1);
    }

    const matchedHostForUrl =
      selectedHost && selectedHost.url && selectedHost.url.replace(/\/+$/, '') === targetUrl
        ? selectedHost
        : readHostsRegistry().hosts.find((h) => h.url && h.url.replace(/\/+$/, '') === targetUrl) || null;
    const hostMatches = Boolean(!openJoined && matchedHostForUrl?.adminKey);
    const clientMatches = Boolean(cfg?.url && cfg.url.replace(/\/+$/, '') === targetUrl && cfg.token);
    const useAdminKey = readonly || openJoined ? '' : (adminKeyOverride || (hostMatches ? matchedHostForUrl.adminKey : ''));
    const useToken = clientMatches ? cfg.token : (!useAdminKey && cfg?.token ? cfg.token : '');

    const res = await requestWebLoginTicket({
      url: targetUrl,
      token: useToken,
      adminKey: useAdminKey,
      readonly: readonly || openJoined,
      ttlSec,
    });

    const roleLabel = res.scope === 'admin'
      ? `admin${res.memberName ? ` + ${res.memberName}` : ''}`
      : (res.memberName || 'member');
    if (printLinkOnly) {
      console.log(`One-time login link (${roleLabel}, valid ${res.expiresInSec}s, single use):`);
      console.log(res.enterUrl);
      return;
    }

    openUrlInSystemBrowser(res.enterUrl);
    console.log(`✓ Opened family board in browser (${roleLabel}, one-time ticket valid ${res.expiresInSec}s)`);
    console.log(`  Board URL : ${targetUrl}`);
    return;
  }

  if (cmd === 'status') {
    const cfg = getOrCreateClientConfig();
    const groupSelector = readFlag(args, '--group') || readFlag(args, '--host');
    const host = groupSelector ? resolveHostEntry(groupSelector) : resolveHostEntry('');
    if (groupSelector && !host) {
      console.error(`Hosted family group not found: "${groupSelector}". Run "agy-family ls" to see all family groups.`);
      process.exit(1);
    }
    const targetUrl = (groupSelector ? host?.url : cfg.url || host?.url) || '';
    if (!targetUrl) {
      console.error('Not joined to any family group yet. Run: agy-family join <agyfam://join?...>');
      process.exit(1);
    }
    const pIdx = args.indexOf('--period');
    const period = pIdx >= 0 ? args[pIdx + 1] || 'today' : 'today';
    const kIdx = args.indexOf('--view-key');
    const viewKey = kIdx >= 0 ? args[kIdx + 1] || '' : cfg.viewKey || '';
    const normTargetUrl = targetUrl.replace(/\/+$/, '');
    const hostMatches = Boolean(host?.url && host.url.replace(/\/+$/, '') === normTargetUrl && host.adminKey);
    const clientMatches = Boolean(cfg?.url && cfg.url.replace(/\/+$/, '') === normTargetUrl && cfg.token);
    const board = await fetchBoardSummary({
      url: targetUrl,
      viewKey,
      token: clientMatches ? cfg.token : '',
      adminKey: hostMatches ? host.adminKey : '',
      period,
    });
    const s = board.summary || {};
    const headerExtra =
      s.quotaMode === 'pool'
        ? `Pool Used ${s.poolUsedPct ?? 0}% (${Number(s.poolTotalCredits || 0).toLocaleString()} Credits · ref $${Number(s.totalUsd || 0).toFixed(2)})`
        : `Ref $${Number(s.totalUsd || 0).toFixed(2)}`;
    console.log(
      `${board.boardTitle} (${board.period}) — Online ${s.onlineCount}/${s.memberCount} (limit ${s.maxMembers || 6}) · ${headerExtra}`,
    );
    const mqLine = formatMasterQuotaLine(board.masterSubscriptionQuota);
    if (mqLine) console.log(`  ${mqLine}`);
    for (const m of board.members || []) {
      const role = m.role === 'manager' ? ' [Master]' : '';
      const qStatus = m.quotaStatus || 'ok';
      const flag = qStatus === 'over' ? ' [OVER SHARE]' : qStatus === 'warn' ? ' [ABOVE SHARE]' : '';
      const acctFlag =
        m.accountStatus === 'mismatch'
          ? ' [non-family paused]'
          : m.accountStatus === 'verified'
            ? ' [✓ family acct]'
            : '';
      const shareStr = `${Number(m.sharePct || 0).toFixed(1)}%`.padStart(6);
      const quotaStr = `quota ${Number(m.quotaPct ?? 100).toFixed(1)}%`.padEnd(13);
      console.log(
        `  ${(m.name + role).padEnd(18)} ${shareStr} (${quotaStr} · ref $${Number(m.usedUsd || 0).toFixed(2)})  ${m.online ? 'online' : 'offline'}${acctFlag}${flag}`,
      );
    }
    return;
  }

  if (cmd === 'leave') {
    rmSync(clientConfigPath(), { force: true });
    rmSync(syncedHashesPath(), { force: true });
    rmSync(accountLedgerPath(), { force: true });
    rmSync(lastResultPath(), { force: true });
    console.log('✓ Disconnected from family group and removed local invite token.');
    return;
  }

  if (cmd === 'uninstall') {
    uninstallAntigravityIntegration();
    uninstallStatusLineTap();
    uninstallBackgroundDaemon();
    removeMasterConfig();
    rmSync(clientConfigPath(), { force: true });
    rmSync(syncedHashesPath(), { force: true });
    rmSync(accountLedgerPath(), { force: true });
    rmSync(lastResultPath(), { force: true });
    rmSync(scanCachePath(), { force: true });
    console.log('✓ Removed agy-family hook, /family skill, background daemon, and local credentials.');
    return;
  }

  if (cmd === 'deploy' || cmd === 'up') {
    const workerName = readFlag(args, '--name');
    const databaseName = readFlag(args, '--db-name');
    const databaseId = readFlag(args, '--db-id');
    const boardTitle = readFlag(args, '--title');
    const adminKey = readFlag(args, '--admin-key');
    const rotateKey = args.includes('--rotate-key');
    const dryRun = args.includes('--dry-run');
    const joinSelf = args.includes('--self') || args.includes('--join-self');
    const noHook = args.includes('--no-hook');
    const withDaemon = args.includes('--daemon');
    const selfName = readFlag(args, '--member') || (() => {
      try {
        return userInfo().username || 'Owner';
      } catch {
        return 'Owner';
      }
    })();
    const selfEmail = readFlag(args, '--email');
    const selfQuota = readFlag(args, '--quota');

    const res = await deployToCloudflare({
      packageRoot: PACKAGE_ROOT,
      workerName,
      databaseName,
      databaseId,
      boardTitle,
      adminKey,
      rotateKey,
      dryRun,
      version: CLI_VERSION,
    });

    if (dryRun) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    console.log(`\n✓ Deployed agy-family v${CLI_VERSION} to Cloudflare Workers + D1!`);
    console.log(`  Board URL  : ${res.url}`);
    console.log(`  Admin Key  : ${res.adminKey}`);
    console.log(`  D1 DB      : ${res.databaseName} (${res.databaseId})`);
    console.log(`  Host Saved : ${res.hostConfigPath}`);
    if (res.pricingSync?.ok) {
      console.log(`  Pricing    : synced ${res.pricingSync.count} model rates from ${res.pricingSync.source}`);
    }

    if (joinSelf) {
      const existingClient = getOrCreateClientConfig();
      const normExistingUrl = String(existingClient?.url || '').replace(/\/+$/, '');
      if (existingClient?.token && normExistingUrl === res.url) {
        console.log(`\n✓ This device is already joined to ${res.url} as "${existingClient.memberName || 'member'}".`);
        await runSyncOnce({ cfg: existingClient, dryRun: false, fullSync: false });
      } else {
        const overview = await adminApiRequest({
          url: res.url,
          adminKey: res.adminKey,
          path: '/api/admin/overview',
        });
        const existingMgr = (overview.members || []).find((m) => m.role === 'manager' && m.active);
        if (existingMgr) {
          console.log(
            `\nℹ Family Manager "${existingMgr.name}" already exists on this board (skipped creating duplicate manager).`,
          );
          console.log(
            `  To invite another member, run: agy-family invite "<name>" --email "<gmail>"`,
          );
        } else {
          const created = await createMemberInvite({
            url: res.url,
            adminKey: res.adminKey,
            name: selfName,
            role: 'manager',
            email: selfEmail,
            quotaPct: selfQuota ? Number(selfQuota) : null,
          });
          console.log(`\n✓ Created Family Manager "${created.member?.name || selfName}" — joining this device now...`);
          await performJoin({ rawInvite: created.inviteUri, noHook, withDaemon });
        }
      }
    }

    console.log('\nNext steps:');
    console.log('  Open board    : agy-family open');
    console.log('  Master quota  : agy-family master bind --daemon');
    console.log('  Invite member : agy-family invite "Alice" --email "alice@gmail.com"');
    if (!joinSelf) {
      console.log('  Join yourself : agy-family deploy --self --member "YourName" --daemon');
    }
    return;
  }

  if (cmd === 'invite') {
    const valueFlags = new Set(['--email', '--quota', '--role', '--color', '--url', '--admin-key', '--group', '--host']);
    const pos = [];
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (valueFlags.has(a)) {
        i += 1;
        continue;
      }
      if (a.startsWith('--')) continue;
      pos.push(a);
    }
    const memberName = pos.join(' ').trim();
    if (!memberName) {
      console.error('Usage: agy-family invite <name> [--group <group>] [--email <gmail>] [--quota <pct>] [--role member|manager]');
      process.exit(1);
    }
    const groupSelector = readFlag(args, '--group') || readFlag(args, '--host');
    const hostCfg = groupSelector ? resolveHostEntry(groupSelector) : resolveHostEntry('');
    if (groupSelector && !hostCfg) {
      console.error(`Hosted family group not found: "${groupSelector}". Run "agy-family ls" to see all family groups.`);
      process.exit(1);
    }
    const url = readFlag(args, '--url') || hostCfg?.url || '';
    const adminKey = readFlag(args, '--admin-key') || hostCfg?.adminKey || process.env.AGY_FAMILY_ADMIN_KEY || '';
    if (!url || !adminKey) {
      console.error(
        'No hosted board configured locally. Run "agy-family deploy" first, or link an existing board with:\n  agy-family host link --url <https://...> --admin-key <adm_...>',
      );
      process.exit(1);
    }
    const email = readFlag(args, '--email');
    const quotaRaw = readFlag(args, '--quota');
    const role = readFlag(args, '--role') || 'member';
    const color = readFlag(args, '--color');
    const asJson = args.includes('--json');

    const res = await createMemberInvite({
      url,
      adminKey,
      name: memberName,
      role,
      email,
      quotaPct: quotaRaw ? Number(quotaRaw) : null,
      color,
    });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    const m = res.member || {};
    console.log(`✓ Created ${m.role === 'manager' ? 'Family Manager' : 'member'} "${m.name || memberName}" on ${url}`);
    if (m.emailHint) console.log(`  Bound Google Email : ${m.emailHint} (SHA-256 only; non-family auto-excluded)`);
    if (m.quotaPct != null) console.log(`  Quota Share        : ${m.quotaPct}%`);
    console.log('\nSend this one-line join command (works for both Antigravity Desktop IDE & agy CLI):');
    console.log(`  ${res.joinCommand}`);
    console.log('Then open the web board anytime with: agy-family open');
    console.log('\nRaw invite code:');
    console.log(`  ${res.inviteUri}`);
    return;
  }

  if (cmd === 'master') {
    const action = (args[1] || 'status').toLowerCase();
    const urlOverride = readFlag(args, '--url');
    const adminKeyOverride = readFlag(args, '--admin-key');
    const groupSelector = readFlag(args, '--group') || readFlag(args, '--host');
    const host = groupSelector ? resolveHostEntry(groupSelector) : resolveHostEntry('');
    if (groupSelector && !host) {
      console.error(`Hosted family group not found: "${groupSelector}". Run "agy-family ls" to see all family groups.`);
      process.exit(1);
    }
    const targetUrl = urlOverride || host?.url || '';
    const targetKey = adminKeyOverride || host?.adminKey || '';

    if (action === 'unlink' || action === 'remove' || action === 'clear') {
      const sl = uninstallStatusLineTap();
      const removed = removeMasterConfig();
      console.log(`✓ Local master subscription binding: ${removed ? 'removed' : 'not configured'}.`);
      if (sl.restored) {
        console.log(`✓ Antigravity statusLine: ${sl.hadChained ? 'restored previous statusLine command' : 'removed capture hook'}.`);
      }
      return;
    }

    if (action === 'set') {
      if (!targetUrl || !targetKey) {
        console.error('No hosted board configured. Run "agy-family host link --url <...> --admin-key <...>" or pass --url and --admin-key.');
        process.exit(1);
      }
      const g5 = readFlag(args, '--gemini-5h');
      const gw = readFlag(args, '--gemini-weekly');
      const tp5 = readFlag(args, '--3p-5h') || readFlag(args, '--claude-5h');
      const tpw = readFlag(args, '--3p-weekly') || readFlag(args, '--claude-weekly');
      const tier = readFlag(args, '--tier') || 'Google AI Ultra';
      const label = readFlag(args, '--label') || '';
      const payload = {
        planTier: normalizePlanTier(tier),
        accountLabel: label,
        source: 'manual',
        observedAt: Date.now(),
        ...(g5 !== '' ? { gemini5hPct: Number(g5) } : {}),
        ...(gw !== '' ? { geminiWeeklyPct: Number(gw) } : {}),
        ...(tp5 !== '' ? { thirdParty5hPct: Number(tp5) } : {}),
        ...(tpw !== '' ? { thirdPartyWeeklyPct: Number(tpw) } : {}),
      };
      const res = await pushMasterQuotaToServer({ url: targetUrl, adminKey: targetKey, quota: payload });
      console.log(`✓ Updated master subscription quota -> ${formatMasterQuotaLine(res.masterSubscriptionQuota)}`);
      return;
    }

    if (action === 'sync') {
      if (!targetUrl || !targetKey) {
        console.error('No hosted board configured. Run "agy-family deploy" or "agy-family host link --url <...> --admin-key <...>".');
        process.exit(1);
      }
      const mCfg = readMasterConfig();
      if (!mCfg) {
        console.error('No master account bound yet. Run "agy-family master bind --daemon".');
        process.exit(1);
      }
      const res = await runMasterQuotaSync({
        quiet: args.includes('--quiet'),
        urlOverride: targetUrl,
        adminKeyOverride: targetKey,
        refresh: args.includes('--refresh') || args.includes('--refresh-quota'),
        noProbe: args.includes('--no-probe'),
      });
      if (!res) process.exit(1);
      return;
    }

    if (action === 'bind') {
      const explicitEmail = readFlag(args, '--email').trim().toLowerCase();
      let emailHash = '';
      let emailAddress = '';
      let maskedEmail = '';
      let boundSource = '';
      let boardMgr = null;

      if (targetUrl && targetKey) {
        try {
          const ov = await adminApiRequest({ url: targetUrl, adminKey: targetKey, path: '/api/admin/overview', timeoutMs: 8_000 });
          boardMgr = (ov.members || []).find((m) => m.role === 'manager' && m.active) || null;
        } catch {
          boardMgr = null;
        }
      }

      if (explicitEmail) {
        emailHash = hashEmailSha256(explicitEmail);
        emailAddress = explicitEmail;
        maskedEmail = maskEmailHint(explicitEmail);
        boundSource = 'explicit';
      } else if (boardMgr && (boardMgr.expected_email_hash || boardMgr.email_address)) {
        emailAddress = String(boardMgr.email_address || '').trim().toLowerCase();
        emailHash = String(boardMgr.expected_email_hash || (emailAddress ? hashEmailSha256(emailAddress) : '')).trim().toLowerCase();
        maskedEmail = String(boardMgr.email_hint || (emailAddress ? maskEmailHint(emailAddress) : '')).trim();
        boundSource = 'board-manager';
      } else {
        const detected = readLocalActiveEmailHint();
        if (detected) {
          emailHash = detected.emailHash;
          emailAddress = detected.email || '';
          maskedEmail = detected.maskedEmail;
          boundSource = detected.source || 'local';
        }
      }

      const saved = {
        emailHash,
        ...(emailAddress ? { emailAddress } : {}),
        maskedEmail,
        boundAt: Date.now(),
      };
      const cfgFile = writeMasterConfig(saved);
      const tap = installStatusLineTap({
        executable: process.execPath,
        cliPath: THIS_CLI_PATH,
      });

      const displayAcct = emailAddress || maskedEmail || '(will lock onto active agy account)';
      const srcNote = boundSource === 'board-manager' ? ` (aligned with board manager "${boardMgr?.name || 'Master'}")` : '';
      console.log(`✓ Bound Master Subscription Account: ${displayAcct}${srcNote}`);
      console.log(`  Master Config : ${cfgFile} (zero Google tokens stored)`);
      console.log(
        `  Quota Capture : installed built-in statusLine tap (${tap.chained ? 'chained seamlessly with your existing statusLine' : 'standalone'})`,
      );

      if (boardMgr?.expected_email_hash && emailHash && boardMgr.expected_email_hash !== emailHash) {
        console.warn(
          `⚠ Warning: Board manager "${boardMgr.name}" is bound to ${boardMgr.email_address || boardMgr.email_hint}, which differs from ${displayAcct}. Server will reject mismatched quota updates until they match.`,
        );
      }

      const localNow = readLocalActiveEmailHint();
      if (localNow?.emailHash && emailHash && localNow.emailHash !== emailHash) {
        console.log(
          `ℹ Note: Local Antigravity CLI is currently signed into ${localNow.email || localNow.maskedEmail} (not Master ${displayAcct}).`,
        );
        console.log(
          `  ${localNow.email || localNow.maskedEmail} will NEVER overwrite Master quota; quota auto-syncs whenever ${displayAcct} is active in agy CLI.`,
        );
      }

      if (args.includes('--daemon')) {
        const d = installBackgroundDaemon({
          executable: process.execPath,
          cliPath: THIS_CLI_PATH,
          intervalSeconds: resolveSyncIntervalSeconds(),
        });
        if (d.kind === 'launchd' || d.kind === 'cron' || d.kind === 'schtasks') {
          console.log(`✓ Background sync daemon active (${d.kind}, every ${d.intervalSeconds}s)`);
        }
      }

      const existingQ = extractLocalSubscriptionQuota({ masterConfig: saved });
      if (targetUrl && targetKey) {
        if (existingQ) {
          await runMasterQuotaSync({ quiet: false, urlOverride: targetUrl, adminKeyOverride: targetKey });
        } else if (!localNow?.emailHash || !emailHash || localNow.emailHash === emailHash) {
          console.log('ℹ Probing live master subscription quota via agy CLI (0 tokens)...');
          const syncRes = await runMasterQuotaSync({ quiet: false, urlOverride: targetUrl, adminKeyOverride: targetKey, refresh: true });
          if (!syncRes) {
            console.log('ℹ Quota auto-refreshes every 15m in background via daemon (0 tokens), or calibrate immediately with `agy-family master set`.');
          }
        } else {
          console.log('ℹ Quota auto-refreshes whenever the bound master account is signed in (or via any verified family member), or calibrate with `agy-family master set`.');
        }
      } else {
        console.log('ℹ No hosted board linked yet — run "agy-family deploy" or "agy-family host link".');
      }
      return;
    }

    // Default: `agy-family master status`
    const mCfg = readMasterConfig();
    const tapStatus = inspectStatusLineTap();
    const localNow = readLocalActiveEmailHint();
    console.log('Master Subscription Quota Status (100% Standalone · Zero Secrets):');
    if (mCfg) {
      const mDisp = mCfg.emailAddress || mCfg.maskedEmail || '(any active agy account)';
      console.log(`  Bound Account : ${mDisp}`);
      if (localNow) {
        const matchStr =
          !mCfg.emailHash
            ? ''
            : localNow.emailHash === mCfg.emailHash
              ? ' (✓ matches Master)'
              : ' (≠ Master — protected from overwrite)';
        console.log(`  Local CLI Now : ${localNow.email || localNow.maskedEmail}${matchStr}`);
      }
      console.log(
        `  Quota Capture : ${tapStatus.installed ? `active (${tapStatus.chained ? 'chained with existing statusLine' : 'standalone'})` : 'not installed (run "agy-family master bind --daemon")'}`,
      );
      console.log(`  Config File   : ${masterConfigPath()}`);
      const localQ = extractLocalSubscriptionQuota({ masterConfig: mCfg });
      if (localQ) {
        const g5 = localQ.buckets['gemini-5h']?.remainingFraction;
        const gw = localQ.buckets['gemini-weekly']?.remainingFraction;
        const c5 = localQ.buckets['3p-5h']?.remainingFraction;
        const cw = localQ.buckets['3p-weekly']?.remainingFraction;
        console.log(
          `  Local Cache   : ${localQ.planTier ? `${localQ.planTier} · ` : ''}Gemini 5h ${g5 !== undefined ? `${Math.round(g5 * 100)}%` : '—'} · wk ${gw !== undefined ? `${Math.round(gw * 100)}%` : '—'} | 3P 5h ${c5 !== undefined ? `${Math.round(c5 * 100)}%` : '—'} · wk ${cw !== undefined ? `${Math.round(cw * 100)}%` : '—'}`,
        );
      } else {
        console.log('  Local Cache   : waiting for next `agy` turn (or run `agy-family master set ...`)');
      }
    } else {
      console.log('  Bound Account : none');
      console.log('  Quick setup   : agy-family master bind --daemon [--email master@gmail.com]');
    }
    if (targetUrl && targetKey) {
      try {
        const ov = await adminApiRequest({ url: targetUrl, adminKey: targetKey, path: '/api/admin/overview', timeoutMs: 8_000 });
        const line = formatMasterQuotaLine(ov.masterSubscriptionQuota);
        console.log(`  Live Board    : ${line || 'not synced yet'}`);
      } catch (err) {
        console.log(`  Live Board    : unreachable (${err.message})`);
      }
    }
    return;
  }

  if (cmd === 'host') {
    const action = (args[1] || 'show').toLowerCase();
    if (action === 'ls' || action === 'list') {
      const reg = readHostsRegistry();
      if (args.includes('--json')) {
        console.log(JSON.stringify(reg, null, 2));
        return;
      }
      if (reg.hosts.length === 0) {
        console.log('No hosted boards configured on this machine yet.');
        console.log('  Deploy a free Cloudflare board : agy-family deploy --self --daemon');
        console.log('  Or link an existing board      : agy-family host link --url <https://...> --admin-key <adm_...>');
        return;
      }
      console.log(`Hosted Family Groups (${reg.hosts.length}) — Registry: ${hostsRegistryPath()}`);
      reg.hosts.forEach((h, idx) => {
        const star = h.id === reg.active ? '★' : ' ';
        const tag = h.id === reg.active ? ' [active]' : '';
        console.log(`  [${idx + 1}] ${star} ${h.id}  (${h.boardTitle || 'Antigravity 家庭组'})${tag}`);
        console.log(`        URL    : ${h.url || '(unknown)'}`);
        console.log(`        Infra  : ${h.provider || 'cloudflare'}${h.workerName ? ` · Worker: ${h.workerName}` : ''}${h.databaseName ? ` · D1: ${h.databaseName}` : ''}`);
      });
      console.log('\nSwitch active family group: agy-family host use <name|index>');
      return;
    }
    if (action === 'use' || action === 'switch') {
      const selector = args[2] || '';
      if (!selector) {
        console.error('Usage: agy-family host use <group-name|index|url>');
        process.exit(1);
      }
      const switched = setActiveHost(selector);
      if (!switched) {
        console.error(`Hosted family group not found: "${selector}". Run "agy-family host ls" to view saved family groups.`);
        process.exit(1);
      }
      console.log(`✓ Switched active family group -> ${switched.entry.id} (${switched.entry.boardTitle || 'Antigravity 家庭组'})`);
      console.log(`  Board URL : ${switched.entry.url}`);
      return;
    }
    if (action === 'link') {
      const url = readFlag(args, '--url').replace(/\/+$/, '');
      const adminKey = readFlag(args, '--admin-key');
      if (!url || !adminKey) {
        console.error(
          'Usage: agy-family host link --url <https://...> --admin-key <adm_...> [--name <alias>] [--db-name <db>] [--db-id <uuid>] [--title <title>]',
        );
        process.exit(1);
      }
      const explicitName = readFlag(args, '--name');
      const existing = resolveHostEntry(explicitName || url) || {};
      const entryId = explicitName ? sanitizeWorkerName(explicitName) : deriveHostEntryId({ ...existing, url });
      const workerName = explicitName
        ? sanitizeWorkerName(explicitName)
        : existing.workerName || (url.includes('.workers.dev') ? entryId : '');
      const databaseName = readFlag(args, '--db-name') || existing.databaseName || (workerName ? `${workerName}-db` : '');
      const databaseId = readFlag(args, '--db-id') || existing.databaseId || '';
      const boardTitle = readFlag(args, '--title') || existing.boardTitle || 'Antigravity 家庭组';
      const saved = upsertHostEntry(
        {
          id: entryId,
          name: entryId,
          provider: url.includes('.workers.dev') || databaseId ? 'cloudflare' : 'self-hosted',
          ...(workerName ? { workerName } : {}),
          ...(databaseName ? { databaseName } : {}),
          ...(databaseId ? { databaseId } : {}),
          url,
          adminKey,
          boardTitle,
          version: CLI_VERSION,
          linkedAt: Date.now(),
        },
        { setActive: true },
      );
      console.log(`✓ Linked hosted board "${saved.entry.id}" -> ${url}`);
      console.log(`  Saved to : ${saved.hostsRegistryPath} (chmod 600, active)`);
      console.log('  You can now run "agy-family ls", "agy-family open", or "agy-family invite <name>".');
      return;
    }
    if (action === 'unlink' || action === 'remove') {
      const selector = args[2] && !args[2].startsWith('--') ? args[2] : '';
      const res = removeHostEntry(selector);
      if (!res.removed) {
        console.log(selector ? `Hosted family group not found: "${selector}".` : 'Local host config: not configured.');
        return;
      }
      console.log(`✓ Unlinked hosted family group "${res.removed.id}"${res.removed.url ? ` (${res.removed.url})` : ''}.`);
      if (res.nextActive) {
        console.log(`  Active family group is now: ${res.nextActive.id} (${res.nextActive.url})`);
      }
      return;
    }
    const selector = action !== 'show' && !action.startsWith('--') ? args[1] : '';
    const reg = readHostsRegistry();
    const cfg = selector ? resolveHostEntry(selector) : resolveHostEntry('');
    if (!cfg) {
      if (selector) {
        console.error(`Hosted family group not found: "${selector}". Run "agy-family host ls" to view saved family groups.`);
        process.exit(1);
      }
      console.log('No hosted board configured on this machine yet.');
      console.log('  Deploy a free Cloudflare board : agy-family deploy --self --daemon');
      console.log('  Or link an existing board      : agy-family host link --url <https://...> --admin-key <adm_...>');
      return;
    }
    if (args.includes('--json')) {
      console.log(JSON.stringify(cfg, null, 2));
      return;
    }
    console.log(`Hosted Family Group${reg.hosts.length > 1 ? ` (${cfg.id === reg.active ? 'active' : 'saved'}, ${reg.hosts.length} total)` : ''}:`);
    console.log(`  Name / ID  : ${cfg.id || cfg.workerName || 'agy-family'}`);
    console.log(`  Provider   : ${cfg.provider || 'cloudflare'}`);
    console.log(`  Board URL  : ${cfg.url || '(unknown)'}`);
    console.log(`  Admin Key  : ${cfg.adminKey || '(not saved)'}`);
    if (cfg.workerName) console.log(`  Worker     : ${cfg.workerName}`);
    if (cfg.databaseName) console.log(`  D1 DB      : ${cfg.databaseName}${cfg.databaseId ? ` (${cfg.databaseId})` : ''}`);
    console.log(`  Config     : ${hostConfigPath()}`);
    if (cfg.url && cfg.adminKey) {
      try {
        const ov = await adminApiRequest({ url: cfg.url, adminKey: cfg.adminKey, path: '/api/admin/overview', timeoutMs: 8_000 });
        const activeMembers = (ov.members || []).filter((m) => m.active);
        console.log(`  Members    : ${activeMembers.length}/6 (${activeMembers.map((m) => m.name).join(', ') || 'none'})`);
      } catch {
        // Offline or unreachable — skip live count quietly.
      }
    }
    if (reg.hosts.length > 1) {
      console.log('  All Groups : run "agy-family ls" or "agy-family host ls"');
    }
    return;
  }

  if (cmd === 'serve') {
    const portStr = readFlag(args, '--port');
    const hostStr = readFlag(args, '--host');
    const dbStr = readFlag(args, '--db');
    const keyStr = readFlag(args, '--admin-key');
    const titleStr = readFlag(args, '--title');
    const publicUrlStr = readFlag(args, '--public-url');
    const inst = await startNodeServer({
      ...(portStr ? { port: Number(portStr) } : {}),
      ...(hostStr ? { host: hostStr } : {}),
      ...(dbStr ? { dbPath: dbStr } : {}),
      ...(keyStr ? { adminKey: keyStr } : {}),
      ...(publicUrlStr ? { publicBaseUrl: publicUrlStr } : {}),
      ...(titleStr ? { envDefaults: { boardTitle: titleStr } } : {}),
    });
    const displayUrl = publicUrlStr || `http://${inst.host === '0.0.0.0' ? '127.0.0.1' : inst.host}:${inst.port}`;
    console.log(`agy-family server listening on http://${inst.host}:${inst.port}`);
    console.log(`Board URL : ${displayUrl}`);
    console.log(`Admin Key : ${inst.adminKey}${inst.generatedAdminKey ? ' (auto-generated)' : ''}`);
    console.log(`Invite    : agy-family invite "Alice" --url ${displayUrl} --admin-key ${inst.adminKey}`);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  if (process.argv[2] === 'hook-run') {
    if (process.argv[3] !== 'statusline') process.stdout.write('{}');
    return;
  }
  console.error(`Error: ${err?.message || err}`);
  process.exit(1);
});
