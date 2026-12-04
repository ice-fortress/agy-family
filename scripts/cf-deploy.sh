#!/usr/bin/env bash
# One-command CLI deployment to Cloudflare Workers + D1.
# Automatically creates the D1 database if missing, applies migrations,
# prompts/generates AGY_FAMILY_ADMIN_KEY, and deploys.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

DB_NAME="${AGY_FAMILY_D1_NAME:-agy-family-db}"
WRANGLER_PKG="${AGY_FAMILY_WRANGLER_PKG:-wrangler@4}"

if ! [[ "$DB_NAME" =~ ^[a-z0-9][a-z0-9-]{0,62}$ ]]; then
  echo "Error: Invalid AGY_FAMILY_D1_NAME '${DB_NAME}'. Must match ^[a-z0-9][a-z0-9-]{0,62}$." >&2
  exit 1
fi

echo "1/4 Checking Cloudflare Wrangler login..."
npx --yes "$WRANGLER_PKG" whoami >/dev/null 2>&1 || npx --yes "$WRANGLER_PKG" login

echo "2/4 Provisioning D1 database (${DB_NAME}) if needed..."
EXISTING_ID="$(npx --yes "$WRANGLER_PKG" d1 list --json 2>/dev/null | node -e '
  let s = "";
  process.stdin.on("data", c => s += c);
  process.stdin.on("end", () => {
    try {
      const list = JSON.parse(s);
      const hit = list.find(d => d.name === process.argv[1]);
      if (hit?.uuid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hit.uuid)) {
        process.stdout.write(hit.uuid.toLowerCase());
      }
    } catch {}
  });
' "$DB_NAME")"

if [ -z "$EXISTING_ID" ]; then
  CREATE_OUT="$(npx --yes "$WRANGLER_PKG" d1 create "$DB_NAME")"
  echo "$CREATE_OUT"
  EXISTING_ID="$(echo "$CREATE_OUT" | grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -n1)"
fi

if ! [[ "$EXISTING_ID" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; then
  echo "Error: Could not resolve a valid UUID D1 database_id for ${DB_NAME}." >&2
  exit 1
fi

echo "Using D1 database_id: ${EXISTING_ID}"
node -e '
  const fs = require("node:fs");
  const id = String(process.argv[1] || "").trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    throw new Error("Invalid D1 database_id UUID");
  }
  const p = "wrangler.jsonc";
  const next = fs.readFileSync(p, "utf8").replace(/"database_id"\s*:\s*"[^"]*"/, `"database_id": "${id}"`);
  fs.writeFileSync(p, next, "utf8");
' "$EXISTING_ID"

echo "3/4 Applying D1 migrations..."
npx --yes "$WRANGLER_PKG" d1 migrations apply DB --remote

echo "4/4 Configuring AGY_FAMILY_ADMIN_KEY & deploying Worker..."
if [ -n "${AGY_FAMILY_ADMIN_KEY:-}" ]; then
  printf '%s' "$AGY_FAMILY_ADMIN_KEY" | npx --yes "$WRANGLER_PKG" secret put AGY_FAMILY_ADMIN_KEY
else
  GEN_KEY="adm_$(openssl rand -hex 16 2>/dev/null || node -e 'console.log(require("crypto").randomBytes(16).toString("hex"))')"
  echo "Generated Admin Key: ${GEN_KEY} (save this safely to unlock the Manager Console!)"
  printf '%s' "$GEN_KEY" | npx --yes "$WRANGLER_PKG" secret put AGY_FAMILY_ADMIN_KEY
fi

npx --yes "$WRANGLER_PKG" deploy
echo "✓ agy-family deployed to Cloudflare Workers + D1!"
