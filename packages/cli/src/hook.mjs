// Antigravity IDE + CLI native integration for agy-family:
// - Global `/family` Skill (~/.gemini/skills/family/SKILL.md)
// - PreInvocation hook: intercepts bare `/family` commands with 0 tokens (inline Markdown)
//   and optionally shows a gentle non-blocking reminder if the member is over their agreed cap.
// - Stop hook: triggers a detached, throttled background delta sync right after each turn.
// - Optional OS background heartbeat daemon (macOS LaunchAgent / Linux crontab).

import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildSyncPayload,
  decodeInviteInput,
  extractEmailFromHookPayload,
  fetchBoardSummary,
  getOrCreateSharedDeviceId,
  hashEmailSha256,
  inspectStatusLineTap,
  pushSyncPayload,
  readLocalActiveEmailHint,
  readMasterConfig,
  requestWebLoginTicket,
  claimAutoSyncSlot,
  clampSyncIntervalSeconds,
  writeActiveAccountCache,
} from '../../core/src/index.mjs';
import { readHostsRegistry, resolveHostEntry } from './host.mjs';

export const FAMILY_HOOK_NAME = 'agy-family';
export const LAUNCHD_LABEL = 'io.agy-family.sync';
const OVER_CAP_REMINDER_COOLDOWN_MS = 30 * 60 * 1000;
const VALID_PERIODS = new Set(['today', '7d', 'cycle', '30d']);

export const FAMILY_SKILL_MD = `---
name: family
description: View Google Family Group Antigravity usage board, agreed cap progress, sync local stats, or audit last payload inline (zero tokens with PreInvocation hook).
---
<!-- agy-family: managed skill -->

# /family — Google Family Group Usage Board

When the \`agy-family\` \`PreInvocation\` hook is active in \`~/.gemini/config/hooks.json\`, bare commands such as:
- \`/family\` or \`/family today|7d|cycle|30d\`
- \`/family ls\` (list hosted & joined family groups, URLs, and bound accounts)
- \`/family open [group]\` (passwordless one-time browser login link)
- \`/family sync\` or \`/family sync --full\`
- \`/family audit\`
- \`/family join agyfam://join?d=...\`
- \`/family leave\`
are intercepted locally before calling the model (**0 tokens**).

If this skill reaches the model (for example, when the user asks a follow-up question like \`/family why did usage spike today?\` or the hook is disabled), run \`agy-family status\` (or \`agy-family sync\` / \`agy-family audit\`) via shell command and answer concisely.
`;

function shQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function writeJsonAtomic(filePath, data, mode = undefined) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, mode ? { encoding: 'utf8', mode } : 'utf8');
  if (mode) {
    try {
      chmodSync(tmpPath, mode);
    } catch {
      // Ignore chmod failures on non-POSIX systems.
    }
  }
  try {
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup failure.
    }
    throw err;
  }
}

function readJsonSafe(filePath) {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

export function agyHooksPath(home = homedir()) {
  return join(home, '.gemini', 'config', 'hooks.json');
}

export function agySkillDir(home = homedir()) {
  return join(home, '.gemini', 'skills', 'family');
}

export function agySkillPath(home = homedir()) {
  return join(agySkillDir(home), 'SKILL.md');
}

export function clientConfigDir(home = homedir()) {
  return join(home, '.config', 'agy-family');
}

export function buildHookCommand(executable, cliPath, eventArg, platform = process.platform) {
  if (platform === 'win32') {
    const encodedUrl = Buffer.from(pathToFileURL(cliPath).href).toString('base64');
    return `node -e "process.argv=['node','agy-family','hook-run','${eventArg}'];import(Buffer.from('${encodedUrl}','base64').toString())"`;
  }
  return `${shQuote(executable)} ${shQuote(cliPath)} hook-run ${eventArg}`;
}

function readHooksFile(filePath) {
  if (!existsSync(filePath)) return { exists: false, data: {}, error: null };
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, data: null, error: 'hooks.json root must be a JSON object' };
    }
    return { exists: true, data: parsed, error: null };
  } catch (err) {
    return { exists: true, data: null, error: err?.message || 'Failed to parse hooks.json' };
  }
}

export function installAntigravityIntegration({
  home = homedir(),
  executable = process.execPath,
  cliPath,
  platform = process.platform,
} = {}) {
  if (!cliPath) throw new Error('cliPath is required to install Antigravity hook.');

  const skillFile = agySkillPath(home);
  mkdirSync(dirname(skillFile), { recursive: true });
  writeFileSync(skillFile, FAMILY_SKILL_MD, 'utf8');

  const hooksFile = agyHooksPath(home);
  const { data, error } = readHooksFile(hooksFile);
  if (error) {
    throw new Error(`Cannot update ${hooksFile}: ${error}`);
  }

  const nextHooks = {
    ...(data || {}),
    [FAMILY_HOOK_NAME]: {
      PreInvocation: [
        {
          type: 'command',
          command: buildHookCommand(executable, cliPath, 'pre-invocation', platform),
          timeout: 15,
        },
      ],
      Stop: [
        {
          type: 'command',
          command: buildHookCommand(executable, cliPath, 'stop', platform),
          timeout: 5,
        },
      ],
    },
  };
  writeJsonAtomic(hooksFile, nextHooks);

  return { hooksFile, skillFile, installed: true };
}

