#!/usr/bin/env bash
# Refresh vendor/plugin-code.js from the figma-mcp-go fork (plugin/code.js).
set -euo pipefail
REPO="${FIGMA_MCP_GO_REPO:-https://github.com/jaivial/figma-mcp-go}"; REF="${REF:-feat/fork-v1}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"; W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
git clone -q --depth 1 --branch "$REF" "$REPO" "$W/r"
{ printf '// Vendored from jaivial/figma-mcp-go (branch %s, %s, plugin/code.js).\n// Runs inside the Figma page with a shimmed figma.ui (see src/runtime.js). Sync: scripts/sync-plugin.sh\n' "$REF" "$(git -C "$W/r" rev-parse --short HEAD)"; cat "$W/r/plugin/code.js"; } > "$HERE/vendor/plugin-code.js"
echo "vendor/plugin-code.js <- $REF $(git -C "$W/r" rev-parse --short HEAD)"
