# Tools

Generated from src/tools.js (`node scripts/gen-docs.mjs`). **new** = not in figma-mcp-go.

## list_files

List the Figma files open in the browser (one tab each): tab id, file name, current page, URL. Also says which one this session selected.

## select_file

Choose the Figma file this session works on: every later call without `file` goes there. Pass a tab id (from list_files) or a file name / unique part of it; empty clears the choice. Use it before writing when more than one file is open, so you never edit someone else's file.

| argument | | description |
| --- | --- | --- |
| `file` |  | Tab id or file name; empty string clears the selection |

## open_file (new)

Open a Figma file in the browser by URL (https://www.figma.com/design/KEY/...) or file key, wait for the editor, and select it. Figma tools then work on it — no plugin to run by hand.

| argument | | description |
| --- | --- | --- |
| `url` | required | figma.com/design URL or the file key |
| `select` |  | Select it for later calls (default true) |

## close_file (new)

Close the tab of an open Figma file (unsaved work is saved by Figma continuously).

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |

## get_document

Get the current Figma page document tree

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |

## get_metadata

Get metadata about the current Figma document: file name, pages, current page

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |

## get_selection

Get the currently selected nodes in Figma

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |

## set_page (new)

Switch the current page by name, id, or unique part of the name. Page-scoped tools (get_document, search_nodes, build_from_spec...) then work on it.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `page` | required | Page name, id, or unique part of the name |

## select_nodes (new)

Set the selection to these nodes (switching to their page) and optionally zoom the viewport to them. Useful before figma_to_code or a browser_screenshot of the canvas.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | Node IDs, colon format |
| `zoom` |  | Scroll and zoom the viewport to them (default true) |

## get_node

Get a specific Figma node by ID. Must use colon format e.g. '4029:12345', never hyphens.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Node ID in colon format e.g. '4029:12345' |

## get_nodes_info

Get detailed information about multiple Figma nodes by ID in a single call.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | List of node IDs in colon format e.g. ['4029:12345', '4029:67890'] |

## get_design_context

Get a depth-limited tree of the current selection or page. More token-efficient than get_document for large files.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `depth` |  | How many levels deep to traverse (default 2) |

## get_layout_context

Everything needed to place/align inside or next to a node WITHOUT guessing: parent layout mode (auto-layout vs absolute), sibling geometry, free space, page grid, and explicit hints. Call this BEFORE moving/creating nodes near existing content — the #1 cause of misplaced frames is ignoring the parent's auto-layout.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Node ID, colon format e.g. '4029:12345' or instance 'I80:165050;80:162650' |

## scan_text_nodes

Scan all TEXT nodes in a subtree. Useful for extracting all copy from a component or frame.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Root node ID to scan from, colon format e.g. '4029:12345' |

## scan_nodes_by_types

Find all nodes matching specific types (e.g. FRAME, COMPONENT, INSTANCE) within a subtree.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Root node ID to scan from, colon format e.g. '4029:12345' |
| `types` | required | Node types to find e.g. ['FRAME', 'COMPONENT', 'INSTANCE'] |

## get_styles

Get all local styles in the document: paint, text, effect, and grid styles

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |

## get_variable_defs

Get all local variable definitions: collections, modes, and values. Variables are Figma's design token system.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |

## get_local_components

Get all components defined in the current Figma file.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |

## get_annotations

Get all dev-mode annotations in the current document or on a specific node.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` |  | Optional node ID to filter annotations, colon format e.g. '4029:12345' |

## search_nodes

Find existing nodes by name BEFORE creating new ones — reuse beats rebuild. Case-insensitive substring match over the current page (or a parentId subtree), optional type filter (e.g. COMPONENT, FRAME, TEXT); returns id/name/type/geometry for up to `limit` (default 30) matches. If a suitable component or frame already exists, reuse or instance it instead of rebuilding from scratch.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `query` | required | Case-insensitive name substring to search for, e.g. 'Button/Primary' |
| `type` |  | Optional node type filter e.g. 'COMPONENT', 'FRAME', 'TEXT' |
| `parentId` |  | Optional subtree root node ID; default searches the whole current page |
| `limit` |  | Maximum matches to return (default 30) |

## apply_style

Bind an existing named style to nodes instead of hardcoding values: paint styles → fills, text styles → TEXT nodes, effect styles, grid styles → frames. `styleName` resolves case-insensitively (exact name, then unique prefix); ambiguous names error listing the matches, unknown names error with the 5 closest names. Nodes that cannot take the style are skipped with a per-node reason; the rest get the style id bound, so later style edits propagate. Call get_styles first to see what exists.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | Node IDs to bind the style to, colon format |
| `styleType` |  | Kind of style to bind (default paint) (paint, text, effect, grid) |
| `styleName` | required | Style name, case-insensitive exact or unique prefix e.g. 'Primary/Button' |

## apply_variable

Bind a color variable (design token) to fills[0] of nodes instead of hardcoding hex values. `variableName` resolves across all local collections (exact name, then unique prefix; ambiguous or unknown names error). Needs a SOLID fill in fills[0] — unsuitable nodes are skipped with a per-node reason. Use get_variable_defs to list tokens, then prefer this over hand-written fills whenever a matching color token exists.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | Node IDs to bind the variable to, colon format |
| `variableName` | required | Color variable name, case-insensitive exact or unique prefix e.g. 'brand/primary' |
| `field` |  | Paint field to bind (only 'color' is supported for now) (color) |

## annotate_finding

Attach a QA finding as a dev-mode annotation on the exact node, so humans see the problem in Dev Mode right where it lives. Severity blocker|major|minor|nit (default minor). Idempotent: re-annotating a node replaces this tool's previous '**QA' note on it and leaves every other annotation untouched; finds or creates a red 'QA' category.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Node ID to annotate, colon format |
| `message` | required | Finding description in plain English, e.g. 'label off the 8px grid by 3px' |
| `severity` |  | Severity of the finding (default minor) (blocker, major, minor, nit) |

## get_screenshot

Export a screenshot of selected or specific nodes. Returns base64-encoded image data (inline:true returns an image block instead, which a vision model can see).

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` |  | Optional node IDs to export, colon format. If empty, exports current selection. |
| `format` |  | Export format: PNG (default), SVG, JPG, or PDF |
| `scale` |  | Export scale for raster formats (default 2) |
| `inline` |  | NEW: return the first export as an MCP image block |

## export_code

Export a Figma subtree as HTML+Tailwind (default), React+Tailwind JSX, or JSON AST. Auto-layout maps to flex utilities (gap/padding/justify/items), absolute frames to positioned divs, text styles to type utilities. Use for Figma→code migration, then map utilities to the target project's tokens. See also figma_to_code (FigmaToCode: HTML/Tailwind/Flutter/SwiftUI/Compose) and visual_diff to check the result.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Root node ID to export, colon format |
| `flavor` |  | Output flavor (html-tailwind, react-tailwind, json) |
| `maxNodes` |  | Maximum nodes to walk before truncating the output (default 2000) |

## save_screenshots

Export screenshots for multiple nodes and save them to the local filesystem. Returns metadata only (no base64).

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `items` | required | List of {nodeId, outputPath, format?, scale?} objects |
| `format` |  | Default export format: PNG (default), SVG, JPG, or PDF |
| `scale` |  | Default export scale for raster formats (default 2) |

## capture_review

Screenshot a node to disk AND return its layout context + text inventory + a visual-review checklist in one call — everything a vision agent needs to review a design without extra round-trips. Write findings with annotate_finding, fix with place_node/align_nodes/auto_layout/set_text, then capture_review again to a NEW file and compare before/after.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Node to capture, colon format |
| `outputPath` | required | Relative path for the PNG, inside the working directory, must not already exist (e.g. .figma-shots/review-1.png) |
| `scale` |  | Export scale for the PNG (default 1) |
| `contextDepth` |  | How many levels of surrounding layout to include in the context (default 2) |

## export_visual_review

Export EVERY reviewable frame of EVERY page (or filtered pages) as ready-to-review images in ONE call: enumerates top-level frames (optional nested), exports each at a legibility-preserving auto scale (2x small components, 1x screens, downscale for oversized), tiles frames taller than tileMaxHeight (default 1600 design px, 64px overlap) so text stays readable after model downscaling, writes JPG/PNG under outputDir (relative, must not exist) with deterministic page/frame naming, and returns a manifest (paths + tile counts + review checklist). No base64 reaches your context.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `outputDir` | required | Relative output directory for the review images; must not exist yet |
| `pages` |  | Optional page names/ids to review; default: every page |
| `filter` |  | Optional case-insensitive regex on frame names |
| `includeNested` |  | Also include nested frames one level deep (default: top-level screens only) |
| `scale` |  | Fixed export scale; default 0 = auto |
| `format` |  | JPG (default, quality 88) or PNG |
| `tileMaxHeight` |  | Max tile height in design px (default 1600) |
| `maxFrames` |  | Safety cap, default 200 |

## figma_to_code (new)

Convert nodes with FigmaToCode (bernaferrari/FigmaToCode, the engine of the popular plugin) running in the file: HTML (inline styles, or JSX/styled), Tailwind (JSX or HTML, v4 by default), Flutter, SwiftUI or Jetpack Compose. Often closer to the design than export_code for whole screens; check either with visual_diff. HTML output assumes `*{box-sizing:border-box}` (Tailwind's preflight). Images become placehold.co placeholders unless options.embedImages:true (inlined as data URLs) — use it before visual_diff. Needs the bundle built once with scripts/build-figmatocode.sh.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | Node IDs to convert (usually one frame) |
| `framework` |  | Target (default HTML) (HTML, Tailwind, Flutter, SwiftUI, Compose) |
| `options` |  | FigmaToCode settings overriding the defaults, e.g. {htmlGenerationMode:'jsx'\|'html'\|'styled-components'\|'svelte', tailwindGenerationMode:'jsx'\|'html', useTailwind4:true, roundTailwindValues:true, embedImages:false, embedVectors:false, showLayerNames:false, flutterGenerationMode:'snippet'\|'fullApp'\|'stateless', swiftUIGenerationMode, composeGenerationMode} |
| `outputPath` |  | Optional relative file to write the code to (must not exist) |

## get_css (new)

The CSS Figma's Dev Mode shows for a node (node.getCSSAsync), optionally for its whole subtree: the exact properties Figma derives (sizes, flex, fills, typography, effects). Use it to check or hand-tune generated code.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Node ID, colon format |
| `recursive` |  | Include every descendant (default false) |
| `maxNodes` |  | Cap on nodes (default 300) |

## export_tokens (new)

Export the file's design tokens — local variables (every collection and mode, aliases kept as var() references) plus paint and text styles — as CSS custom properties (:root + [data-theme=mode]), a Tailwind v4 @theme block, W3C DTCG JSON, or raw JSON. The first step of a design→code migration: generated code then maps to these names.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `format` |  | Output format (default css) (css, tailwind, dtcg, json) |
| `mode` |  | Only this mode name/id (default every mode) |
| `outputPath` |  | Optional relative file to write (must not exist) |

## export_assets (new)

Export the assets a subtree needs in code: every image fill (original bytes, deduplicated) and every vector icon (SVG: vector nodes, boolean groups, and frames/instances named icon/logo) into outputDir, with a manifest mapping node → file. Pair with figma_to_code/export_code, whose output references images by node.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Root node ID, colon format |
| `outputDir` | required | Relative output directory (created; files never overwritten) |
| `kinds` |  | Which assets: 'images', 'icons' (default both) |
| `maxAssets` |  | Cap (default 200) |

## visual_diff (new)

Compare a design node with its implementation: exports the node from Figma, renders the implementation (a URL such as your dev server, an HTML string, or a local .html file) in the same browser at the node's size, and diffs them pixel by pixel. Returns the mismatch ratio and writes design.png, implementation.png and diff.png (red = different) to outputDir. Use after figma_to_code/export_code, fix, and re-run until the mismatch is low.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Design node, colon format |
| `url` |  | Implementation URL (http(s):// or file://) |
| `html` |  | Or: an HTML document/fragment to render |
| `htmlFile` |  | Or: a local .html file |
| `selector` |  | Optional CSS selector of the element to capture in the implementation (default: the viewport) |
| `outputDir` | required | Relative directory for design.png / implementation.png / diff.png (must not exist) |
| `threshold` |  | Per-channel tolerance 0-255 (default 32) |
| `reset` |  | For html: prepend box-sizing:border-box and margin:0 (default true) |

## code_to_figma (new)

Rebuild a rendered web page or component in Figma (code → design). Renders the source — a URL such as your dev server, an HTML string, or a local .html file — in the same browser at the given viewport width, reads the DOM with the browser's computed styles, and creates real Figma nodes: frames with solid/gradient/image fills, borders, per-corner radius, shadows, opacity and clipping; flex containers as auto-layout where the browser's positions match Figma's model (else exact absolute positions); rich text with the real font when Figma has it (else Inter, reported), weight, italic, size, line height, letter spacing, alignment and mixed styles; <img>/background images as image fills with their real bytes; inline and .svg images as vector nodes. Colors and text styles that match the file's variables/text styles are bound to them (useTokens). With verify (default) the new frame is exported and diffed against the source render: the mismatch tells how faithful the result is. Selects and zooms to the new frame.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `url` |  | Source URL (http(s):// or file://) |
| `html` |  | Or: an HTML document/fragment |
| `htmlFile` |  | Or: a local .html file |
| `selector` |  | CSS selector of the element to rebuild (default: the whole page body) |
| `width` |  | Viewport width in px (default 1440; e.g. 390 for mobile) |
| `height` |  | Viewport height in px (default 900) |
| `name` |  | Name of the new root frame (default: the page title or element) |
| `parentId` |  | Optional parent node in Figma; default: the current page, to the right of existing content |
| `position` |  | Optional position (page coordinates, or parent-local with parentId) |
| `autoLayout` |  | 'auto' (default): flex → auto-layout when it reproduces the layout exactly; 'off': absolute positions only (auto, off) |
| `useTokens` |  | Bind matching colors to local color variables and texts to text styles (default true) |
| `maxNodes` |  | Cap on DOM elements read (default 1500) |
| `waitMs` |  | Extra settle time after load for fonts/animations (default 1000) |
| `verify` |  | Diff the new frame against the source render (default true) |
| `outputDir` |  | Optional relative directory for source.png / figma.png / diff.png of the verification (must not exist) |
| `beforeCapture` |  | Optional JS snippet evaluated in the source page right before DOM capture |
| `skipSvgMarkup` |  | Optional regex matched against SVG data-name to omit XML markup while keeping computed color |
| `reuseTab` |  | Reuse a single background capture tab across calls (default true) |
| `reuseDocument` |  | Swap document.body in place when consecutive local HTML files share an identical <head> (default true) |
| `captureOnly` |  | Return the captured DOM IR without building in Figma (default false) |
| `postCode` |  | Optional async JS function body (figma, root, extras) run inside Figma in the same call after building |
| `removeId` |  | Optional existing node ID to remove inside Figma in the same call after building |
| `refreshTokens` |  | Force refresh of cached local variables and text styles before building (default false) |

## code_to_figma_batch (new)

Pipelined batch code_to_figma: captures the next batch of screens in a reusable capture tab while Figma builds the current batch, avoiding per-frame open/close and round-trip overhead. Supports optional postCode (runs per built frame) or buildCode (custom Figma batch builder receiving (figma, items, extras)).

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `items` | required | Array of {url?\|html?\|htmlFile?, selector?, width?, height?, name?, parentId?, position?, removeId?, meta?, autoLayout?, useTokens?, maxNodes?, waitMs?, beforeCapture?, skipSvgMarkup?, reuseDocument?} |
| `batchSize` |  | Frames sent per Figma call (default 4) |
| `selector` |  | Default CSS selector |
| `autoLayout` |  | Default autoLayout ('auto' or 'off') (auto, off) |
| `useTokens` |  | Default useTokens (default true) |
| `maxNodes` |  | Default maxNodes (default 1500) |
| `waitMs` |  | Default waitMs (default 0) |
| `beforeCapture` |  | Default JS snippet evaluated in the source page before capture |
| `skipSvgMarkup` |  | Default regex on SVG data-name to omit XML markup |
| `reuseDocument` |  | Swap document.body in place for identical local HTML <head> (default true) |
| `postCode` |  | Optional async JS body (figma, root, item, extras) run per built frame |
| `buildCode` |  | Optional custom async JS body (figma, items, extras) that builds a whole batch in Figma |
| `refreshTokens` |  | Refresh cached local variables/styles on the first batch (default false) |

## set_text

Set the text and typography of an existing TEXT node: characters, fontSize, fontName, textAlignHorizontal, textAutoResize. Loads every font the node currently uses (plus the fontName override) before writing, and applies font/style before characters. Safer than execute_code for text edits.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | TEXT node ID in colon format |
| `characters` |  | Replacement text |
| `fontSize` |  | Font size in px |
| `fontName` |  | Font override {family, style} |
| `textAlignHorizontal` |  | Horizontal text alignment (LEFT, CENTER, RIGHT, JUSTIFIED) |
| `textAutoResize` |  | Auto-resize behaviour (NONE, WIDTH_AND_HEIGHT, HEIGHT, TRUNCATE) |

## place_node

Move and/or reparent a node. `position` is in ABSOLUTE page coordinates and is converted to the parent's local space via the parent's absoluteTransform (never naive subtraction), then snapped to an 8px grid by default; `relative` is already parent-local. Do NOT set x/y on children of auto-layout parents — Figma silently ignores it; this tool detects auto-layout and uses child order (`after`) plus parent alignment instead, reporting mode 'auto-layout'. Refuses nodes inside instances (edit the main component).

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Node ID to place |
| `parentId` |  | Optional target parent node ID |
| `position` |  | Absolute page coordinates {x, y} |
| `relative` |  | Parent-local coordinates {x, y} |
| `after` |  | Sibling node ID to insert after |
| `align` |  | Align within the parent (left, hcenter, right, top, vcenter, bottom) |
| `snap` |  | Snap grid in px (default 8; <= 0 disables) |

## align_nodes

Align several nodes to a shared reference box: the union of the nodes' absolute bounding boxes, or a `relativeTo` node. Nodes inside auto-layout parents, under rotated ancestors or inside instances are skipped with per-node errors; the others still apply.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | Node IDs to align |
| `mode` | required | Alignment mode (left, hcenter, right, top, vcenter, bottom) |
| `relativeTo` |  | 'selection' (default) or a node ID to align against |

## distribute_nodes

Distribute nodes along an axis: with `spacing`, fixed gaps from the first node; without it, equal gaps across the current span. Same guards as align_nodes.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | Node IDs to distribute (at least 2) |
| `axis` | required | Axis (horizontal, vertical) |
| `spacing` |  | Fixed gap in px |

## auto_layout

Stack nodes into auto layout in visual order: either reparent `nodeIds` into a new frame at their absolute union, or convert an existing `frameId` and reorder its children. Sets direction, spacing, padding and hug sizing. Afterwards do not set x/y on the children — use place_node order/`after`.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` |  | Nodes to stack |
| `frameId` |  | Existing frame to convert |
| `direction` | required | Stack direction (horizontal, vertical) |
| `spacing` |  | Gap in px (default 24) |
| `padding` |  | Padding: a number or {top,right,bottom,left} (default 24) |
| `hug` |  | Which axes hug (default none) (none, horizontal, vertical, both) |

## build_from_spec

Build a whole section in ONE call from a JSON spec (nested auto-layout frames, texts, fills). Prefer this over repeated execute_code for new UI. Grammar — auto node: {type:'auto', dir:'h'|'v', gap?, pad?: 16|{t,r,b,l}, align?: {main?: 'start'|'center'|'end'|'space-between', counter?: 'start'|'center'|'end'}, hug?: {w?, h?}}; other nodes: {type:'frame'|'text'|'rectangle'|'ellipse'}; common keys: name?, w?, h?, x?, y?, fill? ('#hex' or 'style:<name>'), radius?, stroke?, strokeWeight?, opacity?, children?. text adds text:{chars (required), size?, weight?: 'regular'|'medium'|'semibold'|'bold', align?, color?, lineHeight?}. spec = one node or an array.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `spec` | required | Declarative node tree: one node object or an array |
| `parentId` |  | Optional parent node ID |
| `position` |  | Absolute page coordinates of the root (default {0,0}) |
| `name` |  | Root node name |
| `snap` |  | Snap grid (default 8) |
| `maxNodes` |  | Cap on nodes created (default 500) |

## update_nodes (new)

Edit common properties of many nodes in one call without writing JS: name, visible, opacity, width/height (resize), fill/stroke ('#hex' or 'none'), strokeWeight, cornerRadius, layoutSizingHorizontal/Vertical (FIXED|HUG|FILL). Per-node results; one failure does not stop the rest. Position: use place_node.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `updates` | required | List of {id, name?, visible?, opacity?, width?, height?, fill?, stroke?, strokeWeight?, cornerRadius?, layoutSizingHorizontal?, layoutSizingVertical?} |

## delete_nodes (new)

Delete nodes by id (never pages). Returns what was removed.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | Node IDs to delete |

## duplicate_nodes (new)

Duplicate nodes (same parent), optionally offset by {x, y}. Returns the new ids.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeIds` | required | Node IDs to duplicate |
| `offset` |  | Offset of each copy in px |

## create_component (new)

Turn a frame/group into a main component (keeps it in place). Returns its id and key.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Node to convert |
| `name` |  | Optional component name |

## create_instance (new)

Place an instance of a local component (componentId; a component set uses its default variant) or a library component (componentKey), optionally inside parentId at a parent-local position and with variant/property values.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `componentId` |  | Local component or component set id |
| `componentKey` |  | Or: a published library component key |
| `parentId` |  | Optional parent |
| `position` |  | Parent-local {x, y} |
| `properties` |  | Component properties, e.g. {Size:'Large', 'Label#12:0':'Buy'} |

## set_instance_properties (new)

Set variant and component properties of an instance (e.g. {State:'Hover', 'Label#12:0':'Save'}) and return the resulting values. Pass {} to just read them.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Instance node id |
| `properties` |  | Property values |

## execute_code

Run JavaScript against the Figma Plugin API in the open file and return its result. The code is the body of an async function with `figma` in scope: use `await`, and `return` a JSON-serialisable value. Helpers in scope: snap(v, g=8), round2(v), boundsOf(n), loadFonts(...nodes), layoutInfo(f). Every response carries a changed manifest (created/removed nodes); on error it names the failing user-code line. Set rollback=true to delete the nodes a failed run created. Load fonts before editing text; use figma.getNodeByIdAsync and page.loadAsync().

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `code` | required | Async function body |
| `rollback` |  | On error, delete every node the run created (best effort) |
| `timeout_ms` |  | Per-call timeout in ms (default 30000, max 300000) |
| `trackChanges` |  | Track created/removed nodes on the current page (default true; set false to skip the full-page scan on large files) |

## validate_layout

Lint a subtree for the classic AI layout mistakes: overlapping siblings, children outside parent bounds, inconsistent gaps, off-grid values, auto-layout overflow. Run after every write batch.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `nodeId` | required | Root node ID to validate |
| `grid` |  | Grid size in px (default 8) |
| `checks` |  | Subset: overlap, outOfBounds, spacing, grid, hug (default all) |

## browser_screenshot (new)

Screenshot of the Figma editor tab itself (canvas + UI), returned as an image block — what a person would see. For a node's own pixels use get_screenshot.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `path` |  | Optional relative PNG path to also write |

## browser_eval (new)

Evaluate a JavaScript expression in the Figma tab's page (promises awaited; `figma` is the page's plugin API object). Prefer execute_code for document edits.

| argument | | description |
| --- | --- | --- |
| `file` |  | Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file. |
| `expression` | required | JS expression |
| `timeout_ms` |  | Timeout (default 30000) |

## slim_cli (new)

Run any slimium command on the Figma browser's session, e.g. ['tabs'], ['--tab', ID, 'snapshot'], ['console', '--level', 'error'].

| argument | | description |
| --- | --- | --- |
| `argv` | required | slimium argv (no session flag) |

