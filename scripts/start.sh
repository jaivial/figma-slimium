#!/usr/bin/env bash
# Start the Figma browser as a slimium session (idempotent: a running session is left alone).
#
#   FIGMA_ENGINE    chrome-headless-shell binary (required; slimium's own engine breaks figma.com's bootstrap)
#   FIGMA_PROFILE   user-data-dir logged in to figma.com   (default ~/.cache/figma-fork/profile)
#   FIGMA_SESSION   slimium session                        (default figma-fork)
#   FIGMA_CDP_PORT  DevTools port                          (default 9395)
#   FIGMA_FILE_URL  optional file to open at start
#
# The session keeper holds the local-network grant: without it figma.com cannot reach the Figma
# desktop agent on 127.0.0.1 and never exposes its plugin API object (window.figma) to the page.
set -euo pipefail
SL="${SLIMIUM:-slimium}"
SESSION="${FIGMA_SESSION:-figma-fork}"
: "${FIGMA_ENGINE:?set FIGMA_ENGINE to a chrome-headless-shell binary}"
PROFILE="${FIGMA_PROFILE:-$HOME/.cache/figma-fork/profile}"
CDP="${FIGMA_CDP_PORT:-9395}"
UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
s() { env -u SLIM_AGENT "$SL" --session "$SESSION" "$@"; }
if ! s status >/dev/null 2>&1; then
  # --no-gov: never park or collect a file tab
  s start --engine "$FIGMA_ENGINE" --user-data-dir "$PROFILE" --port "$CDP" --no-gov -- \
    "--user-agent=$UA" --password-store=basic --use-mock-keychain \
    --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --window-size=1600,1000
fi
s grant add figma --origin https://www.figma.com --permission localNetworkAccess,localNetwork,loopbackNetwork
if [ -n "${FIGMA_FILE_URL:-}" ] && ! s --json tabs | grep -q '"url":"https://www.figma.com/design/'; then
  s open "$FIGMA_FILE_URL" --background >/dev/null
fi
s tabs
