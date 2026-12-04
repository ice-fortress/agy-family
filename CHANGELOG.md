# Changelog

All notable changes to **agy-family** are documented in this file.

## [0.6.43] - 2026-12-03

### Added & Improved
- **Enhanced anti-tamper detection & suspect attribution (`packages/server-core/src/index.mjs`, `packages/server-core/src/stats.mjs`, `packages/server-core/src/ui.mjs`)**:
  - Upgraded shared-pool unattributed drop detection to reconcile **per model pool** (Gemini vs. Claude) and catch gradual cycle-level drains even when other members report activity, listing offline, `mismatch`, and Ghost Online (`在线但0上报`) suspects and pinpointing high-confidence suspects directly via `ghost.online` events.
  - Added collaborative quota outlier rejection (`quota.outlier`) to ignore physically impossible low-remaining quota snapshots conflicting with fresh master/peer observations and flag the offending member.
  - Added client payload anomaly (`payload.anomaly` for zero-token billed steps / implausibly shrunken tokens-per-step) and same-device client version downgrade (`version.downgrade`) detection.
  - Added a live **实时对账与责任人排查** (`auditDiagnostics`) card inside Admin Console -> 防篡改审计 showing per-pool coverage and per-member sync health sorted by risk score.
- **Per-device sync coverage & offline final-turn recovery (`packages/server-core/src/usage-coverage.mjs`, `packages/cli/src/pending-sync.mjs`, `packages/core/src/quota-display.mjs`, `packages/worker/migrations/0011_usage_coverage.sql`)**: Tracked per-device `usageThroughAt` coverage and provider pool change timestamps so quota drop attribution and alerts wait for pending member devices to sync, while coalescing `Stop` hook turns so offline final turns are recovered and counted exactly once.

## [0.6.42] - 2026-12-03

### Improved
- **Unified `agy-family update` upgrade UX (`packages/server-core/src/ui.mjs`, `packages/cli/src/hook.mjs`, `skills/agy-family/`)**: Simplified the dashboard upgrade modal, outdated client tooltips, and Agent Skill instructions to show the one-command `agy-family update` (and `agy-family update --server` for managers) flow.

## [0.6.41] - 2026-12-03

### Added
- **Dashboard GitHub navigation (`packages/server-core/src/ui.mjs`)**: Added a GitHub repository icon link (`https://github.com/xy-tuoren/agy-family`) to the top navigation bar alongside the language/theme controls and a matching GitHub link in the dashboard footer.

## [0.6.40] - 2026-12-03

### Security Hardening
- **Safe browser URL launching & ticket origin validation (`packages/core/src/sync.mjs`, `packages/cli/bin/agy-family.mjs`)**: Validated login ticket format and reconstructed canonical same-origin `http(s)://` `enterUrl` in `requestWebLoginTicket`, replaced `cmd /c start` on Windows with safe PowerShell `Start-Process` / `rundll32.exe` direct invocation (blocking shell metacharacter injection & non-HTTP schemes), and fixed `agy-family deploy --open` to read `ticket.enterUrl`.
- **Revokable admin sessions, brute-force rate limiting & CSRF tightening (`packages/server-core/src/index.mjs`, `packages/server-core/src/ui.mjs`, `packages/server-node/src/server.mjs`)**: Bound admin `HttpOnly` sessions to `sha256(AGY_FAMILY_ADMIN_KEY)` so rotating the key immediately revokes existing admin cookies; disabled cookie self-renewal on `POST /api/auth/admin-session`; moved dashboard admin login to `HttpOnly` cookies (removing `sessionStorage` key persistence); rate-limited failed auth attempts on `GET /api/auth/me`, `POST /api/sync`, and `GET /auth/enter`; tightened CSRF/logout origin checks; added HSTS headers on HTTPS; rejected protocol-relative `//` URLs and ignored spoofed proxy headers in `server-node` unless `TRUST_PROXY` is explicitly enabled; sanitized error responses and added streaming byte-capped JSON parsing + SQL upper bounds.
- **Webhook SSRF & sync integrity hardening (`packages/server-core/src/webhooks.mjs`, `packages/server-core/src/index.mjs`, `packages/server-core/src/stats.mjs`)**: Added numeric IPv4/IPv6 private, link-local, CGNAT, NAT64, IPv4-mapped (`::ffff:`), trailing-dot, embedded-credential, and non-443 port checks plus `redirect: 'error'` and an 8 KB response read cap; stopped trusting client `estUsd` on zero-token sync buckets, capped unknown model cardinality per sync, forced `source: 'sync'` on member quota syncs, and redacted raw `deviceId` to `#xxxx` on `/api/board/member/:id`.
- **Client privacy, OAuth, Windows hooks & supply-chain hardening (`packages/core/src/`, `packages/cli/src/`, `scripts/`, `docker-compose.yml`)**: Never emit plaintext master email in `accountLabel` or leak `master.json` quota across unrelated boards; send an opaque non-PII mismatch sentinel instead of personal account email hashes on account mismatch; allowlisted `ANTIGRAVITY_CLOUD_CODE_URL_OVERRIDE` to `https://*.googleapis.com` with `redirect: 'error'`; capped SQLite WAL output buffer allocations; pinned absolute Node paths in Windows hook/statusLine commands and `System32` binaries in ConPTY probe; isolated remote board strings from LLM `systemMessage` and stripped ANSI/Markdown injection; refused silent `expectedEmailHash` downgrade on sync; redacted `adminKey` by default in `host show`/`host ls --json`/`deploy` upgrades; pinned `wrangler@4`, hardened Docker default bind (`127.0.0.1`), `cap_drop: ALL`, `no-new-privileges`, `umask 077` `.env` creation, and `--proto '=https' --tlsv1.2` + optional SHA-256 verification in `scripts/install.sh`.