export function uninstallAntigravityIntegration({ home = homedir() } = {}) {
  const hooksFile = agyHooksPath(home);
  const skillDir = agySkillDir(home);

  let removedHook = false;
  const { exists, data, error } = readHooksFile(hooksFile);
  if (exists && !error && data && Object.prototype.hasOwnProperty.call(data, FAMILY_HOOK_NAME)) {
    const next = { ...data };
    delete next[FAMILY_HOOK_NAME];
    writeJsonAtomic(hooksFile, next);
    removedHook = true;
  }

  let removedSkill = false;
  if (existsSync(skillDir)) {
    rmSync(skillDir, { recursive: true, force: true });
    removedSkill = true;
  }

  return { hooksFile, skillDir, removedHook, removedSkill };
}

export function inspectAntigravityIntegration({ home = homedir() } = {}) {
  const hooksFile = agyHooksPath(home);
  const skillFile = agySkillPath(home);
  const { data, error } = readHooksFile(hooksFile);
  const entry = !error && data ? data[FAMILY_HOOK_NAME] : null;
  const hookInstalled = Boolean(entry && typeof entry === 'object');
  const hookEnabled = hookInstalled && entry.enabled !== false;
  const skillInstalled = existsSync(skillFile);
  return {
    hooksFile,
    skillFile,
    hookInstalled,
    hookEnabled,
    skillInstalled,
    parseError: error,
  };
}

// --- OS Background Heartbeat Daemon (macOS launchd / Linux cron / Windows Task Scheduler) ---

export const WINDOWS_TASK_NAME = 'AgyFamilySync';

