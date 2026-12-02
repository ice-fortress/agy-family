// Antigravity Desktop IDE / VS Code Extension for agy-family.
// Zero-friction onboarding for non-CLI family members:
// - Paste 1-line agyfam:// invite code (stored encrypted in VS Code SecretStorage, auto-carries optional viewKey)
// - Reads ONLY numeric SQLite step metadata (including live WAL frames!) via native node:sqlite or bundled WASM sql.js
// - Delta-bucket background sync (98%+ less server/D1 writes) + visible offline/error status + bilingual zh/en UI
// - Live bottom-right budget status bar + accurate daily/weekly/cycle 80%/100% soft reminders + 1-click payload audit

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import initSqlJs from 'sql.js';
import * as vscode from 'vscode';
import {
  buildSyncPayload,
  claimAutoSyncSlot,
  createNodeSqliteReader,
  createSqlJsReader,
  decodeInviteInput,
  getOrCreateSharedDeviceId,
  msUntilNextAutoSync,
  pushSyncPayload,
  rememberServerSyncInterval,
  noteAutoSyncCompleted,
  writeActiveAccountCache,
} from '../../core/src/index.mjs';

const SECRET_TOKEN_KEY = 'agyFamily.memberToken';
const STATE_BOARD_URL = 'agyFamily.boardUrl';
const STATE_VIEW_KEY = 'agyFamily.viewKey';
const STATE_MEMBER_ID = 'agyFamily.memberId';
const STATE_MEMBER_NAME = 'agyFamily.memberName';
const STATE_BOARD_TITLE = 'agyFamily.boardTitle';
const STATE_DEVICE_ID = 'agyFamily.deviceId';
const STATE_LAST_PAYLOAD = 'agyFamily.lastPayload';
const STATE_LAST_RESULT = 'agyFamily.lastResult';
const STATE_LAST_ERROR = 'agyFamily.lastError';
const STATE_LAST_SYNCED_AT = 'agyFamily.lastSyncedAt';
const STATE_SYNCED_HASHES = 'agyFamily.syncedHashes';
const STATE_EXPECTED_EMAIL_HASH = 'agyFamily.expectedEmailHash';
const STATE_ACCOUNT_LEDGER = 'agyFamily.accountLedger';
const STATE_ALERTED_KEYS = 'agyFamily.alertedKeys';
const STATE_WELCOMED = 'agyFamily.welcomed';

let readerPromise = null;
let sqlJsModulePromise = null;
let syncTimer = null;
let fileScanCache = {};

function isZh() {
  return String(vscode.env.language || '').toLowerCase().startsWith('zh');
}

function tr(zh, en) {
  return isZh() ? zh : en;
}

async function getSqlJsModule() {
  if (!sqlJsModulePromise) {
    sqlJsModulePromise = (async () => {
      try {
        const wasmPath = join(__dirname, 'sql-wasm.wasm');
        const wasmBinary = readFileSync(wasmPath);
        return await initSqlJs({ wasmBinary });
      } catch {
        return null;
      }
    })();
  }
  return sqlJsModulePromise;
}

async function getSqliteReader() {
  if (!readerPromise) {
    readerPromise = (async () => {
      const nativeReader = await createNodeSqliteReader();
      if (nativeReader) return nativeReader;
      const SQL = await getSqlJsModule();
      return createSqlJsReader(SQL);
    })();
  }
  return readerPromise;
}

function getOrCreateDeviceId(context) {
  const prev = context.globalState.get(STATE_DEVICE_ID) || '';
  const shared = getOrCreateSharedDeviceId({ fallbackId: prev });
  if (shared !== prev) {
    context.globalState.update(STATE_DEVICE_ID, shared);
  }
  return shared;
}

function buildDashboardUrl(context) {
  const url = context.globalState.get(STATE_BOARD_URL);
  if (!url) return '';
  const viewKey = context.globalState.get(STATE_VIEW_KEY);
  const memberId = context.globalState.get(STATE_MEMBER_ID);
  let target = url;
  if (viewKey) {
    const sep = target.includes('?') ? '&' : '?';
    target += `${sep}key=${encodeURIComponent(viewKey)}`;
  }
  if (memberId) {
    target += `#me=${encodeURIComponent(memberId)}`;
  }
  return target;
}

