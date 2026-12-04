# agy-family

**Zero-privacy-leak transparent usage dashboard & fair-use budget guardrail for Google One / Antigravity family groups.**

**English** · [简体中文](./README.zh-CN.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/xy-tuoren/agy-family)

![agy-family Transparent Family Usage Board Preview](https://raw.githubusercontent.com/xy-tuoren/agy-family/main/assets/dashboard-preview.png)

---

## Why `agy-family`?

Google One (AI Pro / AI Ultra) family groups (1 family manager + up to 5 family members, 6 total) do not provide a native per-member Antigravity usage dashboard or individual quota cap controls. When family members share a plan across **Antigravity Desktop IDE** and **`agy` CLI**:
- Nobody knows who is consuming shared AI Credits or heavy models, leading to unnecessary friction;
- A runaway agent loop can silently exhaust shared capacity before anyone notices;
- Most members use the **Desktop IDE** and will never hand over Google credentials, OAuth tokens, code, or chat transcripts.

`agy-family` solves this with an open-source, self-hosted, zero-privacy-leak architecture:
1. **Single Zero-Dependency CLI (`agy-family`) Covering Both Desktop IDE & CLI**: Members paste a single `npm i -g agy-family && agy-family join "agyfam://join?..."` command on Windows, macOS, or Linux — syncing both **Antigravity Desktop IDE** and **`agy` CLI** usage automatically after each turn (via the `Stop` hook) and registering the zero-token `/family` slash command everywhere.
2. **Auditable Privacy Guarantee + Live SQLite WAL Scanning**: Clients scan local `conversations/*.db` **plus active `.db-wal` transaction frames** strictly read-only, extracting **only numeric step metadata** (hour bucket, source, model, token counts, reference USD estimate). **Prompts, replies, file paths, session IDs, and Google credentials are never sent to the family board.** To sync your own 5h/weekly subscription quota, the client reads Antigravity's existing Google credential on-device (OS keychain / Windows Credential Manager, or the `~/.gemini` fallback token file) and refreshes the access token with Antigravity's bundled installed-app OAuth client secret before calling the official Cloud Code quota endpoints — **the board receives quota percentages, reset times, plan and account metadata. Google credentials are used only with Google.** Members can inspect the exact raw JSON payload anytime via `agy-family audit` or `/family audit`.
3. **Percentage-First Fair-Use Board + `/family` Zero-Token Command + CSV Settlement**: Evaluates members primarily by **usage percentage (`%`) vs. allocated family quota share (`%`)** (auto-equal split by default, or custom per-member `%`, plus optional monthly AI Pro `1,000` / AI Ultra `25,000` Credits pool progress), with API-equivalent USD (`$`) shown quietly as secondary reference; includes a zero-token `/family` slash command in both Antigravity IDE & `agy` CLI, expandable 7-day trends & cache hit efficiency, 1-click UTF-8 CSV export, and deduped Webhook alerts (Feishu, DingTalk, WeCom, Telegram, Discord, or Generic JSON).
4. **Anti-Tamper Guardrails, Optional SHA-256 Family Email Binding & Shared AI Credits Reconciliation**: Optionally bind each member's Google Family email (matched using a SHA-256 fingerprint) so switching to a personal/work Google account automatically excludes non-family deltas (`非家庭组号 · 免计`); enforces a server-side **monotonic high-water mark (`MAX()`)**, tracks zero-PII local odometers (`dbFiles`, `allTimeSteps`, `allTimeTokens`), runs a **6-hour Cron offline check**, and flags **Unattributed Shared Credits Drops** alongside **offline**, **non-family paused**, and **Ghost Online** members. The board stores the email address entered by the manager and the IP address seen during device sync. Board responses mask both by default. The manager can enable full display for either field.
5. **Free-Tier-Friendly Dual Self-Hosting**: Clients perform **delta-bucket sync** (`--full` optional), paired with **Cloudflare D1 `batch()` / SQLite transactional writes** and per-isolate schema caching — cutting Cloudflare D1 writes by **98%+** while running identically on **Cloudflare Workers + D1** or **Docker Compose (Node 22 + built-in SQLite)**.

---

## Repository Layout

```text
packages/
├── core/          # Zero-dep read-only SQLite + protobuf usage parser, pricing, hourly buckets, agyfam:// invites
├── server-core/   # Shared Web-Standard Fetch API server + dark/light zh/en Dashboard UI + Admin Console + Webhooks
├── worker/        # Cloudflare Workers + D1 adapter (free-tier serverless deployment)
├── server-node/   # Zero-dep Node.js >=22.13 built-in node:sqlite server for Docker & self-hosting
└── cli/           # Lightweight zero-dep CLI (join, sync --dry-run, audit, status, leave, serve, deploy)
```

---

## 1. One Standalone CLI for Hosting, Master Quota & Joining (Zero External Dependencies)

Install `agy-family` once — the same self-contained CLI handles **hosting**, **live master subscription quota sync**, **passwordless browser access**, and **joining a family board** (zero `git clone`, zero external tools required):

```sh
npm i -g agy-family
```

- **Host your own board on Cloudflare Workers + D1 (free tier, 1 command)** — auto-provisions D1, applies migrations, enables `cli-only` private mode by default, generates `AGY_FAMILY_ADMIN_KEY`, syncs live `models.dev` 3-tier pricing, and with `--self` joins you automatically:
  ```sh
  agy-family deploy --self --member "Owner" --email "master@gmail.com"
  ```
- **Bind the Master Account for live 5h / weekly subscription quota sync** (built-in official `statusLine` passive tap — zero external tools, transparently chains any existing status line; members who only ever use the Desktop IDE and never sign into the `agy` CLI can still refresh and upload their own 5h/weekly quota straight from the OS keychain credential):
  ```sh
  agy-family master bind
  ```
- **Open the web board passwordlessly** (60s one-time ticket -> 7-day `HttpOnly` cookie; manager machines auto-unlock Admin Console):
  ```sh
  agy-family open                        # Open active hosted or joined family group board
  agy-family open <group-name|index>     # Open a specific hosted board when managing multiple family groups
  agy-family open --joined               # Open your joined family group board explicitly
  agy-family open --link                 # Print a 5-minute single-use link for mobile
  ```
- **Overview all family groups, accounts & switch hosts**:
  ```sh
  agy-family ls                                                      # List all hosted & joined family groups, URLs, members & active account (also `/family ls`)
  agy-family host use <group-name|index>                             # Switch active hosted family group
  agy-family invite "Alice" --email "alice@gmail.com" --quota 20     # Prints ready-to-paste join command (optional `--group <name>`)
  npm i -g agy-family@latest && agy-family deploy                    # Idempotent zero-downtime upgrade
  ```
- **Join someone's family board & view dashboard** (works for both Antigravity Desktop IDE & `agy` CLI):
  ```sh
  agy-family join "agyfam://join?d=..."
  agy-family open
  ```
- **Self-host locally or on any VPS (built-in Node SQLite)**:
  ```sh
  agy-family serve --port 8787
  ```

---

## 2. Alternative Manager Deployment Options

### Option A: 1-Click Browser Deploy to Cloudflare Workers + D1 (Zero CLI)

Click the button below — Cloudflare automatically forks the template, provisions a brand-new free D1 database, prompts you for `AGY_FAMILY_ADMIN_KEY`, and deploys (tables auto-initialize on first request):

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/xy-tuoren/agy-family)