export function launchAgentPath(home = homedir()) {
  return join(home, 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`);
}

export function windowsDaemonScriptPath(home = homedir()) {
  return join(clientConfigDir(home), 'daemon-run.vbs');
}

function daemonIntervalPath(home = homedir()) {
  return join(clientConfigDir(home), 'daemon-interval.json');
}

function readInstalledDaemonInterval(home) {
  const saved = readJsonSafe(daemonIntervalPath(home));
  if (saved && Number.isFinite(Number(saved.intervalSeconds))) {
    return clampSyncIntervalSeconds(saved.intervalSeconds);
  }
  return null;
}

function writeInstalledDaemonInterval(home, intervalSeconds) {
  writeJsonAtomic(daemonIntervalPath(home), { intervalSeconds }, 0o600);
}

function clearInstalledDaemonInterval(home) {
  rmSync(daemonIntervalPath(home), { force: true });
}

function osWakeSeconds(platform, intervalSeconds) {
  const sec = clampSyncIntervalSeconds(intervalSeconds);
  if (platform === 'darwin' || sec < 60) return sec;
  const mins = Math.max(1, Math.min(60, Math.round(sec / 60)));
  return mins * 60;
}

function vbsEscape(str) {
  return String(str).replaceAll('"', '""');
}

function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function installBackgroundDaemon({
  home = homedir(),
  executable = process.execPath,
  cliPath,
  intervalSeconds = 180,
  platform = process.platform,
  dryRunSystemctl = false,
} = {}) {
  if (!cliPath) throw new Error('cliPath is required to install background daemon.');
  const sec = clampSyncIntervalSeconds(intervalSeconds);
  const wake = osWakeSeconds(platform, sec);

  if (platform === 'darwin') {
    const plistFile = launchAgentPath(home);
    mkdirSync(dirname(plistFile), { recursive: true });
    const logDir = clientConfigDir(home);
    mkdirSync(logDir, { recursive: true });
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(executable)}</string>
    <string>${escapeXml(cliPath)}</string>
    <string>sync</string>
    <string>--quiet</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${escapeXml(join(home, '.local', 'bin'))}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>StartInterval</key>
  <integer>${wake}</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${escapeXml(join(logDir, 'daemon.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(join(logDir, 'daemon.log'))}</string>
</dict>
</plist>
`;
    writeFileSync(plistFile, plist, 'utf8');
    if (!dryRunSystemctl) {
      try {
        execFileSync('launchctl', ['unload', plistFile], { stdio: 'ignore' });
      } catch {
        // Not previously loaded.
      }
      try {
        execFileSync('launchctl', ['load', plistFile], { stdio: 'ignore' });
      } catch {
        // Fallback: plist is still on disk and loads on next login.
      }
    }
    writeInstalledDaemonInterval(home, sec);
    return { kind: 'launchd', path: plistFile, intervalSeconds: sec, wakeSeconds: wake };
  }

  if (platform === 'linux') {
    const marker = '# agy-family-sync';
    const once = `${shQuote(executable)} ${shQuote(cliPath)} sync --quiet`;
    let cronLine;
    let wakeSeconds;
    if (sec < 60) {
      const bursts = Math.max(1, Math.floor(55 / sec));
      cronLine = `* * * * * i=0; while [ "$i" -lt ${bursts} ]; do ${once}; i=$((i+1)); if [ "$i" -lt ${bursts} ]; then sleep ${sec}; fi; done >/dev/null 2>&1 ${marker}`;
      wakeSeconds = sec;
    } else {
      const mins = Math.max(1, Math.round(wake / 60));
      cronLine = `*/${mins} * * * * ${once} >/dev/null 2>&1 ${marker}`;
      wakeSeconds = mins * 60;
    }
    if (!dryRunSystemctl) {
      let existing = '';
      try {
        existing = execFileSync('crontab', ['-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      } catch {
        existing = '';
      }
      const filtered = existing
        .split(/\r?\n/)
        .filter((l) => l.trim() && !l.includes(marker));
      filtered.push(cronLine);
      execFileSync('crontab', ['-'], { input: `${filtered.join('\n')}\n`, stdio: ['pipe', 'ignore', 'ignore'] });
    }
    writeInstalledDaemonInterval(home, sec);
    return { kind: 'cron', line: cronLine, intervalSeconds: sec, wakeSeconds };
  }

  if (platform === 'win32') {
    const vbsFile = windowsDaemonScriptPath(home);
    mkdirSync(dirname(vbsFile), { recursive: true });
    const runCmd = `"${executable}" "${cliPath}" sync --quiet`;
    let mins;
    let wakeSeconds;
    let vbs;
    if (sec < 60) {
      const bursts = Math.max(1, Math.floor(55 / sec));
      mins = 1;
      wakeSeconds = sec;
      vbs =
        `' Silent background sync launcher for agy-family (zero console window flash)\r\n` +
        `Set sh = CreateObject("WScript.Shell")\r\n` +
        `For i = 1 To ${bursts}\r\n` +
        `  sh.Run "${vbsEscape(runCmd)}", 0, True\r\n` +
        `  If i < ${bursts} Then WScript.Sleep ${sec * 1000}\r\n` +
        `Next\r\n`;
    } else {
      mins = Math.max(1, Math.min(60, Math.round(wake / 60)));
      wakeSeconds = mins * 60;
      vbs =
        `' Silent background sync launcher for agy-family (zero console window flash)\r\n` +
        `Set sh = CreateObject("WScript.Shell")\r\n` +
        `sh.Run "${vbsEscape(runCmd)}", 0, False\r\n`;
    }
    writeFileSync(vbsFile, vbs, 'utf8');
    const taskCmd = `wscript.exe //B //NoLogo "${vbsFile}"`;
    if (!dryRunSystemctl) {
      execFileSync(
        'schtasks',
        ['/Create', '/TN', WINDOWS_TASK_NAME, '/SC', 'MINUTE', '/MO', String(mins), '/TR', taskCmd, '/F'],
        { stdio: 'ignore', windowsHide: true },
      );
    }
    writeInstalledDaemonInterval(home, sec);
    return { kind: 'schtasks', taskName: WINDOWS_TASK_NAME, path: vbsFile, command: taskCmd, intervalSeconds: sec, wakeSeconds };
  }

  return { kind: 'unsupported', platform };
}

export function uninstallBackgroundDaemon({ home = homedir(), platform = process.platform, dryRunSystemctl = false } = {}) {
  if (platform === 'darwin') {
    const plistFile = launchAgentPath(home);
    if (!existsSync(plistFile)) {
      clearInstalledDaemonInterval(home);
      return { kind: 'launchd', removed: false };
    }
    if (!dryRunSystemctl) {
      try {
        execFileSync('launchctl', ['unload', plistFile], { stdio: 'ignore' });
      } catch {
        // Ignore unload error.
      }
    }
    rmSync(plistFile, { force: true });
    clearInstalledDaemonInterval(home);
    return { kind: 'launchd', removed: true, path: plistFile };
  }

  if (platform === 'linux') {
    const marker = '# agy-family-sync';
    if (!dryRunSystemctl) {
      let existing = '';
      try {
        existing = execFileSync('crontab', ['-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      } catch {
        return { kind: 'cron', removed: false };
      }
      const lines = existing.split(/\r?\n/);
      const filtered = lines.filter((l) => !l.includes(marker));
      if (filtered.length !== lines.length) {
        const out = filtered.filter((l) => l.trim()).join('\n');
        execFileSync('crontab', ['-'], { input: out ? `${out}\n` : '', stdio: ['pipe', 'ignore', 'ignore'] });
        clearInstalledDaemonInterval(home);
        return { kind: 'cron', removed: true };
      }
    }
    return { kind: 'cron', removed: false };
  }

  if (platform === 'win32') {
    const vbsFile = windowsDaemonScriptPath(home);
    const hadVbs = existsSync(vbsFile);
    let taskRemoved = false;
    if (!dryRunSystemctl) {
      try {
        execFileSync('schtasks', ['/Delete', '/TN', WINDOWS_TASK_NAME, '/F'], { stdio: 'ignore', windowsHide: true });
        taskRemoved = true;
      } catch {
        taskRemoved = false;
      }
    }
    if (hadVbs) rmSync(vbsFile, { force: true });
    if (hadVbs || taskRemoved) clearInstalledDaemonInterval(home);
    return { kind: 'schtasks', taskName: WINDOWS_TASK_NAME, removed: Boolean(hadVbs || taskRemoved), path: vbsFile };
  }

  return { kind: 'unsupported', removed: false };
}

export function inspectBackgroundDaemon({ home = homedir(), platform = process.platform, dryRunSystemctl = false } = {}) {
  const intervalSeconds = readInstalledDaemonInterval(home);
  if (platform === 'darwin') {
    const plistFile = launchAgentPath(home);
    return { kind: 'launchd', installed: existsSync(plistFile), path: plistFile, intervalSeconds };
  }
  if (platform === 'linux') {
    try {
      const existing = execFileSync('crontab', ['-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      return { kind: 'cron', installed: existing.includes('# agy-family-sync'), intervalSeconds };
    } catch {
      return { kind: 'cron', installed: false, intervalSeconds };
    }
  }
  if (platform === 'win32') {
    const vbsFile = windowsDaemonScriptPath(home);
    if (dryRunSystemctl || process.platform !== 'win32') {
      return { kind: 'schtasks', taskName: WINDOWS_TASK_NAME, installed: existsSync(vbsFile), path: vbsFile, intervalSeconds };
    }
    try {
      execFileSync('schtasks', ['/Query', '/TN', WINDOWS_TASK_NAME], { stdio: 'ignore', windowsHide: true });
      return { kind: 'schtasks', taskName: WINDOWS_TASK_NAME, installed: true, path: vbsFile, intervalSeconds };
    } catch {
      return { kind: 'schtasks', taskName: WINDOWS_TASK_NAME, installed: false, path: vbsFile, intervalSeconds };
    }
  }
  return { kind: 'unsupported', installed: false, intervalSeconds };
}

export function alignInstalledDaemonInterval({
  home = homedir(),
  executable = process.execPath,
  cliPath,
  intervalSeconds,
  platform = process.platform,
  dryRunSystemctl = false,
} = {}) {
  const status = inspectBackgroundDaemon({ home, platform, dryRunSystemctl });
  if (!status.installed || !cliPath) return { installed: false, aligned: false };
  const desired = clampSyncIntervalSeconds(intervalSeconds);
  if (status.intervalSeconds === desired) return { installed: true, aligned: false, intervalSeconds: desired };
  const res = installBackgroundDaemon({
    home,
    executable,
    cliPath,
    intervalSeconds: desired,
    platform,
    dryRunSystemctl,
  });
  return { installed: true, aligned: true, ...res };
}

// --- Zero-Token `/family` Slash Command Parser & Renderer ---

function tokenize(input) {
  const tokens = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (quote) return null;
  if (cur) tokens.push(cur);
  return tokens;
}

export function parseFamilySlashCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  const tokens = tokenize(trimmed);
  if (!tokens || tokens.length === 0) return null;
  const head = tokens[0].toLowerCase();
  if (head !== '/family' && head !== '/agy-family') return null;

  const rest = tokens.slice(1);
  if (rest.length === 0) return { kind: 'status', period: 'today' };

  const sub = rest[0].toLowerCase();
  if (VALID_PERIODS.has(sub) && rest.length === 1) {
    return { kind: 'status', period: sub };
  }
  if ((sub === 'status' || sub === 'board') && rest.length <= 2) {
    const p = (rest[1] || 'today').toLowerCase();
    if (!VALID_PERIODS.has(p)) return null;
    return { kind: 'status', period: p };
  }
  if (sub === 'sync' && rest.length <= 2) {
    const flag = rest[1]?.toLowerCase();
    if (flag && flag !== '--full' && flag !== 'full') return null;
    return { kind: 'sync', fullSync: Boolean(flag) };
  }
  if ((sub === 'ls' || sub === 'list' || sub === 'info' || sub === 'groups') && rest.length === 1) {
    return { kind: 'ls' };
  }
  if (sub === 'open' && rest.length <= 2) {
    const arg = rest[1] || '';
    const low = arg.toLowerCase();
    if (!arg || low === '--link' || low === 'link') {
      return { kind: 'open', linkOnly: Boolean(arg), group: '', joined: false };
    }
    if (low === '--joined' || low === 'joined') {
      return { kind: 'open', linkOnly: false, group: '', joined: true };
    }
    return { kind: 'open', linkOnly: false, group: arg, joined: false };
  }
  if (sub === 'audit' && rest.length === 1) {
    return { kind: 'audit' };
  }
  if (sub === 'join' && rest.length === 2) {
    return { kind: 'join', invite: rest[1] };
  }
  if (sub === 'leave' && rest.length === 1) {
    return { kind: 'leave' };
  }
  if ((sub === 'help' || sub === '-h' || sub === '--help') && rest.length === 1) {
    return { kind: 'help' };
  }

  // Anything else (e.g. "/family why did cost spike today?") falls through to the AI model via SKILL.md.
  return null;
}

function fmtUsd(n) {
  return `$${(Number(n) || 0).toFixed(2)}`;
}

function makeBar(pct, width = 10) {
  const filled = Math.max(0, Math.min(width, Math.round(((Number(pct) || 0) / 100) * width)));
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function buildZeroTokenMarkdownResponse(markdown, plainSummary = '') {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: plainSummary || markdown,
          metadata: {
            user_markdown: markdown,
          },
        },
      },
    ],
    terminationBehavior: 'terminate',
  };
}

function buildGentleReminderResponse(markdown) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: {
            user_markdown: markdown,
          },
        },
      },
    ],
    terminationBehavior: '',
  };
}