function fmtRelativeTime(ts) {
  if (!ts) return tr('尚未同步', 'never');
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return tr('刚刚', 'just now');
  if (diffMin < 60) return tr(`${diffMin} 分钟前`, `${diffMin}m ago`);
  const h = Math.floor(diffMin / 60);
  return tr(`${h} 小时前`, `${h}h ago`);
}

function renderStatusBar(item, context) {
  const url = context.globalState.get(STATE_BOARD_URL);
  const lastRes = context.globalState.get(STATE_LAST_RESULT);
  const lastErr = context.globalState.get(STATE_LAST_ERROR);
  const lastSyncedAt = context.globalState.get(STATE_LAST_SYNCED_AT);

  if (!url) {
    item.text = tr('$(organization) 加入 agy-family', '$(organization) Join agy-family');
    item.tooltip = tr(
      '点击粘贴家庭组管理员发来的邀请码（agyfam://join?...）',
      'Click to paste your family invite code (agyfam://join?...)',
    );
    item.backgroundColor = undefined;
    item.show();
    return;
  }

  if (lastErr) {
    const name = context.globalState.get(STATE_MEMBER_NAME) || 'Family';
    item.text = tr(`$(cloud-offline) ${name} · 同步异常`, `$(cloud-offline) ${name} · offline`);
    item.tooltip = new vscode.MarkdownString(
      `**${context.globalState.get(STATE_BOARD_TITLE) || 'agy-family'}**\n\n` +
        `- ${tr('状态', 'Status')}: **${tr('最近一次同步失败', 'Last sync failed')}**\n` +
        `- ${tr('原因', 'Error')}: \`${String(lastErr).slice(0, 160)}\`\n` +
        `- ${tr('上次成功', 'Last success')}: ${fmtRelativeTime(lastSyncedAt)}\n\n` +
        `_${tr('点击重试同步，或在邀请码被重置后粘贴新邀请码。', 'Click to retry sync or paste a rotated invite code.')}_`,
    );
    item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    item.show();
    return;
  }

  if (!lastRes || !lastRes.member) {
    const name = context.globalState.get(STATE_MEMBER_NAME) || 'Family';
    item.text = tr(`$(sync) ${name} · 同步中`, `$(sync) ${name} · syncing`);
    item.tooltip = tr(`已连接至 ${url}，点击打开菜单或透明看板。`, `Connected to ${url}. Click for menu or to open the board.`);
    item.backgroundColor = undefined;
    item.show();
    return;
  }

  const m = lastRes.member;
  const pool = lastRes.pool || {};
  const used = Number(m.dailyUsedUsd || 0).toFixed(2);
  const poolUsd = Number(pool.todayUsd || 0).toFixed(2);
  const qStatus = m.quotaStatus || m.capStatus || 'ok';
  const icon = qStatus === 'over' ? '$(warning)' : qStatus === 'warn' ? '$(bell)' : '$(pulse)';

  if (lastRes.pausedByAccountMismatch || m.accountStatus === 'mismatch') {
    item.text = tr(`$(debug-pause) 非家庭组号 · 免计`, `$(debug-pause) Other acct · paused`);
    item.tooltip = new vscode.MarkdownString(
      `**${context.globalState.get(STATE_BOARD_TITLE) || 'agy-family'}**\n\n` +
        `- ${tr('家庭成员', 'Member')}: **${m.name}**\n` +
        `- ${tr('账号状态', 'Account')}: **${tr('已切换至非家庭组 Google 账号（自动免计）', 'Non-family Google account (usage excluded)')}**\n` +
        `- ${tr('说明', 'Note')}: ${tr('当前账号产生的对话不会计入家庭组看板，切回绑定邮箱后自动恢复统计。', 'Usage on this account is skipped; switch back to your family email to resume.')}\n` +
        `- ${tr('上次核验', 'Last check')}: ${fmtRelativeTime(lastSyncedAt)}`,
    );
    item.backgroundColor = undefined;
    item.show();
    return;
  }

  const acctLine =
    m.accountStatus === 'verified'
      ? `- ${tr('家庭组账号', 'Family Account')}: **${tr('✓ 已核验绑定邮箱', '✓ Verified SHA-256')}**\n`
      : '';

  if (m.quotaPct !== undefined && m.quotaPct !== null) {
    const isPool = m.quotaMode === 'pool';
    item.text = isPool
      ? `${icon} ${tr('份额进度', 'Quota')} ${m.quotaUsedPct ?? 0}% · ${tr('总池', 'Pool')} ${pool.poolUsedPct ?? 0}%`
      : `${icon} ${tr('占比', 'Share')} ${m.sharePct ?? 0}% / ${m.quotaPct}%`;
    item.tooltip = new vscode.MarkdownString(
      `**${context.globalState.get(STATE_BOARD_TITLE) || 'agy-family'}**\n\n` +
        `- ${tr('家庭成员', 'Member')}: **${m.name}**\n` +
        acctLine +
        `- ${tr('今日使用占比', 'Today Share')}: **${m.sharePct ?? 0}%** (${tr('分配份额', 'Quota')} **${m.quotaPct}%**)\n` +
        (isPool
          ? `- ${tr('个人池份额已用', 'Personal Pool Used')}: **${m.quotaUsedPct ?? 0}%** (${tr('占总池', 'of total pool')} ${m.poolUsedPct ?? 0}%)\n`
          : '') +
        `- ${tr('折算参考金额', 'Reference USD')}: ${tr('今日', 'Today')} $${used} · ${tr('近 7 天', '7d')} $${Number(m.weeklyUsedUsd || 0).toFixed(2)} · ${tr('本周期', 'Cycle')} $${Number(m.cycleUsedUsd || 0).toFixed(2)}\n` +
        `- ${tr('在线成员', 'Online')}: **${pool.onlineCount ?? 0}/${pool.memberCount ?? 0}** (${tr('家庭组参考', 'Family ref')} $${poolUsd})\n` +
        `- ${tr('上次同步', 'Last Sync')}: ${fmtRelativeTime(lastSyncedAt)}\n\n` +
        `_${tr('点击打开透明看板、手动同步，或查看最近上报原始 JSON 审计隐私。', 'Click to open dashboard, sync now, or inspect the exact zero-privacy JSON payload.')}_`,
    );
  } else {
    const cap = Number(m.dailyCapUsd || 0);
    const capStr = cap > 0 ? `/$${cap.toFixed(0)}` : '';
    item.text = `${icon} $${used}${capStr} · ${tr('家庭组', 'Family')} $${poolUsd}`;
    item.tooltip = new vscode.MarkdownString(
      `**${context.globalState.get(STATE_BOARD_TITLE) || 'agy-family'}**\n\n` +
        `- ${tr('家庭成员', 'Member')}: **${m.name}**\n` +
        `- ${tr('今日', 'Today')}: **$${used}** / $${cap.toFixed(2)} (${m.dailyPct ?? 0}%)\n` +
        `- ${tr('上次同步', 'Last Sync')}: ${fmtRelativeTime(lastSyncedAt)}\n`,
    );
  }

  if (qStatus === 'over') {
    item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
  } else if (qStatus === 'warn') {
    item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  } else {
    item.backgroundColor = undefined;
  }
  item.show();
}

