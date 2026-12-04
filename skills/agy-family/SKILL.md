---
name: agy-family
description: Deploy, manage, join, inspect, and troubleshoot agy-family — the zero-privacy-leak usage dashboard and fair-use quota guardrail for Google One / Antigravity family groups (Cloudflare Workers + D1, Docker, or Node SQLite). Use when the user asks to deploy or upgrade agy-family, host a family usage board, invite or remove family members, join via agyfam://join, bind master subscription quota, check or sync Antigravity usage, run /family commands, or diagnose sync, account mismatch, token, or risk alerts.
---

# agy-family Operations Guide

## Prerequisites & Security Rules

- **Runtime**: Node.js `>= 22.13.0` (`node -v`). If `agy-family` is missing, install globally: `npm i -g agy-family`.
- **Never expose secrets**: Never print or log `AGY_FAMILY_ADMIN_KEY`, `host.json` / `hosts.json` `adminKey`, `client.json` bearer tokens, `agyfam://join?...` invite URIs from other users, or local Google OAuth / keychain tokens.
- **Privacy invariant**: `agy-family` reads only numeric SQLite usage metadata (hour bucket, model, token counts, reference USD) and quota percentages — never prompts, replies, file paths, or code.

## Quick Start by Role

### 1. Family Manager: Deploy & Invite (Cloudflare Free Tier, No `git clone`)

1. Install CLI and run deploy — on first interactive run an `↑/↓` wizard lists detected local Antigravity emails (or lets you type another family manager email / skip joining) and completes Cloudflare Workers + D1 provisioning, manager join, live master quota binding, and passwordless browser launch automatically (for non-interactive/CI use, pass `--self --member "<OwnerName>" --email "<owner@gmail.com>"`):
   ```sh
   npm i -g agy-family
   agy-family deploy
   ```
2. Generate a member invite (prints both an AI-chat paste prompt for non-technical members and a terminal one-liner; optional `--quota <pct>`):
   ```sh
   agy-family invite "<MemberName>" --email "<member@gmail.com>" --quota 20
   ```
3. Re-open the board passwordlessly or re-bind master account anytime (`↑/↓` picker supported):
   ```sh
   agy-family open
   agy-family master bind
   ```

For browser 1-click Cloudflare deploy, Docker, VPS `serve`, or multi-group hosting, see [REFERENCE.md](REFERENCE.md).

### 2. Family Member: Join & Sync (Covers Both Antigravity IDE & `agy` CLI)

1. Install and join with the invite URI provided by the family manager:
   ```sh
   npm i -g agy-family
   agy-family join "agyfam://join?d=..."
   ```
   (macOS/Linux one-liner without pre-installing: `curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/install.sh | bash -s -- "agyfam://join?d=..."`)
2. Verify status or open the web board passwordlessly:
   ```sh
   agy-family status --period 7d
   agy-family open
   ```
3. Inside Antigravity IDE or `agy` CLI chat, `/family` is auto-registered as a built-in zero-token slash command (`~/.gemini/skills/family/SKILL.md` + `PreInvocation` hook in `~/.gemini/config/hooks.json`; run `agy-family hook on` anytime to enable/refresh):
   `/family`, `/family 7d`, `/family cycle`, `/family 30d`, `/family ls`, `/family open`, `/family sync`, `/family audit`, `/family join`, `/family leave`, `/family help`.
   Natural-language follow-ups (e.g. `/family invite Alice` or `/family why did usage spike?`) automatically pass through to the AI agent with this skill loaded.

## Common Operations

- **Upgrade client (member)**: `agy-family update` (or for legacy clients `< v0.6.39`: `npm i -g agy-family@latest && agy-family hook on`)
- **Upgrade client + cloud board (manager)**: `agy-family update --server` (or `npm i -g agy-family@latest && agy-family deploy`)
- **Inspect exact uploaded JSON (privacy audit)**: `agy-family audit` (or `agy-family sync --dry-run`)
- **Force full resync & quota refresh**: `agy-family sync --full --refresh-quota`
- **List hosted & joined groups / inspect host**: `agy-family ls` · `agy-family host show` (`adminKey` redacted by default; never pass `--reveal-key` in AI chat logs)
- **Remove local integration & credentials**: `agy-family uninstall` (preserves saved host admin keys unless `--purge-hosts` is explicitly passed)

## Quick Troubleshooting

| Symptom | Likely Cause | Action |
| :--- | :--- | :--- |
| `Invalid or revoked member token` | Manager rotated invite token | Ask manager for fresh invite and re-run `agy-family join "..."` |
| Admin browser session asks to re-unlock | `AGY_FAMILY_ADMIN_KEY` rotated or board upgraded to `>= v0.6.40` (key-bound `HttpOnly` sessions) | Run `agy-family open` to issue a fresh bound admin session cookie |
| `非家庭组号 · 免计` (`mismatch`) | Active Google account differs from bound family email | Expected isolation — usage on personal/work account is excluded (and personal email hash is never sent); switch back to family email to resume |
| Outdated client badge (`旧版`) | Older CLI missing latest sync/compaction/security fixes | Run `agy-family update` (or `npm i -g agy-family@latest && agy-family hook on`) |
| Stale 5h/weekly quota | IDE-only user hasn't synced recently or 429 backoff | Run `agy-family sync --refresh-quota` |

For detailed CLI flags, Docker/VPS setups, multi-group host commands, quota math, and deep diagnostics, see [REFERENCE.md](REFERENCE.md).