function boardLinkFromConfig(cfg) {
  if (!cfg?.url) return '';
  let target = cfg.url;
  if (cfg.viewKey) {
    const sep = target.includes('?') ? '&' : '?';
    target += `${sep}key=${encodeURIComponent(cfg.viewKey)}`;
  }
  if (cfg.memberId) {
    target += `#me=${encodeURIComponent(cfg.memberId)}`;
  }
  return target;
}

function fmtResetCdShort(ms) {
  if (!ms || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return '';
  const mins = Math.ceil(Number(ms) / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  if (h < 24) return remM > 0 ? `${h}h${remM}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `${d}d${remH}h` : `${d}d`;
}

function formatStatusMarkdown(board, cfg) {
  const periodLabel = { today: '今日', '7d': '近 7 天', cycle: '本周期', '30d': '近 30 天' }[board.period] || board.period;
  const s = board.summary || {};
  const mq = board.masterSubscriptionQuota;
  const masterLine = mq && mq.configured
    ? (() => {
        const g = mq.gemini || {};
        const tp = mq.thirdParty || {};
        const fmtP = (pct, ms) => (pct !== null && pct !== undefined ? `\`${pct}%\`${ms ? ` (${fmtResetCdShort(ms)})` : ''}` : '`—`');
        const tier = mq.planTier ? ` (${mq.planTier})` : '';
        return `**主号订阅额度${tier}**：Gemini 5h ${fmtP(g.fiveHourPct, g.fiveHourResetInMs)} · 周 ${fmtP(g.weeklyPct, g.weeklyResetInMs)} | 3P 5h ${fmtP(tp.fiveHourPct, tp.fiveHourResetInMs)} · 周 ${fmtP(tp.weeklyPct, tp.weeklyResetInMs)}`;
      })()
    : '';
  const summaryLine = `**家庭组总览**：在线 \`${s.onlineCount}/${s.memberCount}\`（上限 ${s.maxMembers || 6} 人） · 按百分比份额核算（折算参考 \`${fmtUsd(s.totalUsd)}\`）`;

  const lines = [
    `### ${board.boardTitle || 'Google 家庭组透明看板'} · ${periodLabel} *(0 tokens)*`,
    '',
    ...(masterLine ? [masterLine, ''] : []),
    summaryLine,
    '',
    '| 家庭成员 | 状态 | 分配份额与进度 | 使用占比 | 参考金额 |',
    '| :--- | :--- | :--- | ---: | ---: |',
  ];

  for (const m of board.members || []) {
    const badges = [];
    if (m.role === 'manager') badges.push('主号');
    if (cfg?.memberId && m.id === cfg.memberId) badges.push('我');
    const nameStr = badges.length ? `**${m.name}** (${badges.join('·')})` : m.name;
    const qPct = m.quotaPct ?? (s.memberCount > 0 ? Math.round((100 / s.memberCount) * 10) / 10 : 100);
    const qUsed = m.quotaUsedPct ?? (qPct > 0 ? Math.round(((m.sharePct || 0) / qPct) * 1000) / 10 : 0);
    const qStatus = m.quotaStatus || 'ok';
    const acctBadge =
      m.accountStatus === 'mismatch'
        ? ' · ⏸非家庭号免计'
        : m.accountStatus === 'verified'
          ? ' · ✓家庭组号'
          : '';
    const statusStr =
      (qStatus === 'over' ? '🔴 超份额' : qStatus === 'warn' ? '🟡 偏高' : m.online ? '🟢 在线' : '⚪ 离线') + acctBadge;
    const progress = `\`${makeBar(Math.min(100, qUsed))}\` 份额 ${qPct}%`;
    lines.push(`| ${nameStr} | ${statusStr} | ${progress} | **${m.sharePct ?? 0}%** | ${fmtUsd(m.usedUsd)} |`);
  }

  const link = boardLinkFromConfig(cfg);
  if (link) {
    lines.push('', `🔗 看板地址：${link}`);
  }
  lines.push('', '`命令：/family [today|7d|cycle|30d] · /family ls · /family open · /family sync · /family audit`');
  return lines.join('\n');
}

