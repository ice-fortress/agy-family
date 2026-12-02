#!/usr/bin/env bash
# One-line unified installer for agy-family (IDE + CLI via native /family slash command & Stop hook).
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/install.sh | bash -s -- "agyfam://join?d=..."
# Or install without joining immediately:
#   curl -fsSL https://raw.githubusercontent.com/xy-tuoren/agy-family/main/scripts/install.sh | bash

set -euo pipefail

INVITE_URI="${1:-}"
REPO_TARBALL="${AGY_FAMILY_TARBALL:-https://github.com/xy-tuoren/agy-family/archive/refs/heads/main.tar.gz}"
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

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Installing agy-family CLI (zero dependencies)..."
curl -fsSL "$REPO_TARBALL" | tar -xz -C "$TMP_DIR"
SRC_ROOT="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"

mkdir -p "$INSTALL_DIR" "$BIN_DIR"
rm -rf "${INSTALL_DIR:?}/packages"
mkdir -p "$INSTALL_DIR/packages"
cp -R "$SRC_ROOT/packages/core" "$INSTALL_DIR/packages/core"
cp -R "$SRC_ROOT/packages/cli" "$INSTALL_DIR/packages/cli"
cp -R "$SRC_ROOT/packages/server-core" "$INSTALL_DIR/packages/server-core"
cp -R "$SRC_ROOT/packages/server-node" "$INSTALL_DIR/packages/server-node"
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
