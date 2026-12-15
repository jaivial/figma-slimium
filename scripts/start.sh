#!/usr/bin/env bash
# Start the Figma browser as a slimium session (idempotent: a running session is left alone).
#
#   FIGMA_ENGINE    optional engine binary; unset = slimium's own engine (follows slimium updates)
#   FIGMA_PROFILE   user-data-dir logged in to figma.com   (default ~/.cache/figma-fork/profile)
#   FIGMA_SESSION   slimium session                        (default figma-fork)
#   FIGMA_CDP_PORT  DevTools port                          (default 9395)
#   FIGMA_PROFILE_LEVEL  slimium memory profile              (default speed; needs slimium with that profile)
#   FIGMA_GPU       auto | d3d12 | swiftshader               (default auto: uses WSL2 D3D12 GPU over Xvfb when /dev/dxg + google-chrome + Xvfb exist)
#   FIGMA_XVFB_DISPLAY   virtual X11 display for d3d12 mode  (default :99)
#   FIGMA_FILE_URL  optional file to open at start
#
# The session keeper holds the local-network grant: without it figma.com cannot reach the Figma
# desktop agent on 127.0.0.1 and never exposes its plugin API object (window.figma) to the page.
set -euo pipefail
SL="${SLIMIUM:-slimium}"
SESSION="${FIGMA_SESSION:-figma-fork}"
ENGINE_ARGS=()
[ -n "${FIGMA_ENGINE:-}" ] && ENGINE_ARGS=(--engine "$FIGMA_ENGINE")
PROFILE="${FIGMA_PROFILE:-$HOME/.cache/figma-fork/profile}"
CDP="${FIGMA_CDP_PORT:-9395}"
GPU_MODE="${FIGMA_GPU:-auto}"
UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
s() { env -u SLIM_AGENT "$SL" --session "$SESSION" "$@"; }
if ! s status >/dev/null 2>&1; then
  USE_D3D12=0
  if [ "$GPU_MODE" = "d3d12" ]; then
    USE_D3D12=1
  elif [ "$GPU_MODE" = "auto" ] && [ -e /dev/dxg ] && [ -d /usr/lib/wsl/lib ] && command -v Xvfb >/dev/null 2>&1 && ( [ -n "${FIGMA_ENGINE:-}" ] || command -v google-chrome >/dev/null 2>&1 ); then
    USE_D3D12=1
  fi
  if [ "$USE_D3D12" = "1" ]; then
    XDISP="${FIGMA_XVFB_DISPLAY:-:99}"
    XNUM="${XDISP#:}"
    if [ ! -S "/tmp/.X11-unix/X${XNUM}" ]; then
      nohup Xvfb "$XDISP" -screen 0 1600x1000x24 +extension GLX +render -noreset >/tmp/figma-xvfb-"${XNUM}".log 2>&1 &
      for _ in 1 2 3 4 5 6 7 8 9 10; do [ -S "/tmp/.X11-unix/X${XNUM}" ] && break; sleep 0.1; done
    fi
    if [ ${#ENGINE_ARGS[@]} -eq 0 ] && command -v google-chrome >/dev/null 2>&1; then
      ENGINE_ARGS=(--engine "$(command -v google-chrome)")
    fi
    # --no-gov: never park or collect a file tab; D3D12 hardware GPU inside invisible Xvfb
    DISPLAY="$XDISP" GALLIUM_DRIVER=d3d12 MESA_D3D12_DEFAULT_ADAPTER_NAME="${FIGMA_GPU_ADAPTER:-NVIDIA}" \
      LD_LIBRARY_PATH="/usr/lib/wsl/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
      s start --profile "${FIGMA_PROFILE_LEVEL:-speed}" "${ENGINE_ARGS[@]}" --headful --user-data-dir "$PROFILE" --port "$CDP" --no-gov -- \
        "--user-agent=$UA" --password-store=basic --use-mock-keychain \
        --use-gl=angle --use-angle=gl --ignore-gpu-blocklist --enable-gpu-rasterization --disable-gpu-sandbox --window-size=1600,1000
  else
    # --no-gov: never park or collect a file tab
    s start --profile "${FIGMA_PROFILE_LEVEL:-speed}" "${ENGINE_ARGS[@]}" --user-data-dir "$PROFILE" --port "$CDP" --no-gov -- \
      "--user-agent=$UA" --password-store=basic --use-mock-keychain \
      --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --window-size=1600,1000
  fi
fi
s grant add figma --origin https://www.figma.com --permission localNetworkAccess,localNetwork,loopbackNetwork
if [ -n "${FIGMA_FILE_URL:-}" ] && ! s --json tabs | grep -q '"url":"https://www.figma.com/design/'; then
  if [ "${FIGMA_PATCH_PERF_REGISTRY:-1}" = "0" ]; then
    s open "$FIGMA_FILE_URL" --background >/dev/null
  else
    TID=$(s --json open about:blank --background | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
    if [ -n "$TID" ]; then
      s --tab "$TID" cdp Page.enable >/dev/null 2>&1 || true
      s --tab "$TID" cdp Page.addScriptToEvaluateOnNewDocument '{"source":"(()=>{const O=window.FinalizationRegistry;if(!O||O.__fslPatched)return;class P extends O{constructor(c){if(typeof c===\"function\"&&String(c).includes(\".operations.indexOf(\")){super(()=>{});this.__n=true}else super(c)}register(a,b,c){if(!this.__n)return super.register(a,b,c)}unregister(a){return this.__n?false:super.unregister(a)}}P.__fslPatched=true;window.FinalizationRegistry=P})()"}' >/dev/null 2>&1 || true
      s --tab "$TID" nav "$FIGMA_FILE_URL" --wait load >/dev/null
    else
      s open "$FIGMA_FILE_URL" --background >/dev/null
    fi
  fi
fi
s tabs