async function maybeNotifyCap(context, res) {
  const cfg = vscode.workspace.getConfiguration('agyFamily');
  if (!cfg.get('capNotifications', true)) return;
  const m = res?.member;
  if (!m) return;

  const scopes = [
    {
      scope: 'daily',
      status: m.dailyStatus,
      key: `daily:${m.dateKey}:${m.dailyStatus}`,
      label: tr('今日约定上限', 'agreed daily cap'),
      used: Number(m.dailyUsedUsd || 0),
      cap: Number(m.dailyCapUsd || 0),
      pct: m.dailyPct ?? 0,
    },
    {
      scope: 'weekly',
      status: m.weeklyStatus,
      key: `weekly:${m.weekKey || m.dateKey}:${m.weeklyStatus}`,
      label: tr('近 7 天约定上限', 'agreed weekly cap'),
      used: Number(m.weeklyUsedUsd || 0),
      cap: Number(m.weeklyCapUsd || 0),
      pct: m.weeklyPct ?? 0,
    },
    {
      scope: 'cycle',
      status: m.cycleStatus,
      key: `cycle:${m.cycleKey}:${m.cycleStatus}`,
      label: tr('本周期约定上限', 'agreed cycle cap'),
      used: Number(m.cycleUsedUsd || 0),
      cap: Number(m.cycleCapUsd || 0),
      pct: m.cyclePct ?? 0,
    },
  ];

  let alerted = context.globalState.get(STATE_ALERTED_KEYS, []);
  if (!Array.isArray(alerted)) alerted = [];
  const openAction = tr('打开透明看板', 'Open Family Board');
  const dashUrl = buildDashboardUrl(context) || res.boardUrl;

  for (const s of scopes) {
    if (s.status !== 'warn' && s.status !== 'over') continue;
    if (alerted.includes(s.key)) continue;

    alerted = [...alerted.slice(-24), s.key];
    await context.globalState.update(STATE_ALERTED_KEYS, alerted);

    if (s.status === 'over') {
      const choice = await vscode.window.showWarningMessage(
        tr(
          `agy-family：你已达到${s.label}（$${s.used.toFixed(2)} / $${s.cap.toFixed(2)}，${s.pct}%），建议稍作节流为其他家庭成员留出共享额度。`,
          `agy-family: You have reached your ${s.label} ($${s.used.toFixed(2)} / $${s.cap.toFixed(2)}, ${s.pct}%). Please leave room for family members.`,
        ),
        openAction,
      );
      if (choice === openAction && dashUrl) {
        vscode.env.openExternal(vscode.Uri.parse(dashUrl));
      }
      break;
    }

    const choice = await vscode.window.showInformationMessage(
      tr(
        `agy-family：你已使用${s.label}的 ${s.pct}%（$${s.used.toFixed(2)} / $${s.cap.toFixed(2)}）。`,
        `agy-family: You have used ${s.pct}% ($${s.used.toFixed(2)} / $${s.cap.toFixed(2)}) of your ${s.label}.`,
      ),
      openAction,
    );
    if (choice === openAction && dashUrl) {
      vscode.env.openExternal(vscode.Uri.parse(dashUrl));
    }
    break;
  }
}