## [0.6.39] - 2026-12-03

### Added & Improved
- **Zero-dependency ↑/↓ interactive deploy & master bind wizard (`packages/cli/src/prompt.mjs`, `packages/cli/bin/agy-family.mjs`)**: First-time interactive `agy-family deploy` (and `agy-family master bind`) discovers deduplicated local Antigravity Desktop / CLI / bound-master emails and provides an `↑/↓` arrow-key menu to pick an existing email, enter another family manager email, or skip joining the local machine — completing Cloudflare Workers + D1 provisioning, manager join, master quota binding, and passwordless browser launch in one flow (while keeping upgrades and non-TTY/CI runs zero-prompt).
- **One-command `agy-family update [--server]` & AI-friendly invite copy (`packages/cli/bin/agy-family.mjs`)**: Added `agy-family update` (upgrades global npm package + refreshes hooks/skill, with `--server` to also upgrade the cloud board) and added a ready-to-paste AI-chat onboarding prompt alongside the terminal command in `agy-family invite`.
- **Streamlined Golden-Path READMEs & Agent Skill (`README.md`, `README.zh-CN.md`, `skills/agy-family/`)**: Focused the top of both READMEs on the single 30-second golden path for managers, members, and Agent Skill installation, folding secondary deployment options into `<details>` blocks.

## [0.6.38] - 2026-12-03

### Added & Improved
- **Standard Agent Skill for AI-guided deployment & operations (`skills/agy-family/SKILL.md`, `skills/agy-family/REFERENCE.md`)**: Added an installable Agent Skill (`npx skills add xy-tuoren/agy-family`, also bundled in the npm package) covering Cloudflare/Docker/VPS deployment, master quota binding, member invites, `/family` commands, secret-handling guardrails, and troubleshooting.
- **Upgraded built-in `/family` skill & docs (`packages/cli/src/hook.mjs`, `README.md`, `README.zh-CN.md`)**: Expanded auto-installed `~/.gemini/skills/family/SKILL.md` with manager deployment/invite/troubleshooting quick reference and documented Agent Skill installation in both READMEs.

## [0.6.37] - 2026-12-03

### Improved
- **Version badge on row 1 & device-switch identity telemetry (`packages/server-core/src/stats.mjs`, `packages/server-core/src/ui.mjs`)**: Moved the client version badge back onto the member's first row and added privacy-safe device fingerprint fields (`lastDeviceTag` `#xxxx`, `lastDeviceFirstSeenAt`, `isNewDevice`, `lastCity`, `recentDevices`) to `/api/board` so row 3 displays `[#xxxx]` + OS + optional `新设备` badge (24h on 2nd+ device) + IP/geo + registered device count (`1 台` / highlighted `N 台`) with full recent-device tooltip.

