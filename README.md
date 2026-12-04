# agy-family

**Zero-privacy-leak transparent usage dashboard & fair-use quota guardrail for Google One / Antigravity family groups.**

**English** · [简体中文](./README.zh-CN.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/xy-tuoren/agy-family)

![agy-family Transparent Family Usage Board Preview](https://raw.githubusercontent.com/xy-tuoren/agy-family/main/assets/dashboard-preview.png)

---

## Quick Start (30 Seconds · Node.js ≥ 22.13)

One zero-dependency CLI handles **hosting**, **live shared quota sync**, **passwordless board access**, and **member onboarding** across both **Antigravity Desktop IDE** and **`agy` CLI** (Windows / macOS / Linux, no `git clone`).

### 1. Family Manager — Deploy & Invite (Cloudflare Free Tier)

```sh
npm i -g agy-family
agy-family deploy
```

On first run, the interactive `↑/↓` wizard automatically lists detected local Antigravity emails (or lets you type another family manager email / skip joining this machine), then completes **Cloudflare Workers + D1 provisioning → manager setup → live master quota binding → passwordless browser launch** in one flow.

Create a member invite (prints both an **AI-chat paste prompt** for non-technical members and a terminal one-liner):

```sh
agy-family invite "Alice" --email "alice@gmail.com" --quota 20
```

### 2. Family Member — Join Once, Sync Automatically

Paste the one-line command from your family manager (or paste the AI prompt directly into Antigravity IDE):

```sh
npm i -g agy-family
agy-family join "agyfam://join?d=..."
```

Then use zero-token `/family` slash commands directly inside **Antigravity IDE** or **`agy` CLI** (auto-registered via `~/.gemini/skills/family/SKILL.md` + `PreInvocation` hook; run `agy-family hook on` anytime to enable/refresh):
- `/family` · `/family 7d` · `/family cycle` · `/family 30d` — view family leaderboard & personal quota progress (**0 tokens**)
- `/family ls` · `/family open` (or terminal `agy-family open`) — list groups or passwordless browser dashboard login
- `/family sync` · `/family audit` · `/family join` · `/family leave` — sync, inspect exact last uploaded JSON, or switch groups
- `agy-family update` — upgrade CLI & refresh hooks in one command (`agy-family update --server` also upgrades your cloud board)
- `agy-family uninstall` — remove hooks, `/family` skill, and member credentials (pass `--purge-hosts` to also delete saved host admin keys)

### 3. AI Agent Skill (Let Your AI Deploy, Manage & Troubleshoot)

Install the bundled standard Agent Skill ([`skills/agy-family/SKILL.md`](./skills/agy-family/SKILL.md)) into Antigravity, Claude Code, Codex, or Cursor:

```sh
npx skills add xy-tuoren/agy-family
```

---

## Why `agy-family`?

1. **Covers Both Desktop IDE & `agy` CLI**: Scans local `conversations/*.db` plus live `.db-wal` frames and context-compacted turns strictly read-only, syncing automatically after each turn via the `Stop` hook.
2. **Auditable Zero-Privacy-Leak Guarantee**: Extracts **only numeric step metadata** (hour bucket, source, model, token counts, reference USD) and quota percentages. **Prompts, replies, file paths, code, session IDs, and Google credentials never leave your device.** Inspect the exact payload anytime via `agy-family audit`.
3. **Same-Denominator Shared Weekly Pool & Fair-Use Guardrails**: Reconciles Google One AI Pro / AI Ultra 5h and weekly shared pools across master & verified members, evaluates each member clearly (`已用 80.7% / 限额 20%`, `超出 4.0×`), supports SHA-256 non-family account exclusion (`非家庭组号 · 免计`), device-switch fingerprint tags (`#xxxx` + `新设备`), monotonic high-water protection (`MAX()`), CSV export, and Webhook alerts (Feishu, DingTalk, WeCom, Telegram, Discord, custom HTTPS).
4. **Free-Tier-Friendly Dual Self-Hosting**: Delta-bucket sync + batched D1 writes cut Cloudflare D1 writes by **98%+**, running cleanly on Cloudflare Free Tier or Docker/VPS SQLite.

---

## More Deployment & Advanced Options

<details>
<summary><strong>Option A: 1-Click Browser Deploy to Cloudflare (Zero CLI)</strong></summary>

Click the button below — Cloudflare forks the template, provisions a free D1 database, prompts for `AGY_FAMILY_ADMIN_KEY`, and deploys automatically:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/xy-tuoren/agy-family)