async function runSync(context, statusBarItem, { interactive = false, fullSync = false } = {}) {
  const url = context.globalState.get(STATE_BOARD_URL);
  const token = await context.secrets.get(SECRET_TOKEN_KEY);
  if (!url || !token) {
    renderStatusBar(statusBarItem, context);
    return null;
  }
  if (!interactive) {
    const slot = claimAutoSyncSlot({ home: homedir() });
    if (!slot.claimed) return null;
  }

  try {
    const reader = await getSqliteReader();
    const cfg = vscode.workspace.getConfiguration('agyFamily');
    const lookbackDays = Math.max(1, Math.min(90, Number(cfg.get('lookbackDays', 31)) || 31));
    const prevHashes = fullSync ? null : context.globalState.get(STATE_SYNCED_HASHES, null);
    const expectedEmailHash = context.globalState.get(STATE_EXPECTED_EMAIL_HASH, '') || '';
    const accountLedger = context.globalState.get(STATE_ACCOUNT_LEDGER, null);
    const ideStateDbPath = context.globalStorageUri?.fsPath
      ? resolve(context.globalStorageUri.fsPath, '..', 'state.vscdb')
      : '';
    const sqlJsModule = reader.name === 'sql.js' ? await getSqlJsModule() : null;
    const extVersion = context.extension?.packageJSON?.version || '0.6.12';

    const { payload, scan, nextSyncedHashes, nextAccountLedger, detectedAccount, stats } = await buildSyncPayload({
      deviceId: getOrCreateDeviceId(context),
      clientKind: 'extension',
      clientVersion: extVersion,
      reader,
      fileCache: fileScanCache,
      syncedHashes: prevHashes,
      expectedEmailHash,
      ideStateDbPath,
      sqlJsModule,
      accountLedger,
      fullSync,
      lookbackDays,
    });
    fileScanCache = scan.nextCache;
    if (detectedAccount?.bySource?.desktop && detectedAccount.source === 'ide-state') {
      writeActiveAccountCache(detectedAccount.bySource.desktop, { slot: 'desktop', source: 'ide-state' });
    }
    if (nextAccountLedger) {
      await context.globalState.update(STATE_ACCOUNT_LEDGER, nextAccountLedger);
    }
    await context.globalState.update(STATE_LAST_PAYLOAD, payload);

    const res = await pushSyncPayload({ url, token, payload });
    await context.globalState.update(STATE_SYNCED_HASHES, nextSyncedHashes);
    await context.globalState.update(STATE_LAST_RESULT, res);
    await context.globalState.update(STATE_LAST_ERROR, undefined);
    await context.globalState.update(STATE_LAST_SYNCED_AT, Date.now());
    if (res?.member?.id) {
      await context.globalState.update(STATE_MEMBER_ID, res.member.id);
    }
    if (res?.member?.name) {
      await context.globalState.update(STATE_MEMBER_NAME, res.member.name);
    }
    if (res?.member?.expectedEmailHash !== undefined) {
      await context.globalState.update(STATE_EXPECTED_EMAIL_HASH, res.member.expectedEmailHash || undefined);
    }
    renderStatusBar(statusBarItem, context);
    rememberServerSyncInterval({ home: homedir(), intervalSeconds: res?.syncIntervalSeconds });
    noteAutoSyncCompleted({ home: homedir() });
    if (interactive) scheduleTimer(context, statusBarItem);
    await maybeNotifyCap(context, res);

    if (interactive) {
      if (res.pausedByAccountMismatch || res.member?.accountStatus === 'mismatch') {
        vscode.window.showInformationMessage(
          tr(
            'agy-family：当前登录非家庭组绑定账号，期间对话已自动免计（切回家庭组邮箱后自动恢复统计）。',
            'agy-family: Active Google account differs from your bound family email; usage excluded.',
          ),
        );
        return res;
      }
      const modeTag = payload.syncMode === 'delta' ? tr('增量', 'delta') : tr('全量', 'full');
      vscode.window.showInformationMessage(
        tr(
          `agy-family 同步成功（${modeTag} ${res.acceptedBuckets}/${stats.totalBuckets} 桶）· 今日占比 ${res.member?.sharePct ?? 0}%（参考 $${Number(res.member?.dailyUsedUsd || 0).toFixed(2)}）`,
          `agy-family synced (${modeTag} ${res.acceptedBuckets}/${stats.totalBuckets} buckets) · Today share ${res.member?.sharePct ?? 0}% (ref $${Number(res.member?.dailyUsedUsd || 0).toFixed(2)})`,
        ),
      );
    }
    return res;
  } catch (err) {
    const errMsg = err?.message || String(err);
    await context.globalState.update(STATE_LAST_ERROR, errMsg);
    renderStatusBar(statusBarItem, context);
    if (interactive) {
      vscode.window.showErrorMessage(
        tr(`agy-family 同步失败：${errMsg}`, `agy-family sync failed: ${errMsg}`),
      );
    }
    return null;
  }
}