export async function handlePreInvocation(
  payload,
  {
    home = homedir(),
    fetchFn = globalThis.fetch,
    now = Date.now(),
    syncRunner = null,
  } = {},
) {
  if (!payload || typeof payload !== 'object') return {};
  if (typeof payload.invocationNum === 'number' && payload.invocationNum !== 0) {
    return {};
  }

  const hookEmail = extractEmailFromHookPayload(payload);
  if (hookEmail) {
    const h = hashEmailSha256(hookEmail);
    if (h) writeActiveAccountCache(h, { home, slot: 'cli', source: 'hook', now });
  }

  const cfgPath = join(clientConfigDir(home), 'client.json');
  const lastResPath = join(clientConfigDir(home), 'last-result.json');
  const lastPayloadPath = join(clientConfigDir(home), 'last-payload.json');
  const reminderPath = join(clientConfigDir(home), 'last-reminder.json');

  const cmd = parseFamilySlashCommand(payload.lastUserInput);

  // Normal prompt (not a bare /family slash command): optionally inject a non-blocking gentle quota/cap reminder.
  if (!cmd) {
    const cfg = readJsonSafe(cfgPath);
    const lastRes = readJsonSafe(lastResPath);
    const member = lastRes?.member;
    const isQuotaOver = member?.quotaStatus === 'over';
    const isLegacyCapOver = !member?.quotaStatus && member?.capStatus === 'over';
    if (!cfg?.url || !member || (!isQuotaOver && !isLegacyCapOver)) return {};
    const prevRem = readJsonSafe(reminderPath);
    if (prevRem && now - Number(prevRem.sentAt || 0) < OVER_CAP_REMINDER_COOLDOWN_MS) {
      return {};
    }
    writeJsonAtomic(reminderPath, { sentAt: now }, 0o600);
    const link = boardLinkFromConfig(cfg);
    if (isQuotaOver) {
      const detail =
        member.quotaMode === 'pool'
          ? `个人池份额已用 \`${member.quotaUsedPct}%\`（分配份额 \`${member.quotaPct}%\`）`
          : `今日组内占比 \`${member.sharePct}%\`（分配份额 \`${member.quotaPct}%\`）`;
      return buildGentleReminderResponse(
        `> **agy-family 提醒**：你的家庭组配额已超出约定比例（${detail}），建议错峰或节流以照顾家庭组共享额度。输入 \`/family\` 查看详情${link ? ` · ${link}` : ''}。`,
      );
    }
    const reasonMap = { daily: '今日', weekly: '近 7 天', cycle: '本周期' };
    const scope = reasonMap[member.capReason] || '当前窗口';
    const used =
      member.capReason === 'weekly'
        ? member.weeklyUsedUsd
        : member.capReason === 'cycle'
          ? member.cycleUsedUsd
          : member.dailyUsedUsd;
    const cap =
      member.capReason === 'weekly'
        ? member.weeklyCapUsd
        : member.capReason === 'cycle'
          ? member.cycleCapUsd
          : member.dailyCapUsd;
    const pct =
      member.capReason === 'weekly'
        ? member.weeklyPct
        : member.capReason === 'cycle'
          ? member.cyclePct
          : member.dailyPct;
    return buildGentleReminderResponse(
      `> **agy-family 提醒**：你已达到${scope}约定上限（\`${fmtUsd(used)} / ${fmtUsd(cap)}\`，\`${pct}%\`），建议错峰或节流以照顾家庭组共享额度。输入 \`/family\` 查看详情${link ? ` · ${link}` : ''}。`,
    );
  }

  if (cmd.kind === 'help') {
    return buildZeroTokenMarkdownResponse(
      [
        '### `/family` 指令速查 *(0 tokens)*',
        '',
        '- `/family` 或 `/family 7d` / `/family cycle` / `/family 30d` — 查看家庭组用量排行与主号订阅余量',
        '- `/family ls` — 一览本机管理与加入的所有家庭组（网址、主号、成员与当前账号）',
        '- `/family open [组名或序号]` — 生成一次性免密登录链接打开网页看板（无需密码）',
        '- `/family sync` 或 `/family sync --full` — 立即增量/全量同步本机 IDE + CLI 用量',
        '- `/family audit` — 查看最近一次上报的脱敏 JSON（隐私审计）',
        '- `/family join agyfam://join?d=...` — 粘贴邀请码加入或切换家庭组',
        '- `/family leave` — 退出家庭组并删除本地凭证',
      ].join('\n'),
    );
  }

  if (cmd.kind === 'ls') {
    const reg = readHostsRegistry({ home });
    const cfgLocal = readJsonSafe(cfgPath);
    const localAcct = readLocalActiveEmailHint({ home });
    const mCfg = readMasterConfig({ home });
    const tapSt = inspectStatusLineTap({ home });

    const lines = ['### `agy-family` 家庭组与账号总览 *(0 tokens)*', ''];
    lines.push(
      `**本机当前 Antigravity 账号**：${localAcct ? `\`${localAcct.maskedEmail}\` (${localAcct.source})` : '未检测到本地登录'}`,
    );
    lines.push('');

    lines.push(`#### 🏠 我管理的家庭组（${reg.hosts.length}）`);
    if (reg.hosts.length === 0) {
      lines.push('- 暂无（终端运行 `agy-family deploy --self --daemon` 可一键免费部署家庭组看板）');
    } else {
      reg.hosts.forEach((h, idx) => {
        const activeBadge = h.id === reg.active ? ' `当前默认`' : '';
        lines.push(
          `- **[${idx + 1}] ${h.id}**（${h.boardTitle || 'Antigravity 家庭组'}）${activeBadge} — ${h.url || '(未知)'}`,
        );
      });
    }
    lines.push('');

    lines.push('#### 👥 我加入的家庭组');
    if (!cfgLocal?.url) {
      lines.push('- 暂未加入（执行 `/family join agyfam://join?d=...` 加入家庭组）');
    } else {
      const joinedUrl = String(cfgLocal.url).replace(/\/+$/, '');
      const sameIdx = reg.hosts.findIndex((h) => h.url === joinedUrl);
      const sameNote = sameIdx >= 0 ? ` *(同我管理的家庭组 [${sameIdx + 1}] ${reg.hosts[sameIdx].id})*` : '';
      let acctNote = '';
      if (cfgLocal.expectedEmailHash) {
        if (localAcct?.emailHash) {
          acctNote =
            localAcct.emailHash === cfgLocal.expectedEmailHash
              ? ' · `✓ 账号匹配`'
              : ' · `⚠ 账号不匹配（暂停上报）`';
        } else {
          acctNote = ' · 已绑定 SHA-256 邮箱';
        }
      }
      lines.push(
        `- **${cfgLocal.boardTitle || joinedUrl}**${sameNote} — ${joinedUrl}`,
      );
      lines.push(`  - 成员：**${cfgLocal.memberName || '(已绑定)'}**${acctNote}`);
    }
    lines.push('');

    lines.push(
      `**主号余量采集**：${mCfg ? `\`${mCfg.maskedEmail || '已绑定'}\`（${tapSt.installed ? (tapSt.chained ? '已激活 · 链式共存' : '已激活 · 独立') : '未安装 statusLine'}）` : '未绑定'}`,
    );
    lines.push('', '`终端完整实时详情：agy-family ls · 切换默认家庭组：agy-family host use <组名或序号>`');
    return buildZeroTokenMarkdownResponse(lines.join('\n'));
  }

  if (cmd.kind === 'join') {
    try {
      const parsed = decodeInviteInput(cmd.invite);
      const existing = readJsonSafe(cfgPath) || {};
      const nextCfg = {
        deviceId: getOrCreateSharedDeviceId({ home, fallbackId: existing.deviceId }),
        url: parsed.url,
        token: parsed.token,
        viewKey: parsed.viewKey || '',
        expectedEmailHash: parsed.expectedEmailHash || '',
        memberName: parsed.memberName || '',
        boardTitle: parsed.boardTitle || '',
        joinedAt: now,
      };
      writeJsonAtomic(cfgPath, nextCfg, 0o600);
      rmSync(join(clientConfigDir(home), 'account-ledger.json'), { force: true });
      const syncOut = syncRunner
        ? await syncRunner({ cfg: nextCfg, fullSync: true, home })
        : await runHeadlessSync({ cfg: nextCfg, fullSync: true, home, fetchFn });
      if (syncOut?.member?.id) {
        nextCfg.memberId = syncOut.member.id;
        nextCfg.memberName = syncOut.member.name || nextCfg.memberName;
        if (syncOut.member.expectedEmailHash !== undefined) {
          nextCfg.expectedEmailHash = syncOut.member.expectedEmailHash || '';
        }
        writeJsonAtomic(cfgPath, nextCfg, 0o600);
      }
      return buildZeroTokenMarkdownResponse(
        `✅ 已加入家庭组 **${nextCfg.boardTitle || nextCfg.url}**（成员：**${nextCfg.memberName || '已绑定'}**），并完成首次同步（\`${syncOut?.acceptedBuckets ?? 0}\` 个小时桶）。\n\n输入 \`/family\` 查看家庭组实时看板。`,
      );
    } catch (err) {
      return buildZeroTokenMarkdownResponse(`❌ 加入失败：${err?.message || err}`);
    }
  }

  if (cmd.kind === 'leave') {
    if (existsSync(cfgPath)) rmSync(cfgPath, { force: true });
    if (existsSync(lastResPath)) rmSync(lastResPath, { force: true });
    rmSync(join(clientConfigDir(home), 'account-ledger.json'), { force: true });
    return buildZeroTokenMarkdownResponse('✅ 已退出家庭组并清除本地邀请 Token（~/.config/agy-family/client.json）。');
  }

  if (cmd.kind === 'audit') {
    const last = readJsonSafe(lastPayloadPath);
    if (!last) {
      return buildZeroTokenMarkdownResponse('尚未同步过数据。先执行 `/family sync` 后即可查看最近一次上报的脱敏 JSON。');
    }
    const preview = JSON.stringify(last, null, 2);
    const trimmed = preview.length > 3500 ? `${preview.slice(0, 3500)}\n... (已截断，完整内容请运行 agy-family audit)` : preview;
    return buildZeroTokenMarkdownResponse(
      `### 最近一次上报原始 JSON（隐私审计 · 0 tokens）\n\n\`\`\`json\n${trimmed}\n\`\`\``,
    );
  }

  const cfg = readJsonSafe(cfgPath);
  const hostCfg = resolveHostEntry('', { home });

  if (cmd.kind === 'open') {
    let targetHost = null;
    if (cmd.group) {
      targetHost = resolveHostEntry(cmd.group, { home });
      if (!targetHost) {
        return buildZeroTokenMarkdownResponse(
          `❌ 未找到名为 \`${cmd.group}\` 的家庭组。输入 \`/family ls\` 查看所有已记录的家庭组。`,
        );
      }
    } else if (!cmd.joined) {
      targetHost = hostCfg;
    }

    const openUrl = (cmd.joined ? cfg?.url : targetHost?.url || cfg?.url || '').replace(/\/+$/, '');
    const matchedHost =
      targetHost && targetHost.url === openUrl
        ? targetHost
        : readHostsRegistry({ home }).hosts.find((h) => h.url === openUrl) || null;
    const openAdminKey = cmd.joined ? '' : matchedHost?.adminKey || '';
    const openToken = cfg?.url && cfg.url.replace(/\/+$/, '') === openUrl ? cfg.token || '' : '';

    if (!openUrl || (!openToken && !openAdminKey)) {
      return buildZeroTokenMarkdownResponse(
        '尚未加入家庭组。请粘贴家庭组管理员发来的邀请码执行：\n\n`/family join agyfam://join?d=...`',
      );
    }
    try {
      const ticketRes = await requestWebLoginTicket({
        url: openUrl,
        token: openToken,
        adminKey: openAdminKey,
        readonly: Boolean(cmd.joined),
        ttlSec: 120,
        fetchFn,
      });
      const roleNote = ticketRes.scope === 'admin' ? '管理员免密会话' : '成员免密会话';
      return buildZeroTokenMarkdownResponse(
        `### 一次性免密登录链接（${roleNote} · ${ticketRes.expiresInSec}s 单次有效 · 0 tokens）\n\n${ticketRes.enterUrl}\n\n也可在终端直接运行 \`agy-family open${cmd.group ? ` ${cmd.group}` : ''}\` 自动拉起浏览器。`,
      );
    } catch (err) {
      return buildZeroTokenMarkdownResponse(`❌ 无法签发一次性登录票据：${err?.message || err}`);
    }
  }

  const effectiveUrl = cfg?.url || hostCfg?.url || '';
  const effectiveToken = cfg?.token || '';
  const effectiveAdminKey =
    hostCfg?.url && effectiveUrl && hostCfg.url.replace(/\/+$/, '') === effectiveUrl.replace(/\/+$/, '')
      ? hostCfg.adminKey || ''
      : '';

  if (!cfg?.url || !cfg?.token) {
    if (effectiveUrl && effectiveAdminKey && cmd.kind === 'status') {
      try {
        const board = await fetchBoardSummary({
          url: effectiveUrl,
          period: cmd.period,
          adminKey: effectiveAdminKey,
          fetchFn,
        });
        return buildZeroTokenMarkdownResponse(formatStatusMarkdown(board, { url: effectiveUrl }));
      } catch (err) {
        return buildZeroTokenMarkdownResponse(`❌ 无法拉取家庭组看板（${effectiveUrl}）：${err?.message || err}`);
      }
    }
    return buildZeroTokenMarkdownResponse(
      '尚未加入家庭组。请粘贴家庭组管理员发来的邀请码执行：\n\n`/family join agyfam://join?d=...`',
    );
  }

  if (cmd.kind === 'sync') {
    try {
      const res = syncRunner
        ? await syncRunner({ cfg, fullSync: cmd.fullSync, home })
        : await runHeadlessSync({ cfg, fullSync: cmd.fullSync, home, fetchFn });
      const m = res?.member || {};
      if (res?.pausedByAccountMismatch || m.accountStatus === 'mismatch') {
        return buildZeroTokenMarkdownResponse(
          `⏸ **已切换至非家庭组 Google 账号**：本轮对话增量已自动排除免计，不会计入家庭组看板（切回家庭组绑定账号后自动恢复同步）。`,
        );
      }
      const acctSuffix = m.accountStatus === 'verified' ? ' · `✓ 家庭组号`' : '';
      return buildZeroTokenMarkdownResponse(
        `✅ 同步完成（${cmd.fullSync ? '全量' : '增量'} \`${res?.acceptedBuckets ?? 0}\` 桶）· **${m.name || cfg.memberName || '本人'}**${acctSuffix} 今日占比 \`${m.sharePct ?? 0}%\`（分配份额 \`${m.quotaPct ?? 100}%\` · 参考 \`${fmtUsd(m.dailyUsedUsd)}\`）`,
      );
    } catch (err) {
      return buildZeroTokenMarkdownResponse(`❌ 同步失败：${err?.message || err}`);
    }
  }

  // Default: /family [today|7d|cycle|30d]
  try {
    const board = await fetchBoardSummary({
      url: cfg.url,
      period: cmd.period,
      viewKey: cfg.viewKey || '',
      token: cfg.token || '',
      adminKey: effectiveAdminKey,
      fetchFn,
    });
    return buildZeroTokenMarkdownResponse(formatStatusMarkdown(board, cfg));
  } catch (err) {
    return buildZeroTokenMarkdownResponse(`❌ 无法拉取家庭组看板（${cfg.url}）：${err?.message || err}`);
  }
}