Already deployed via the button? Link it to your local CLI with `agy-family host link --url https://your-board.workers.dev --admin-key adm_...` so you can run `agy-family invite` and `agy-family deploy` upgrades from your terminal.

### Option B: One-Line Docker Deploy (Prebuilt Multi-Arch GHCR Image · No `git clone`)

```sh
curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/docker-deploy.sh | bash
```

The script generates a strong random `AGY_FAMILY_ADMIN_KEY`, writes `~/agy-family/.env` (`0600`), pulls the multi-arch `ghcr.io/xy-tuoren/agy-family:latest` (`amd64` / `arm64`) image, starts the container, verifies `/health`, and prints your Board URL and Admin Key.

Or run directly with a single `docker run`:

```sh
# Generate an admin key and save its value in your password manager.
export AGY_FAMILY_ADMIN_KEY="$(openssl rand -hex 32)"
docker run -d --name agy-family --restart unless-stopped \
  -p 8787:8787 \
  -e AGY_FAMILY_ADMIN_KEY \
  -e BOARD_TITLE="Antigravity Family Board" \
  -v agy_family_data:/data \
  ghcr.io/xy-tuoren/agy-family:latest
```

Open your Board URL, click **Manager**, unlock with `AGY_FAMILY_ADMIN_KEY`, create member slots, and send each member their personal `agyfam://join?...` invite code.

### Quick Local Run

```sh
HOST=127.0.0.1 npm run serve
# Open http://127.0.0.1:8787. With no configured admin key, the server prints a temporary one.
```

---

## 3. Member Onboarding (1 Line — Works for Both IDE & CLI)

### Unified CLI + Native `/family` Slash Command

Install via npm (macOS / Linux / Windows, Node.js ≥ 22.13):

```sh
npm i -g agy-family
agy-family join "agyfam://join?d=..."
```

Or use the 1-line curl installer on macOS / Linux (no `git clone` needed):

```sh
curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/install.sh | bash -s -- "agyfam://join?d=..."
```

This installs the zero-dependency `agy-family` CLI and registers a global **`/family` zero-token slash command** + **`Stop` auto-sync hook** inside both **Antigravity IDE** and **`agy` CLI** (usage and quota sync automatically after each turn):
- `/family` or `/family 7d` / `/family cycle` — view family leaderboard & personal cap progress inline (**0 tokens**)
- `/family sync` — trigger immediate delta sync
- `/family audit` — inspect the exact last transmitted JSON payload
- Run `agy-family uninstall` anytime to cleanly remove hooks, skill, and credentials.

---

## 4. AI Agent Skill (Let Your AI Deploy, Manage & Troubleshoot)

This repository includes a standard Agent Skill at [`skills/agy-family/SKILL.md`](./skills/agy-family/SKILL.md) (with full CLI/Docker/troubleshooting manual in [`REFERENCE.md`](./skills/agy-family/REFERENCE.md)). Install it into Antigravity, Claude Code, Codex, or Cursor so your AI assistant can guide deployment, invite creation, member onboarding, and diagnostics out of the box:

```sh
npx skills add xy-tuoren/agy-family
```

Members who run `agy-family join` or `agy-family hook on` also receive the built-in `/family` skill automatically at `~/.gemini/skills/family/SKILL.md`.

---

## Development

```sh
# Run unit + integration + D1 adapter tests
npm test
```

## License

MIT