function clearSyncTimer() {
  if (!syncTimer) return;
  clearTimeout(syncTimer);
  clearInterval(syncTimer);
  syncTimer = null;
}

function scheduleTimer(context, statusBarItem) {
  clearSyncTimer();
  const waitMs = msUntilNextAutoSync({ home: homedir() });
  syncTimer = setTimeout(() => {
    runSync(context, statusBarItem, { interactive: false, fullSync: false }).finally(() => {
      scheduleTimer(context, statusBarItem);
    });
  }, waitMs);
}

async function applyInviteAndJoin(context, statusBarItem, raw) {
  const parsed = decodeInviteInput(raw);
  await context.globalState.update(STATE_BOARD_URL, parsed.url);
  await context.globalState.update(STATE_VIEW_KEY, parsed.viewKey || undefined);
  await context.globalState.update(STATE_EXPECTED_EMAIL_HASH, parsed.expectedEmailHash || undefined);
  await context.globalState.update(STATE_ACCOUNT_LEDGER, undefined);
  await context.globalState.update(STATE_MEMBER_ID, undefined);
  await context.globalState.update(STATE_MEMBER_NAME, parsed.memberName || '');
  await context.globalState.update(STATE_BOARD_TITLE, parsed.boardTitle || 'agy-family');
  await context.globalState.update(STATE_SYNCED_HASHES, undefined);
  await context.globalState.update(STATE_LAST_ERROR, undefined);
  await context.secrets.store(SECRET_TOKEN_KEY, parsed.token);
  renderStatusBar(statusBarItem, context);
  await runSync(context, statusBarItem, { interactive: true, fullSync: true });
}

