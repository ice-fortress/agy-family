#!/usr/bin/env bash
# One-line unified installer for agy-family (IDE + CLI via native /family slash command & Stop hook).
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/install.sh | bash -s -- "agyfam://join?d=..."
# Or install without joining immediately:
#   curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/install.sh | bash

set -euo pipefail

INVITE_URI="${1:-}"
PINNED_REF="${AGY_FAMILY_VERSION:-}"
EXPECTED_SHA256="${AGY_FAMILY_SHA256:-}"
REPO_TARBALL="${AGY_FAMILY_TARBALL:-}"
INSTALL_DIR="${HOME}/.local/share/agy-family"
BIN_DIR="${HOME}/.local/bin"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 22.13 is required. Install Node.js first (https://nodejs.org/)." >&2
  exit 1
fi

NODE_VER_OK=$(node -e "const [ma,mi]=process.versions.node.split('.').map(Number); process.stdout.write(ma>22||(ma===22&&mi>=13)?'1':'0')")
if [ "$NODE_VER_OK" != "1" ]; then
  echo "Error: Found Node.js $(node -v), but Node.js >= 22.13 is required for built-in node:sqlite." >&2
  exit 1
fi

if [ -z "$REPO_TARBALL" ]; then
  if [ -n "$PINNED_REF" ]; then
    REPO_TARBALL="https://github.com/xy-tuoren/agy-family/archive/refs/tags/${PINNED_REF}.tar.gz"
  else
    LATEST_TAG="$(curl --proto '=https' --tlsv1.2 -fsSL https://api.github.com/repos/xy-tuoren/agy-family/tags?per_page=1 2>/dev/null | node -e '
      let s = "";
      process.stdin.on("data", c => s += c);
      process.stdin.on("end", () => {
        try {
          const arr = JSON.parse(s);
          const tag = Array.isArray(arr) && arr[0] && typeof arr[0].name === "string" ? arr[0].name : "";
          if (/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(tag)) process.stdout.write(tag);
        } catch {}
      });
    ' || true)"
    if [ -n "$LATEST_TAG" ]; then
      REPO_TARBALL="https://github.com/xy-tuoren/agy-family/archive/refs/tags/${LATEST_TAG}.tar.gz"
    else
      REPO_TARBALL="https://github.com/xy-tuoren/agy-family/archive/refs/heads/main.tar.gz"
    fi
  fi
fi

if [[ "$REPO_TARBALL" != https://* ]]; then
  echo "Error: AGY_FAMILY_TARBALL must use https://." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
chmod 700 "$TMP_DIR"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Installing agy-family CLI (zero dependencies) from ${REPO_TARBALL}..."
ARCHIVE_PATH="$TMP_DIR/agy-family.tar.gz"
curl --proto '=https' --tlsv1.2 -fsSL -o "$ARCHIVE_PATH" "$REPO_TARBALL"

if [ -n "$EXPECTED_SHA256" ]; then
  ACTUAL_SHA256="$(node -e '
    const fs = require("node:fs");
    const crypto = require("node:crypto");
    process.stdout.write(crypto.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex"));
  ' "$ARCHIVE_PATH")"
  if [ "${ACTUAL_SHA256}" != "$(printf '%s' "$EXPECTED_SHA256" | tr 'A-F' 'a-f')" ]; then
    echo "Error: SHA-256 checksum mismatch! Expected ${EXPECTED_SHA256}, got ${ACTUAL_SHA256}." >&2
    exit 1
  fi
  echo "✓ Verified SHA-256 checksum."
fi

tar -xzf "$ARCHIVE_PATH" -C "$TMP_DIR"
SRC_ROOT="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"

mkdir -p "$INSTALL_DIR" "$BIN_DIR"
rm -rf "${INSTALL_DIR:?}/packages"
mkdir -p "$INSTALL_DIR/packages"
cp -R "$SRC_ROOT/packages/core" "$INSTALL_DIR/packages/core"
cp -R "$SRC_ROOT/packages/cli" "$INSTALL_DIR/packages/cli"
cp -R "$SRC_ROOT/packages/server-core" "$INSTALL_DIR/packages/server-core"
cp -R "$SRC_ROOT/packages/server-node" "$INSTALL_DIR/packages/server-node"
if [ -d "$SRC_ROOT/packages/worker" ]; then
  cp -R "$SRC_ROOT/packages/worker" "$INSTALL_DIR/packages/worker"
fi
chmod +x "$INSTALL_DIR/packages/cli/bin/agy-family.mjs"

ln -sf "$INSTALL_DIR/packages/cli/bin/agy-family.mjs" "$BIN_DIR/agy-family"
echo "✓ Installed agy-family -> $BIN_DIR/agy-family"

if [ -n "$INVITE_URI" ]; then
  "$BIN_DIR/agy-family" join "$INVITE_URI"
else
  "$BIN_DIR/agy-family" hook on
  echo ""
  echo "Next step — paste your personal invite code:"
  echo "  $BIN_DIR/agy-family join \"agyfam://join?d=...\""
fi

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo ""
    echo "Tip: Add $BIN_DIR to your PATH (e.g. export PATH=\"\$HOME/.local/bin:\$PATH\") to run 'agy-family' anywhere."
    ;;
esac
