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

1. Install CLI and deploy a new board (auto-provisions D1, applies migrations, enables `cli-only` private mode, generates admin key, syncs `models.dev` pricing, and joins the manager with `--self`):
   ```sh
   npm i -g agy-family
   agy-family deploy --self --member "<OwnerName>" --email "<owner@gmail.com>"
   ```
2. Bind the master account for live 5h / weekly shared quota sync (passive official `statusLine` tap; preserves existing status line):
   ```sh
   agy-family master bind
   ```
3. Generate a one-line join command for each family member (up to 6 total including manager; optional `--quota <pct>`):
   ```sh
   agy-family invite "<MemberName>" --email "<member@gmail.com>" --quota 20
   ```
4. Open the web board passwordlessly (issues a 60s one-time ticket; manager machines auto-unlock Admin Console):
   ```sh
   agy-family open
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
3. Inside Antigravity IDE or `agy` CLI chat, use zero-token `/family` commands (handled by the `PreInvocation` hook before calling the model):
   `/family`, `/family 7d`, `/family cycle`, `/family ls`, `/family open`, `/family sync`, `/family audit`.

## Common Operations

- **Upgrade client (member)**: `npm i -g agy-family@latest && agy-family hook on`
- **Upgrade server + client (manager)**: `npm i -g agy-family@latest && agy-family deploy`
- **Inspect exact uploaded JSON (privacy audit)**: `agy-family audit` (or `agy-family sync --dry-run`)
- **Force full resync & quota refresh**: `agy-family sync --full --refresh-quota`
- **List all hosted & joined groups**: `agy-family ls`
- **Remove local integration & credentials**: `agy-family uninstall`

## Quick Troubleshooting

| Symptom | Likely Cause | Action |
| :--- | :--- | :--- |
| `Invalid or revoked member token` | Manager rotated invite token | Ask manager for fresh invite and re-run `agy-family join "..."` |
| `非家庭组号 · 免计` (`mismatch`) | Active Google account differs from bound family email | Expected isolation — usage on personal/work account is excluded; switch back to family email to resume |
| Outdated client badge (`旧版`) | Older CLI missing latest sync/compaction fixes | Run `npm i -g agy-family@latest && agy-family hook on` |
| Stale 5h/weekly quota | IDE-only user hasn't synced recently or 429 backoff | Run `agy-family sync --refresh-quota` |

For detailed CLI flags, Docker/VPS setups, multi-group host commands, quota math, and deep diagnostics, see [REFERENCE.md](REFERENCE.md).