## [0.6.36] - 2026-12-03

### Improved
- **Clean 3-row member identity column (`packages/server-core/src/ui.mjs`)**: Reorganized the member table's left cell into three structured rows — (1) name, role/self & alert-only badges (removing redundant shared-pool `5h/wk` badges and bulky verified pills), (2) online status + inline green-checked verified email, and (3) dedicated device/client-version/IP sub-row without dangling `·` separators — and rebalanced column widths (`+38px` for the member column) with top-aligned expand chevrons.

## [0.6.35] - 2026-12-03

### Improved
- **Rich interactive 7-day trend chart in member detail drawer (`packages/server-core/src/stats.mjs`, `packages/server-core/src/ui.mjs`)**: Added per-day `tokens` to `daily7d` and upgraded the middle "7-day trend & devices" card with a 3-tile compact KPI summary (7d total & active days, daily avg & active-day avg, peak day), bar-top value labels, a pixel-aligned 7-day average dashed reference line, Today and weekly cycle-start (`本轮`) markers, and a zero-latency hover/click readout strip that preserves clicked selection across silent refreshes while filling the card vertically.

## [0.6.34] - 2026-12-03

### Fixed & Improved
- **Retain context-compacted Antigravity turns in local scanner (`packages/core/src/scanner.mjs`)**: Expanded step scanning from `status = 3` only to `status IN (3, 5, 6, 7)` (including Antigravity's automatic context-compacted `status = 5` steps, plus cancelled/error turns that still carry finalized usage metadata) and bumped `SCAN_CACHE_VERSION = 2` to invalidate legacy caches automatically. Eliminates false usage rollbacks during normal long conversations and stops undercounting already-compacted history.
- **Eliminate false-positive risk alerts (`packages/server-core/src/index.mjs`)**: Server still silently locks high-water `MAX()` values on every bucket drop, but now only escalates to a visible risk event / webhook on material wipes (DB deletion corroborated, single-hour drop `>= $3` & `>= 50%`, or multi-hour drop `>= $5`) with 24-hour per-hour deduplication (max 3/day per device). Replaced raw `100k` cache-inclusive token odometer triggers with real DB-deletion / `>= 50` steps & `>= 2%` thresholds.

## [0.6.33] - 2026-12-03

### Changed
- **Same-denominator quota progress display (`packages/server-core/src/ui.mjs`, `packages/server-core/src/index.mjs`)**: Replaced ambiguous `已用 403.5% / 限额 20%` (mixing personal-quota % with family-pool %) with same-denominator pool percentages (`已用 80.7% / 限额 20%`), surfacing overage clearly as `超出 4.0×` / `超额 +60.7%（达限额 4.0 倍）` across the member table, expanded member detail drawer, tooltips, and quota webhook alerts.

## [0.6.32] - 2026-12-03

### Changed
- **Eliminate legacy jargon from rendered risk cards (`packages/server-core/src/ui.mjs`)**: Directly rewrite existing database audit records containing legacy terms (`高水位` / `桶` / `DB 数`) into single-paragraph plain-language explanations on render so users never see technical jargon even for older records.

## [0.6.31] - 2026-12-03

### Changed
- **Plain-language risk & audit explanations (`packages/server-core/src/index.mjs`, `packages/server-core/src/ui.mjs`)**: Rewrote all risk/integrity alerts (`bucket.rollback`, `odometer.shrink`, `device.limit`, `quota.unattributed`) to clearly state the exact affected hour/model/delta, likely cause (e.g. IDE undo/compaction vs local chat deletion vs unsynced device), and what protection the server applied; added a unified `describeIntegrityEvent` renderer in both member details and the Admin Audit tab so existing legacy rows also display clear human-readable explanations.

## [0.6.30] - 2026-12-02

### Changed & Hardened
- **Hide admin sidebar until unlocked (`packages/server-core/src/ui.mjs`)**: The Family Manager modal now starts in a compact locked card (`is-locked`, `460px` wide) with the left sidebar completely hidden until the admin key / session is verified, and cleanly collapses back on lock/logout.
- **Persistent auth rate-limiting, atomic ticket consumption & client sync hardening (`packages/worker/migrations/0010_auth_failures.sql`, `packages/server-core/`, `packages/cli/src/client-state.mjs`, `packages/core/`)**: Persisted auth failure counters across Worker isolates, enforced atomic single-use CLI login ticket consumption, disallowed redirects on authenticated board API calls, preserved client sync checkpoints/offsets across batches and token rotations, defaulted public email & IP masking on, and hardened Docker Compose admin key requirements.

## [0.6.29] - 2026-12-02

### Changed
- **15s minimum sync interval floor (`packages/core/src/sync-interval-policy.mjs`, `packages/server-core/src/stats.mjs`, `packages/server-core/src/ui.mjs`)**: Raised `MIN_SYNC_INTERVAL_SECONDS` from `5` to `15` to match the Cloud Code quota refresh floor and protect Cloudflare D1 free-tier write quotas; `loadSettings` now also auto-clamps any legacy `< 15s` value stored in the database to `15s`.

## [0.6.28] - 2026-12-02

### Fixed
- **Reliable board auto-refresh without slow-network livelock (`packages/server-core/src/ui.mjs`)**:
  - Replaced overlapping `setInterval` polling with chained `setTimeout` scheduled after each `/api/board` request finishes, plus an in-flight guard (`boardInFlight`) so slow network / proxy responses exceeding `5s` are no longer cancelled by the next tick (`seq !== boardReqSeq`).
  - Added `cache: 'no-store'`, a `15s` `AbortController` timeout, HTTP non-OK status handling, visual dot pulse/error indicator (`#syncDot.fetching` / `.error`), immediate refresh when switching to a shorter interval, and `window.focus` wakeup alongside `visibilitychange`.

## [0.6.27] - 2026-12-02

### Changed
- **Aligned 2-row footer on Master Subscription Quota card (`packages/server-core/src/ui.mjs`)**: Structured `#kpiMasterSub` into two clean left/right aligned rows with a hairline divider — Row 1 pairs the bound account email (left) with sync status (right), and Row 2 pairs `5h重置` (left) with `周重置` (right) using `white-space: nowrap` so reset timestamps never split awkwardly across lines.

## [0.6.26] - 2026-12-02

### Changed
- **Cleaner `Claude` quota labels (`packages/server-core/src/ui.mjs`, `packages/server-core/src/index.mjs`, `packages/cli/`)**: Replaced `Claude / 3P` and `3P` pool display labels with `Claude` across the dashboard KPI card, admin quota gauges, member detail drawer, tooltips, webhook alerts, and CLI output (preserving internal bucket keys and deduplication keys).

## [0.6.25] - 2026-12-02

### Fixed & Hardened
- **Quota Sync & Cloud Code Backoff (`packages/core/src/cloud-quota.mjs`, `packages/cli/bin/agy-family.mjs`, `packages/cli/src/hook.mjs`)**:
  - Added automatic `http-429` (120s) and transient network/`5xx` (30s) backoff for Cloud Code quota refreshes (bypassed & cleared on `--refresh-quota` / `force: true`), and respected the board sync interval on `statusLine` auto-pushes (with `AGY_FAMILY_SYNC_CLAIMED=1` & `--no-probe`) and CLI background probes.
  - Updated `readLocalAntigravityCredential` to fall through to the OS keychain when `~/.gemini/jetski-standalone-oauth-token` belongs to a different account than `expectedEmailHash`, and updated `cacheIsFresh` to trust fresh `agy-family-statusline` snapshots while immediately invalidating buckets whose `resetTs` has passed.
  - Updated `agy-family sync` and `/family sync` output to show weekly subscription limit progress in `subscription` mode and cleaned up legacy `agy-family master set` hints.
- **Server Quota Upsert & Reconciliation (`packages/server-core/src/index.mjs`, `packages/server-core/src/stats.mjs`)**:
  - Guarded `UPSERT_SUBSCRIPTION_QUOTA_SQL` with `COALESCE` per pool (preserving omitted pools while letting reset-to-100% clear old timers) and `WHERE excluded.observed_at >= subscription_quotas.observed_at OR excluded.source = 'manual'`, plus clamped future clock-skewed `observedAt` to `now + 5m`.
  - Updated `reconcileQuotaBucket` so fresh equal-% confirmations from verified members win the `observedAt` tie-breaker over an idle manager row, eliminating false `stale` warnings while preserving monotonic anti-rollback.
- **Anti-Tamper Guardrails & Unattributed Consumption Detection (`packages/server-core/src/index.mjs`, `packages/server-core/src/ui.mjs`)**:
  - Locked `est_usd = MAX(usage_buckets.est_usd, excluded.est_usd)` and added `thinking_tokens` rollback detection; deduplicated repeated `bucket.rollback` / `device.limit` audit rows within 30m and changed `odometer.shrink` to fire only on fresh drops relative to `last_*` (stopping post-wipe audit flooding).
  - Included `member_devices` in the 8-device ceiling check and wired `integrity.device_limit` webhook alerts.
  - Added automatic `quota.unattributed` ghost-consumption detection whenever a shared weekly pool drops by `>= 10%` in the same cycle with zero attributed `usage_buckets` reported, writing a deduped `integrity_events` entry and firing a webhook alert listing offline / mismatched members; added labels in the Admin audit list.
- **Webhook Verification, Retry-on-Failure & Complete Quota Alerts (`packages/server-core/src/webhooks.mjs`, `packages/server-core/src/index.mjs`)**:
  - Validated HTTP 200 JSON responses for Feishu (`code`/`StatusCode`), DingTalk/WeCom (`errcode`), and Telegram (`ok: false`) so silent platform rejections surface real error messages.
  - Changed `sendDedupedAlert` to write `alert_log` only after confirmed webhook delivery (preventing transient failures from permanently suppressing alerts).
  - Added 5h rate-limit alerts (`master.quota.limited`) when Gemini or Claude/3P 5h hits `0%`, and expanded subscription quota threshold alerts to evaluate all active members whenever fresh master quota arrives (so idle members pushed over their share alert immediately).

## [0.6.24] - 2026-12-02

### Changed
- **Clearer master quota reset copy (`packages/server-core/src/ui.mjs`)**: Clarified the bottom reset time labels on the leftmost Master Subscription Quota card (`5h重置 HH:MM · 周重置 M/D HH:MM` / `5h reset HH:MM · Wk reset M/D HH:MM`).

## [0.6.23] - 2026-12-02

### Changed
- **Primary leftmost Master Subscription Quota card (`packages/server-core/src/ui.mjs`)**: Moved the `主号订阅额度` KPI card to the first (leftmost) position in the top KPI grid, rebalanced grid proportions (`1.18fr 1.28fr 0.92fr 0.92fr`) so all four cards keep single-line headers at desktop widths, and surfaced exact 5h + weekly local reset times directly in the card's footer and slot tooltips.

## [0.6.22] - 2026-12-02

### Changed
- **Centered member table metric columns (`packages/server-core/src/ui.mjs`)**: Center-aligned the last three columns of the family members table (`使用占比`, `Tokens / 轮次`, `主要模型与端`) across headers, cell content, wrapped secondary captions, and loading skeletons.

## [0.6.21] - 2026-12-02

### Changed
- **Dashboard & Admin UI alignment, centering, and zero unnecessary ellipsis (`packages/server-core/src/ui.mjs`)**:
  - Removed unnecessary `text-overflow: ellipsis` / single-line clipping across KPI subtitles (`.kpi-sub`), panel captions (`.panel-caption`), model names in both telemetry & expanded member views (`.model-name`), expanded member detail headers/KV tiles/device network lines (`.detail-col-meta`, `.detail-kv-val`, `.dev-net`), custom select triggers/options (`.cselect-label`, `.cselect-opt-text`), calendar summary (`.cal-summary`), admin device rows (`.admin-dev-row`), pricing editor items, primary model table cells, and command code blocks (`.code-block` / `.empty-code`).
  - Unified topbar control heights (`30px` for range trigger, segmented filter, and action buttons; `26px` optically centered sync pill; square `30px` theme icon button and `28px` modal close buttons) and responsive topbar wrapping (`<= 1240px`) without clipping the board title or breaking full-height desktop shell flex layout.
  - Fixed `<button class="kpi-card clickable">` flex stretching (`align-items: stretch; width: 100%`), defined previously missing `--primary-soft` and `--danger-soft` light/dark theme tokens (restoring `.mq-tier-pill`, selected dropdown option highlight, and confirm dialog icon tint), top-aligned `.row-2` / `.row-3` form labels (`align-items: start`), unified `34px` form inputs/color pickers and `32px` Notification action buttons, aligned member admin card dots with the name row, centered `.cal-day` cells and `.gate` unlock card, added `scrollbar-gutter: stable` on `.settings-body`, and prevented dangling middots or mid-word wraps in member table cells and subscription limit rows.

## [0.6.20] - 2026-12-02

### Changed
- **Top-left hero card 5h & weekly reset times (`packages/server-core/src/ui.mjs`)**: The top-left usage/quota KPI header (`#heroPacingReset`) now displays both the 5-hour and weekly quota reset countdowns together with exact local reset times (e.g. `5h 2h15m (14:30) · 周 5d14h (12/8 06:26)` or `5h 满额`), with full local date/time tooltips on hover.

## [0.6.19] - 2026-12-02

### Changed
- **Dedicated Notifications tab (`packages/server-core/src/ui.mjs`)**: Split group Webhook notification settings (platform selector, HTTPS Webhook URL, dedicated Save & Test buttons) and Recent Alerts log into a standalone `通知设置 / Notifications` sidebar tab (`pane-notify`), keeping `配额与规则` and `防篡改审计` cleanly separated.

## [0.6.18] - 2026-12-02

### Added
- **Master subscription quota-driven member limits (`quotaMode: 'subscription'`)**: When live master/reconciled weekly subscription quota is available (and no manual Credits pool is set), per-member quota progress is computed directly from real Gemini & Claude/3P weekly pool consumption within each pool's automatic reset window (`weeklyResetAt - 7d`..`now`). Total allocation stays 100% (manual per-member pins + unassigned members auto-inheriting the remainder).
- **Automatic quota reset with full history preservation**: Once Google resets a weekly pool back to 100%, every member's current-cycle limit progress automatically resets to 0% without manual reset-day configuration, while all historical `usage_buckets` remain preserved for Today / 7d / 30d / custom analytics.

### Changed
- **Simplified Quotas & Rules tab (`packages/server-core/src/ui.mjs`)**: Removed the redundant Billing Reset Day (`setResetDay`) and Monthly Plan Cost / Currency (`setPlanCost` / `setPlanCurrency`) fields while keeping the 3-Tier Dynamic Pricing editor and live pricing sync intact. Updated dashboard cards, member rows, detail views, and `/family` alerts to show real weekly pool limits and reset countdowns.

## [0.6.17] - 2026-12-02

### Changed
- **Fast subscription quota sync (`packages/core/src/cloud-quota.mjs`, `packages/cli/src/hook.mjs`, `packages/cli/bin/agy-family.mjs`)**: `syncPersonalAccountQuota` now follows the board-configured `syncIntervalSeconds` instead of a hardcoded 15-minute cooldown, so 5h / weekly subscription quota refreshes at the same pace as usage sync. `/family sync` and `/family join` force an immediate personal quota refresh and persist the board's sync interval locally; `agy-family master sync` also uses keychain + Cloud Code quota refresh before falling back to the headless CLI probe.
- **Simplified Master Subscription tab (`packages/server-core/src/ui.mjs`)**: Removed the redundant manual quota calibration form and the outdated `agy-family master bind` guide card. Kept the live 4-pool quota overview, Clear action, and a single immediate-sync command card (`agy-family sync --refresh-quota`).

## [0.6.16] - 2026-12-02

### Removed
- **OS background heartbeat daemon**: Dropped the standalone OS scheduler entirely (macOS launchd `LaunchAgent`, Linux `crontab`, Windows Task Scheduler + VBScript launcher) along with the `agy-family daemon [install|uninstall|status]` subcommand and the `--daemon` flag on `join` / `deploy` / `master bind`. Removed `installBackgroundDaemon`, `uninstallBackgroundDaemon`, `inspectBackgroundDaemon`, and `alignInstalledDaemonInterval` from `packages/cli/src/hook.mjs`.

### Changed
- Auto-sync now relies solely on the **`Stop` hook** (a throttled detached delta sync after each IDE/CLI turn) and `agy-family sync --watch`. The board-configured sync interval still throttles both. Usage and subscription quota (including the on-device keychain refresh for Desktop-IDE-only members) upload automatically while a member is active; quota is handled by the monotonic reconcile (expired windows reset to 100%) when a member goes idle, so no idle-time scheduler is needed.
- `--daemon` is now silently ignored if passed, so existing invite commands and scripts keep working. Help text, the web UI onboarding/join snippets, `scripts/install.sh`, and both READMEs updated to drop `--daemon`.

## [0.6.15] - 2026-12-02

### Added
- **Desktop-IDE-only subscription quota via OS keychain (`packages/core/src/cloud-quota.mjs`)**: Members who only ever use the Antigravity Desktop IDE — and never sign into the `agy` CLI — can now refresh and upload their own 5h/weekly subscription quota. The client reads Antigravity's existing Google credential directly from the OS keychain (`security` on macOS, `secret-tool` on Linux, Windows Credential Manager `gemini:antigravity` via PowerShell `CredReadW`), falling back to the `~/.gemini` token file when present. `readLocalAntigravityCredential` now returns `{ platform, env, readKeyring }`-aware results, and a new exported `readAntigravitySystemCredentialSecret` reads the raw secret.
- **Embedded installed-app OAuth client secret for token refresh**: `resolveOauthClient` now falls back to `ANTIGRAVITY_OAUTH_CLIENT_SECRET` (Antigravity's bundled desktop client secret, overridable via `AGY_OAUTH_CLIENT_SECRET`) so an expired access token can be refreshed on-device without the `agy` CLI being active. Tokens and the client secret never leave the machine — only quota percentages are uploaded.

### Changed
- `syncPersonalAccountQuota` reports `no-local-login` (was `no-cli-login`) when no on-device credential is found, reflecting that the keychain is now consulted too.
- README privacy sections (EN + 简体中文) updated to document on-device credential reading and the embedded refresh secret.

## [0.2.1] - 2026-11-29

### Added
- **Server-Side Monotonic High-Water Mark Lock (`packages/server-core/src/index.mjs`)**: `usage_buckets` upserts now enforce `MAX(existing, excluded)` per `(member, device, hour, source, model)` — previously reported usage can never be rolled back downward by deleting or editing local `.db` files; rollback attempts are automatically blocked, logged into `integrity_events`, flagged with a red `⚠` badge on the leaderboard, and sent as deduped Webhook alerts.
- **Zero-PII Local Odometer & DB-Shrink Detection (`packages/core/src/{scanner,sync}.mjs`, `device_odometers`)**: Clients report 3 purely numeric local counts (`dbFiles`, `allTimeSteps`, `allTimeTokens` — zero paths/filenames/prompts); significant drops on the same device trigger an `odometer.shrink` integrity audit event and Webhook alert.
- **"Ghost Online" ($0 Heartbeat) Detection in Shared Credits Reconciliation (`packages/server-core/src/stats.mjs`, `ui.mjs`)**: When shared AI Credits show an unattributed drop, both the dashboard banner and Webhook alert now list **offline members** AND **online members who reported $0 / 0 steps** during the window.
- **Proactive Scheduled Offline Alerts (`packages/worker/src/index.mjs`, `wrangler.jsonc`, `server-node/src/server.mjs`)**: Added Cloudflare Workers `scheduled()` Cron Trigger (`0 */6 * * *`, free tier), Docker/Node 6-hour background check, and on-demand `POST /api/admin/check-offline` + Manager Console button to alert automatically when any active member stays offline past `offlineAlertHours`.
- **Integrity Audit & Offline Check Console Panel (`packages/server-core/src/ui.mjs`)**: View, dismiss (`DELETE /api/admin/integrity/:id`), or clear (`POST /api/admin/integrity/clear`) anti-tamper events and trigger on-demand offline checks right inside the Manager Drawer.
- **Security & Onboarding Polish (`server-core`, `ui.mjs`, `extension.mjs`)**: Added CSP (`frame-ancestors 'none'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, strict same-origin `/api/admin/*` responses (no wildcard CORS), brute-force rate limiting (`429` lock after 5 failed auth attempts), per-member 8-device ceiling & hourly token sanity caps, HTTPS/anti-SSRF webhook validation, CSV formula-injection neutralization, automatic `?key=` URL scrubbing with `X-View-Key` header + Blob CSV downloads, 1-click IDE URI join handler (`vscode://agy-family.agy-family/join?d=...`), first-install IDE welcome prompt, `#me=` self-row highlight, and 3-step empty-board onboarding card.

## [0.2.0] - 2026-11-29

### Fixed
- **Real-Time SQLite WAL Scanning (`packages/core/src/wal.mjs`, `scanner.mjs`)**: Added a zero-dependency pure-JS read-only SQLite WAL frame merger so the WASM `sql.js` IDE extension immediately captures active, uncheckpointed Antigravity Desktop & CLI conversations, and included `-wal` `mtimeMs`/`size` in the local scan cache so active conversations never stall on stale cache hits.
- **Manager Console Copy Invite Button (`packages/server-core/src/ui.mjs`)**: Replaced broken inline `onclick="...JSON.stringify..."` HTML attributes with clean event delegation and added an HTTP clipboard fallback for LAN deployments.
- **Unknown Model Pricing Blind Spot (`packages/core/src/pricing.mjs`)**: Added conservative mid-tier fallback estimation (`FALLBACK_UNKNOWN_RATE`) so newly launched or unmapped model enums (e.g. `Model #1532`) never silently report `$0.00` on the leaderboard, and marked estimated rates with an `est.` pill in the UI.
- **Accurate Cap Scope Alerts (`packages/server-core/src/index.mjs`, `stats.mjs`, `packages/extension/src/extension.mjs`)**: Added missing weekly (`7d`) and cycle-warn Webhook alerts, and separated daily / weekly / cycle toast dedupe keys and localized messages in the IDE extension.
- **HTTP Status Semantics (`packages/server-core/src/index.mjs`)**: Distinguished `400`/`413` client validation errors from unexpected `500` server errors.

### Added
- **Delta Sync + D1/SQLite Batching + Isolate Migration Cache (`packages/core/src/sync.mjs`, `packages/worker/src/index.mjs`, `packages/server-node/src/db-sqlite.mjs`)**: Clients now upload only changed hourly buckets during background heartbeats (with `--full` / IDE `Force Full Re-Sync`), Workers cache schema initialization per isolate instead of running 8 DDL queries on every request, and upserts execute in batched transactions with conditional `DO UPDATE` — cutting Cloudflare D1 writes by **98%+**.
- **Interactive Member Drill-Down & CSV Settlement Export (`GET /api/board/member/:id`, `GET /api/board/export.csv`)**: Click any member row on the leaderboard to inspect daily/weekly/cycle cap bars, 7-day trend, IDE vs CLI split, and model breakdown; export UTF-8 BOM CSV reports for fair-use monthly settlement in 1 click.
- **Complete Manager Console (`packages/server-core/src/ui.mjs`)**: Inline member editing (name, color, per-member caps), member pause/resume toggle, full settings editor (`boardViewKey`, timezone, `creditsPerUsd`, `webhookType`), credits snapshot history with typo delete (`DELETE /api/admin/credits/:id`), recent alert log viewer, and 1-click Console Lock.
- **View Key Auto-Carry & 30-Second Member Onboarding Modal (`packages/core/src/invite.mjs`, `ui.mjs`, `extension.mjs`, `cli`)**: Optional `boardViewKey` is now embedded directly inside newly created/rotated `agyfam://` invite codes so members open protected boards without a second password, plus a built-in "How to Join / 如何上车" modal on the dashboard.
- **Bilingual IDE Extension with Visible Offline State (`packages/extension/src/extension.mjs`)**: Auto-follows IDE language (`zh` / `en`), prefers native `node:sqlite` when available with automatic WAL-aware `sql.js` fallback, and visibly flags sync failures in the status bar (`$(cloud-offline)`) instead of failing silently.
- **Automated `.vsix` GitHub Release Workflow (`.github/workflows/release.yml`)**: Pushing a `v*` tag runs full tests, packages the cross-platform `.vsix`, and attaches it automatically to the GitHub Release.

## [0.1.0] - 2026-11-29

### Added
- Initial release of `agy-family`: zero-privacy read-only SQLite/protobuf usage scanner, Antigravity Desktop IDE `.vsix` extension (`sql.js`), lightweight CLI, Cloudflare Workers + D1 deployment (including 1-click Deploy to Cloudflare button), multi-arch GHCR Docker image + 1-line deploy script, transparent zh/en dark/light dashboard, multi-platform Webhooks, and shared AI Credits reconciliation.
