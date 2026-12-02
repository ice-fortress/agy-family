// Multi-platform webhook dispatcher (Feishu, DingTalk, Telegram, Discord, Generic JSON)
// with HTTPS/anti-SSRF validation and SQLite-backed cooldown deduplication via alert_log.

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /^metadata\.google\.internal$/i,
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^\[?::1\]?$/i,
  /^\[?fe80:/i,
  /^\[?f[cd][0-9a-f]{2}:/i,
];

export function validateWebhookUrl(rawUrl) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return { ok: true, url: '' };
  let parsed;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    return { ok: false, error: 'Invalid webhook URL format.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Webhook URL must use https://.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, error: 'Webhook URL cannot target localhost or private/metadata network addresses.' };
  }
  return { ok: true, url: parsed.toString() };
}

export function detectWebhookType(url, explicitType = 'auto') {
  if (explicitType && explicitType !== 'auto') return explicitType;
  const s = String(url || '').toLowerCase();
  if (s.includes('open.feishu.cn') || s.includes('open.larksuite.com')) return 'feishu';
  if (s.includes('oapi.dingtalk.com')) return 'dingtalk';
  if (s.includes('discord.com/api/webhooks') || s.includes('discordapp.com/api/webhooks')) return 'discord';
  if (s.includes('api.telegram.org')) return 'telegram';
  if (s.includes('qyapi.weixin.qq.com')) return 'wecom';
  return 'generic';
}

export function buildWebhookBody({ type, title, message, payload = {} }) {
  const fullText = `${title}\n${message}`;
  if (type === 'feishu') {
    return {
      msg_type: 'text',
      content: { text: fullText },
    };
  }
  if (type === 'dingtalk') {
    return {
      msgtype: 'text',
      text: { content: fullText },
    };
  }
  if (type === 'wecom') {
    return {
      msgtype: 'text',
      text: { content: fullText },
    };
  }
  if (type === 'discord') {
    return {
      content: `**${title}**\n${message}`,
    };
  }
  if (type === 'telegram') {
    return {
      text: fullText,
    };
  }
  return {
    event: payload.kind || 'agy-family.alert',
    title,
    message,
    ...payload,
  };
}

export async function dispatchWebhook({
  url,
  webhookType = 'auto',
  title,
  message,
  payload = {},
  fetchFn = globalThis.fetch,
  timeoutMs = 8_000,
}) {
  const check = validateWebhookUrl(url);
  if (!check.ok) return { sent: false, reason: 'invalid_webhook_url', error: check.error };
  const cleanUrl = check.url;
  if (!cleanUrl) return { sent: false, reason: 'no_webhook_url' };
  const resolvedType = detectWebhookType(cleanUrl, webhookType);
  const body = buildWebhookBody({ type: resolvedType, title, message, payload });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(cleanUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let rawText = '';
    try {
      if (typeof res.text === 'function') rawText = await res.text();
    } catch {
      rawText = '';
    }
    let parsed = null;
    if (rawText && rawText.trim().startsWith('{')) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      const errMsg = parsed?.msg || parsed?.errmsg || parsed?.description || parsed?.error || rawText.slice(0, 160) || `HTTP ${res.status}`;
      return { sent: false, status: res.status, type: resolvedType, error: String(errMsg) };
    }
    if (parsed && typeof parsed === 'object') {
      if (resolvedType === 'feishu') {
        const code = parsed.code ?? parsed.StatusCode;
        if (code !== undefined && Number(code) !== 0) {
          return {
            sent: false,
            status: res.status,
            type: resolvedType,
            error: `Feishu error ${code}: ${parsed.msg || parsed.StatusMessage || 'rejected'}`,
          };
        }
      } else if (resolvedType === 'dingtalk' || resolvedType === 'wecom') {
        if (parsed.errcode !== undefined && Number(parsed.errcode) !== 0) {
          return {
            sent: false,
            status: res.status,
            type: resolvedType,
            error: `${resolvedType} error ${parsed.errcode}: ${parsed.errmsg || 'rejected'}`,
          };
        }
      } else if (resolvedType === 'telegram') {
        if (parsed.ok === false) {
          return {
            sent: false,
            status: res.status,
            type: resolvedType,
            error: `Telegram error ${parsed.error_code || ''}: ${parsed.description || 'rejected'}`.trim(),
          };
        }
      }
    }
    return { sent: true, status: res.status, type: resolvedType };
  } catch (err) {
    return { sent: false, error: err?.message || String(err), type: resolvedType };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendDedupedAlert({
  db,
  alertKey,
  kind,
  title,
  message,
  settings,
  payload = {},
  now = Date.now(),
  fetchFn = globalThis.fetch,
}) {
  const existing = await db.get('SELECT alert_key FROM alert_log WHERE alert_key = ?', [alertKey]);
  if (existing) return { deduped: true, sent: false };

  if (!settings?.webhookUrl) {
    await db.run(
      'INSERT OR IGNORE INTO alert_log (alert_key, kind, summary, sent_at) VALUES (?, ?, ?, ?)',
      [alertKey, kind, `${title} — ${message}`.slice(0, 400), now],
    );
    return { deduped: false, sent: false, logged: true };
  }

  const res = await dispatchWebhook({
    url: settings.webhookUrl,
    webhookType: settings.webhookType || 'auto',
    title,
    message,
    payload: { kind, ...payload },
    fetchFn,
  });

  if (res.sent) {
    await db.run(
      'INSERT OR IGNORE INTO alert_log (alert_key, kind, summary, sent_at) VALUES (?, ?, ?, ?)',
      [alertKey, kind, `${title} — ${message}`.slice(0, 400), now],
    );
    return { deduped: false, logged: true, ...res };
  }

  return { deduped: false, logged: false, ...res };
}