export function activate(context) {
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
  statusBarItem.command = 'agy-family.menu';
  context.subscriptions.push(statusBarItem);

  const cmdJoin = vscode.commands.registerCommand('agy-family.join', async () => {
    const raw = await vscode.window.showInputBox({
      title: tr('加入 Antigravity 家庭组看板 (agy-family)', 'Join Antigravity Family Group Board (agy-family)'),
      prompt: tr('请粘贴家庭组管理员发来的专属邀请码（agyfam://join?...）', 'Paste the agyfam://join?... invite code sent by your family manager'),
      placeHolder: 'agyfam://join?d=...',
      ignoreFocusOut: true,
    });
    if (!raw) return;
    try {
      await applyInviteAndJoin(context, statusBarItem, raw);
    } catch (err) {
      vscode.window.showErrorMessage(
        tr(`邀请码无效：${err?.message || err}`, `Invalid invite code: ${err?.message || err}`),
      );
    }
  });

  // Support 1-click browser URI launch: vscode://agy-family.agy-family/join?d=<base64url>
  const uriHandler = vscode.window.registerUriHandler({
    async handleUri(uri) {
      if (uri.path !== '/join' && uri.path !== 'join') return;
      const params = new URLSearchParams(uri.query || '');
      const d = params.get('d');
      if (!d) return;
      const inviteUri = `agyfam://join?d=${d}`;
      try {
        const parsed = decodeInviteInput(inviteUri);
        const confirmBtn = tr('确认加入并同步', 'Join & Sync');
        const label = parsed.boardTitle || parsed.url;
        const who = parsed.memberName ? tr(`（成员：${parsed.memberName}）`, ` (member: ${parsed.memberName})`) : '';
        const choice = await vscode.window.showInformationMessage(
          tr(
            `agy-family：是否加入家庭看板「${label}」${who}？仅上报本机数值统计，绝不上传代码或聊天记录。`,
            `agy-family: Join family board "${label}"${who}? Only numeric usage stats are synced — never prompts or code.`,
          ),
          { modal: true },
          confirmBtn,
        );
        if (choice !== confirmBtn) return;
        await applyInviteAndJoin(context, statusBarItem, inviteUri);
      } catch (err) {
        vscode.window.showErrorMessage(
          tr(`一键加入链接无效：${err?.message || err}`, `Invalid join link: ${err?.message || err}`),
        );
      }
    },
  });

  const cmdSync = vscode.commands.registerCommand('agy-family.syncNow', async () => {
    await runSync(context, statusBarItem, { interactive: true, fullSync: false });
  });

  const cmdFullSync = vscode.commands.registerCommand('agy-family.fullSync', async () => {
    fileScanCache = {};
    await runSync(context, statusBarItem, { interactive: true, fullSync: true });
  });

  const cmdOpen = vscode.commands.registerCommand('agy-family.openDashboard', async () => {
    const dashUrl = buildDashboardUrl(context);
    if (!dashUrl) {
      vscode.commands.executeCommand('agy-family.join');
      return;
    }
    vscode.env.openExternal(vscode.Uri.parse(dashUrl));
  });

  const cmdInspect = vscode.commands.registerCommand('agy-family.inspectPayload', async () => {
    const last = context.globalState.get(STATE_LAST_PAYLOAD);
    const content = last
      ? JSON.stringify(last, null, 2)
      : tr(
          '// 尚未同步过数据。请先执行 "agy-family: 立即同步"。\n// 隐私承诺：仅上报小时桶数值统计（模型、Token 计数、估算等值 USD），绝不包含 Prompt、代码或凭据。',
          '// No payload synced yet. Run "agy-family: Sync Usage Now" first.\n// Privacy guarantee: only numeric hourly buckets (model, token counts, est. USD) are ever sent.',
        );
    const doc = await vscode.workspace.openTextDocument({ language: 'json', content });
    await vscode.window.showTextDocument(doc, { preview: true });
  });

  const cmdLeave = vscode.commands.registerCommand('agy-family.leave', async () => {
    const confirmBtn = tr('确认退出', 'Disconnect');
    const confirm = await vscode.window.showWarningMessage(
      tr('确认退出当前家庭看板并清除本地加密保存的邀请 Token？', 'Disconnect from the current family board and clear your local invite token?'),
      { modal: true },
      confirmBtn,
    );
    if (confirm !== confirmBtn) return;
    await context.secrets.delete(SECRET_TOKEN_KEY);
    await context.globalState.update(STATE_BOARD_URL, undefined);
    await context.globalState.update(STATE_VIEW_KEY, undefined);
    await context.globalState.update(STATE_MEMBER_ID, undefined);
    await context.globalState.update(STATE_MEMBER_NAME, undefined);
    await context.globalState.update(STATE_LAST_RESULT, undefined);
    await context.globalState.update(STATE_LAST_ERROR, undefined);
    await context.globalState.update(STATE_SYNCED_HASHES, undefined);
    await context.globalState.update(STATE_EXPECTED_EMAIL_HASH, undefined);
    await context.globalState.update(STATE_ACCOUNT_LEDGER, undefined);
    renderStatusBar(statusBarItem, context);
    vscode.window.showInformationMessage(tr('已退出 agy-family 并清除本地凭证。', 'Disconnected from agy-family.'));
  });

  const cmdMenu = vscode.commands.registerCommand('agy-family.menu', async () => {
    const url = context.globalState.get(STATE_BOARD_URL);
    if (!url) {
      vscode.commands.executeCommand('agy-family.join');
      return;
    }
    const picked = await vscode.window.showQuickPick(
      [
        {
          label: tr('$(globe) 打开家庭透明用量看板', '$(globe) Open Public Family Dashboard'),
          detail: url,
          cmd: 'agy-family.openDashboard',
        },
        {
          label: tr('$(sync) 立即增量同步', '$(sync) Sync Usage Now (Delta)'),
          detail: tr('扫描本机 Desktop IDE + CLI 数值统计并仅上传变更小时桶', 'Scan local Desktop + CLI numeric SQLite stats (including live WAL)'),
          cmd: 'agy-family.syncNow',
        },
        {
          label: tr('$(refresh) 强制全量重新同步 (31 天)', '$(refresh) Force Full Re-Sync (31d)'),
          detail: tr('清空扫描缓存并重传近 31 天小时桶用于校对', 'Clear local scan cache and re-upload all lookback buckets'),
          cmd: 'agy-family.fullSync',
        },
        {
          label: tr('$(shield) 查看最近一次上报的原始 JSON（隐私审计）', '$(shield) Inspect Last Sync Payload (Privacy Audit)'),
          detail: tr('逐字节核验绝无 Prompt、代码、路径或 Google 凭据离开本机', 'Verify zero prompts, code, or credentials leave your machine'),
          cmd: 'agy-family.inspectPayload',
        },
        {
          label: tr('$(key) 切换 / 粘贴新邀请码', '$(key) Switch / Paste New Invite Code'),
          detail: tr('更换看板或使用家庭组管理员重置后的新邀请码', 'Replace current board or rotated token'),
          cmd: 'agy-family.join',
        },
        {
          label: tr('$(sign-out) 退出家庭组看板', '$(sign-out) Leave Family Group Board'),
          detail: tr('从系统钥匙串（SecretStorage）删除本地 Token', 'Remove token from SecretStorage'),
          cmd: 'agy-family.leave',
        },
      ],
      { title: tr('agy-family — 零隐私透明家庭组用量看板', 'agy-family — Transparent Family Group Usage Board') },
    );
    if (picked) vscode.commands.executeCommand(picked.cmd);
  });

  context.subscriptions.push(cmdJoin, cmdSync, cmdFullSync, cmdOpen, cmdInspect, cmdLeave, cmdMenu, uriHandler);

  renderStatusBar(statusBarItem, context);
  scheduleTimer(context, statusBarItem);

  // One-time friendly welcome prompt right after first install when not yet joined
  if (!context.globalState.get(STATE_BOARD_URL) && !context.globalState.get(STATE_WELCOMED)) {
    context.globalState.update(STATE_WELCOMED, true);
    setTimeout(async () => {
      if (context.globalState.get(STATE_BOARD_URL)) return;
      const joinNow = tr('粘贴邀请码加入', 'Paste Invite Code');
      const choice = await vscode.window.showInformationMessage(
        tr(
          'agy-family 已就绪！粘贴家庭组管理员发来的邀请码即可 30 秒接入零隐私家庭组用量看板。',
          'agy-family is installed! Paste the invite code from your family manager to join in 30 seconds.',
        ),
        joinNow,
      );
      if (choice === joinNow) {
        vscode.commands.executeCommand('agy-family.join');
      }
    }, 2_500);
  }

}

export function deactivate() {
  clearSyncTimer();
}