Optionally link it to your local CLI afterwards:

```sh
agy-family host link --url https://your-board.workers.dev --admin-key adm_...
```

</details>

<details>
<summary><strong>Option B: Docker / VPS Self-Hosting (Prebuilt Multi-Arch Image)</strong></summary>

One-line installer (generates strong `AGY_FAMILY_ADMIN_KEY`, writes `~/agy-family/.env` with `umask 077` / `0600`, binds `127.0.0.1:8787` by default with `cap_drop: ALL` and `no-new-privileges`, pulls `ghcr.io/xy-tuoren/agy-family:latest` for `amd64`/`arm64`):

```sh
curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/docker-deploy.sh | bash
```

> Put Caddy/Nginx/Cloudflare Tunnel in front and set `TRUST_PROXY=1` (or `TRUST_PROXY=cloudflare`) in `.env` so client IPs and rate limits see real addresses; set `BIND_HOST=0.0.0.0` only if intentionally exposing port `8787` directly.

Or run directly with `docker run`:

```sh
export AGY_FAMILY_ADMIN_KEY="$(openssl rand -hex 32)"
docker run -d --name agy-family --restart unless-stopped \
  --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:8787:8787 \
  -e AGY_FAMILY_ADMIN_KEY \
  -e BOARD_TITLE="Antigravity Family Board" \
  -v agy_family_data:/data \
  ghcr.io/xy-tuoren/agy-family:latest
```

Or run directly with built-in Node.js SQLite (zero external DB):

```sh
agy-family serve --port 8787
```

</details>

<details>
<summary><strong>Option C: Non-Interactive Deploy, Multi-Group Management & macOS/Linux Curl Installer</strong></summary>

- **Non-interactive Cloudflare deploy** (for scripts/CI):
  ```sh
  agy-family deploy --self --member "Owner" --email "master@gmail.com"
  ```
- **Multi-group management**:
  ```sh
  agy-family ls                          # List all hosted & joined family groups
  agy-family host show [--reveal-key]    # Show active hosted group (admin key redacted by default)
  agy-family host use <group-name|index> # Switch active hosted group
  agy-family open <group-name|index>     # Passwordless browser login
  agy-family open --link                 # Print 5-minute single-use mobile link
  agy-family master bind                 # Re-pick / bind master account with ↑/↓
  ```
- **macOS / Linux curl installer** (without npm; enforces HTTPS TLS 1.2+, supports `AGY_FAMILY_VERSION=v0.6.40` and `AGY_FAMILY_SHA256=<hex>`):
  ```sh
  curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/install.sh | bash -s -- "agyfam://join?d=..."
  ```

</details>

---

## Repository Layout & Development

```text
packages/
├── core/          # Zero-dep read-only SQLite + protobuf usage parser, pricing, buckets, Cloud Code quota
├── server-core/   # Shared Web-Standard Fetch API server + Dashboard UI + Admin Console + Webhooks
├── worker/        # Cloudflare Workers + D1 adapter
├── server-node/   # Zero-dep Node.js >=22.13 built-in node:sqlite server
└── cli/           # Unified zero-dep CLI (deploy, update, invite, join, sync, status, audit, open, serve)
skills/
└── agy-family/    # Standard Agent Skill (SKILL.md + REFERENCE.md)
```

```sh
npm test                 # Run unit, integration, and Cloudflare D1 adapter tests
HOST=127.0.0.1 npm run serve
```

## License

MIT