export async function runHeadlessSync({ cfg, fullSync = false, home = homedir(), fetchFn = globalThis.fetch, lookbackDays = 31 } = {}) {
  const dir = clientConfigDir(home);
  const cfgPath = join(dir, 'client.json');
  const scanCachePath = join(dir, 'scan-cache.json');
  const syncedHashesPath = join(dir, 'synced-hashes.json');
  const accountLedgerPath = join(dir, 'account-ledger.json');
  const lastPayloadPath = join(dir, 'last-payload.json');
  const lastResPath = join(dir, 'last-result.json');

  const cache = fullSync ? null : readJsonSafe(scanCachePath);
  const prevHashes = fullSync ? null : readJsonSafe(syncedHashesPath);
  const prevLedger = readJsonSafe(accountLedgerPath);
  const deviceId = getOrCreateSharedDeviceId({ home, fallbackId: cfg.deviceId });

  const { payload, scan, nextSyncedHashes, nextAccountLedger } = await buildSyncPayload({
    deviceId,
    clientKind: 'cli',
    clientVersion: '0.6.12',
    home,
    fileCache: cache,
    syncedHashes: prevHashes,
    expectedEmailHash: cfg.expectedEmailHash || '',
    accountLedger: prevLedger,
    fullSync,
    lookbackDays,
  });
  if (!scan.supported) {
    throw new Error('Local SQLite reader unavailable (requires Node.js >= 22.13).');
  }
  writeJsonAtomic(scanCachePath, scan.nextCache, 0o600);
  if (nextAccountLedger) {
    writeJsonAtomic(accountLedgerPath, nextAccountLedger, 0o600);
  }
  writeJsonAtomic(lastPayloadPath, payload, 0o600);

  const res = await pushSyncPayload({ url: cfg.url, token: cfg.token, payload, fetchFn });
  writeJsonAtomic(syncedHashesPath, nextSyncedHashes, 0o600);
  writeJsonAtomic(lastResPath, res, 0o600);

  if (res?.member) {
    const serverExpected = res.member.expectedEmailHash || '';
    if (
      (res.member.id && cfg.memberId !== res.member.id) ||
      (res.member.expectedEmailHash !== undefined && (cfg.expectedEmailHash || '') !== serverExpected)
    ) {
      const existing = readJsonSafe(cfgPath) || cfg;
      writeJsonAtomic(
        cfgPath,
        {
          ...existing,
          deviceId,
          memberId: res.member.id || existing.memberId,
          memberName: res.member.name || existing.memberName || '',
          expectedEmailHash: serverExpected,
        },
        0o600,
      );
    }
  }
  return res;
}

export function handleStop({ home = homedir(), executable = process.execPath, cliPath, now = Date.now(), spawnFn = spawn } = {}) {
  try {
    const cfg = readJsonSafe(join(clientConfigDir(home), 'client.json'));
    if (!cfg?.url || !cfg?.token || !cliPath) return {};

    const slot = claimAutoSyncSlot({ home, now });
    if (!slot.claimed) return {};

    const child = spawnFn(executable, [cliPath, 'sync', '--quiet'], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, AGY_FAMILY_SYNC_CLAIMED: '1' },
    });
    child?.unref?.();
  } catch {
    // Always fail open so Stop hooks never disrupt the user's conversation.
  }
  return {};
}
