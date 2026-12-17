# figma-slimium

One MCP server for Figma, through the [slimium](https://github.com/jaivial/slimium) browser.

It replaces three pieces with one:

| before | now |
| --- | --- |
| `figma-fork` — the [figma-mcp-go fork](https://github.com/jaivial/figma-mcp-go) Go binary (32 Figma tools) | the same 32 tools, same names and arguments |
| the plugin injected into the page + the WebSocket leader on `:1996` | nothing: the plugin code runs in the page with an in-memory `figma.ui`, called over DevTools |
| `figma-cu` — browser tools over the Figma browser | `browser_screenshot`, `browser_eval`, `slim_cli` |

…and adds 19 tools: **design → code** (FigmaToCode, tokens, assets, visual diff) and **code → design** (`code_to_figma`).

```
agent ── MCP stdio ──▶ figma-slimium ──▶ slimium --session figma-fork mcp ──CDP──▶ Figma browser
                                                                                   └ every figma.com/design tab = one file
```

The figma.com editor exposes its plugin API object (`window.figma`) to the page. figma-slimium installs
the figma-mcp-go plugin's request handler (`vendor/plugin-code.js`) in each file tab and calls it
through `Runtime.evaluate`: the answers are exactly what the plugin answered the Go server, without the
plugin iframe, the WebSocket, the leader election or the Go binary. A tab that reloads gets the runtime
again on its next call.

## Tools

The 32 figma-mcp-go tools: `list_files`, `select_file`, `get_document`, `get_metadata`, `get_selection`,
`get_node`, `get_nodes_info`, `get_design_context`, `get_layout_context`, `scan_text_nodes`,
`scan_nodes_by_types`, `get_styles`, `get_variable_defs`, `get_local_components`, `get_annotations`,
`search_nodes`, `apply_style`, `apply_variable`, `annotate_finding`, `get_screenshot`, `export_code`,
`save_screenshots`, `capture_review`, `export_visual_review`, `set_text`, `place_node`, `align_nodes`,
`distribute_nodes`, `auto_layout`, `build_from_spec`, `execute_code`, `validate_layout`.
"Files" are now the browser's Figma tabs (`file` = tab id or file name).

New:

| tool | what it adds |
| --- | --- |
| `open_file`, `close_file` | open a file by URL or key and wait for the editor — no one has to open it and run a plugin by hand |
| `set_page`, `select_nodes` | switch page; select + zoom to nodes |
| `figma_to_code` | [FigmaToCode](https://github.com/bernaferrari/FigmaToCode)'s engine in the file: HTML, Tailwind, Flutter, SwiftUI, Jetpack Compose |
| `get_css` | the CSS Figma's Dev Mode shows (`getCSSAsync`), per node or subtree |
| `export_tokens` | variables (all collections and modes, aliases kept) + paint/text styles → CSS custom properties, Tailwind v4 `@theme`, W3C DTCG JSON |
| `export_assets` | image fills (original bytes) and vector icons (SVG) of a subtree to files, with a node → file manifest |
| `visual_diff` | design node vs. implementation (URL, HTML or file) rendered in the same browser: mismatch %, `diff.png` |
| `code_to_figma` | **code → design**: renders a URL / HTML / file at a viewport width and rebuilds it as editable Figma frames — auto-layout where it reproduces the layout exactly, real fonts (web-font names resolved, generic fallbacks), mixed-style text, image fills with the real bytes, SVGs as vectors, gradients, borders, radii, shadows; binds matching colors/text styles to the file's tokens; verifies itself against the source render |
| `update_nodes`, `delete_nodes`, `duplicate_nodes` | common edits without JS (fills, strokes, radius, size, sizing, visibility, names) |
| `create_component`, `create_instance`, `set_instance_properties` | components and variants |
| `get_screenshot inline:true` | the export as an image block a vision model can see |
| `browser_screenshot`, `browser_eval`, `slim_cli` | the editor tab itself, JS in the page, any slimium command (was figma-cu) |

Prompts: `read_design_strategy`, `write_design_strategy`, `visual_review_strategy`, `design_to_code_strategy`.
Full reference: [docs/TOOLS.md](docs/TOOLS.md).

### Code → design in short

`code_to_figma(url: "http://localhost:5173/pricing", width: 1440)` and again with `width: 390` → two editable frames,
each with its mismatch against the browser render. Measured: a pricing page 1.86 % (desktop) / 4.7 % (mobile);
python.org (354 nodes, cross-origin images, web fonts) 9.5 % in 9 s. Not captured: content inside iframes or shadow
DOM, icon fonts drawn in `::before/::after`, CSS transforms; fonts Figma lacks fall back to a family of the same
kind (sans/serif/mono) and are reported in `fontsSubstituted`.

### Design → code in short

1. `export_tokens` (tailwind or css) → the project's tokens
2. `export_assets` → images and icons
3. `figma_to_code` / `export_code` / `get_css` → code to adapt to the project's components
4. `visual_diff` against your dev server → read `diff.png`, fix, repeat

Measured on a real file: FigmaToCode's HTML of a 1440×920 landing page renders almost pixel-identical
to Figma's own export; a simple card came out at 1.79 % mismatch through `visual_diff`.

## Setup

Requirements: Node ≥ 18, `slimium` ≥ 0.3.2 (with jaivial/slimium#8) and a browser profile logged in to
figma.com. The default profile requires [slimium#11](https://github.com/jaivial/slimium/pull/11).
Set `FIGMA_PROFILE_LEVEL=balanced` with older builds.

On WSL2, `auto` selects D3D12 when `/dev/dxg`, `Xvfb` and `google-chrome` are available.
Chrome runs on a virtual display with one window per file so background tabs can finish loading
`window.figma`. This mode disables Chrome’s GPU sandbox. Elsewhere, `auto` uses SwiftShader
with slimium’s headless engine. Selection happens at startup only. If hardware startup fails,
set `FIGMA_GPU=swiftshader` before starting a new session.

```sh
export FIGMA_PROFILE=$HOME/.cache/figma-fork/profile   # logged in to figma.com
scripts/start.sh                                       # the browser, as slimium session figma-fork
scripts/build-figmatocode.sh                           # once, for figma_to_code (optional)
```

MCP entry (pi, Claude Code, Codex, opencode, Cursor, …) — see [`config/mcp.json.example`](config/mcp.json.example):

```json
{ "mcpServers": { "figma-slimium": { "command": "/ABSOLUTE/PATH/TO/figma-slimium/bin/figma-slimium", "timeout": 300 } } }
```

The server starts the browser itself (scripts/start.sh) when the session is not running, unless
`FIGMA_AUTOSTART=0`. A systemd user unit is in [`config/figma-slimium.service.example`](config/figma-slimium.service.example).

| env | default | |
| --- | --- | --- |
| `FIGMA_SESSION` | `figma-fork` | slimium session of the Figma browser |
| `FIGMA_ENGINE` | mode-dependent | override the engine (use a headful Chrome binary for D3D12) |
| `FIGMA_AUTOSTART` | `1` | `0` = never start the browser from the MCP server |
| `FIGMA_PROFILE` | `~/.cache/figma-fork/profile` | logged-in profile |
| `FIGMA_CDP_PORT` | `9395` | DevTools port |
| `FIGMA_PROFILE_LEVEL` | `speed` | slimium memory profile; `balanced` uses less RAM but slows large files (and is the one to set with a slimium that has no `speed`) |
| `FIGMA_GPU` | `auto` | `auto`, `swiftshader` or `d3d12` |
| `FIGMA_XVFB_DISPLAY` | `:99` | virtual display for D3D12, in `:N` format |
| `FIGMA_GPU_ADAPTER` | `NVIDIA` | Mesa D3D12 adapter name preference |
| `FIGMA_PATCH_PERF_REGISTRY` | `1` | `1` skips Figma's O(10⁶) `operations.indexOf` telemetry `FinalizationRegistry` callback on newly opened Figma tabs (`0` disables) |
| `FIGMA_TO_CODE_JS` | `~/.cache/figma-slimium/figmatocode.js` | FigmaToCode bundle |
| `SLIMIUM` | `slimium` | slimium binary |

Output paths (`save_screenshots`, `capture_review`, `export_*`, `visual_diff`) are relative to the
server's working directory, stay inside it, and never overwrite a file.

## Notes

- `vendor/plugin-code.js` is the figma-mcp-go fork's `plugin/code.js`; refresh it with `scripts/sync-plugin.sh`.
- FigmaToCode is GPL-3.0. `scripts/build-figmatocode.sh` builds it on your machine; nothing of it is
  in this repository.
- Several agents on one file share one tab and run one call at a time per server process.
- Tests: `node tests/offline.mjs` (no browser); `tests/e2e.py` drives a real file (see its header).
