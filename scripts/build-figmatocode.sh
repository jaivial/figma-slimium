#!/usr/bin/env bash
# Build FigmaToCode's conversion engine (github.com/bernaferrari/FigmaToCode, GPL-3.0) into one
# browser bundle that figma_to_code loads into the Figma tab. Built locally, never committed here.
#   OUT (default ~/.cache/figma-slimium/figmatocode.js)   REF (default: the default branch)
set -euo pipefail
OUT="${OUT:-$HOME/.cache/figma-slimium/figmatocode.js}"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
git clone -q --depth 1 ${REF:+--branch "$REF"} https://github.com/bernaferrari/FigmaToCode "$W/src"
cat > "$W/entry.ts" <<'TS'
import { nodesToJSON } from "./src/packages/backend/src/altNodes/jsonNodeConversion";
import { convertToCode } from "./src/packages/backend/src/common/retrieveUI/convertToCode";
const defaults = { framework: "HTML", showLayerNames: false, useOldPluginVersion2025: false, responsiveRoot: false,
  flutterGenerationMode: "snippet", swiftUIGenerationMode: "snippet", composeGenerationMode: "snippet",
  roundTailwindValues: true, roundTailwindColors: true, useColorVariables: true, customTailwindPrefix: "",
  embedImages: false, embedVectors: false, htmlGenerationMode: "html", tailwindGenerationMode: "jsx",
  baseFontSize: 16, useTailwind4: true, thresholdPercent: 15, baseFontFamily: "", fontFamilyCustomConfig: {} };
(globalThis as any).__figmaToCode = {
  async convert(nodeIds: string[], opts: any = {}) {
    const settings: any = { ...defaults, ...opts };
    const nodes: any[] = [];
    for (const id of nodeIds) { const n = await (globalThis as any).figma.getNodeByIdAsync(id); if (n) nodes.push(n); }
    if (!nodes.length) throw new Error("no nodes found: " + nodeIds.join(", "));
    return await convertToCode(await nodesToJSON(nodes, settings), settings);
  },
};
TS
cd "$W" && echo '{"private":true}' > package.json
npm i -s --no-package-lock --ignore-scripts fflate html-entities js-base64 nanoid react react-dom esbuild@0.25 >/dev/null
mkdir -p "$(dirname "$OUT")"
NODE_PATH="$W/node_modules" ./node_modules/.bin/esbuild entry.ts --bundle --format=iife --platform=browser --target=es2020 \
  --alias:types="$W/src/packages/types/src/index.ts" --log-level=error --outfile="$OUT"
echo "built $OUT ($(wc -c < "$OUT") bytes) from FigmaToCode $(git -C "$W/src" rev-parse --short HEAD)"
