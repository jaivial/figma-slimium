// Tool definitions: the 32 figma-fork tools (same names, arguments and plugin requests) plus the
// figma-slimium additions. Each tool: { name, description, props, required, run(args, ctx) }.
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve, relative, isAbsolute, extname } from "node:path";
import { tmpdir, homedir } from "node:os";

// ── helpers ─────────────────────────────────────────────────────────────────
const S = (description, extra = {}) => ({ type: "string", description, ...extra });
const N = (description) => ({ type: "number", description });
const B = (description) => ({ type: "boolean", description });
const A = (description, items = { type: "string" }) => ({ type: "array", items, description });
const O = (description, properties) => ({ type: "object", description, ...(properties ? { properties } : {}) });
const XY = (what) => O(what, { x: N("x"), y: N("y") });
const FILE = S("Optional target Figma file: tab id (from list_files, e.g. '3A9F01C2') or file name / unique part of it. Default: the file chosen with select_file, else the only open file.");

const pick = (args, ...names) => {
  const out = {};
  for (const n of names) if (args[n] !== undefined && args[n] !== null) out[n] = args[n];
  return out;
};
const need = (args, ...names) => {
  for (const n of names) {
    const v = args[n];
    if (v === undefined || v === null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length)) throw new Error(n + " is required");
  }
};
/** A path for writing: relative to the working directory, inside it, never over an existing file. */
function outPath(p, { allowExisting = false } = {}) {
  if (!p || !String(p).trim()) throw new Error("output path is required");
  const cwd = process.cwd();
  const full = isAbsolute(p) ? p : resolve(cwd, p);
  const rel = relative(cwd, full);
  if (!isAbsolute(p) && (rel.startsWith("..") || isAbsolute(rel))) throw new Error("output path must be inside the working directory: " + cwd);
  if (!allowExisting && existsSync(full)) throw new Error("already exists: " + full);
  return full;
}
function writeB64(b64, full) {
  mkdirSync(dirname(full), { recursive: true });
  const buf = Buffer.from(b64, "base64");
  writeFileSync(full, buf, { flag: "wx" });
  return buf.length;
}
const FORMATS = { ".png": "PNG", ".svg": "SVG", ".jpg": "JPG", ".jpeg": "JPG", ".pdf": "PDF" };
const sanitize = (s) => String(s).normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "frame";

const CHECKLIST = [
  "baseline alignment across sibling texts",
  "consistent gaps (multiples of the grid)",
  "content overflowing any frame",
  "truncated/overlapping text",
  "visual hierarchy (sizes descend sensibly)",
  "color contrast for text on fills (WCAG AA)",
  "elements off the 8px grid",
  "optical centering of labels in buttons",
  "consistent corner radii",
  "empty/dead spacing",
];

// Crop/convert an image inside the page (canvas): no image library on the Node side.
const cropScript = (b64, y0, y1, format, quality) => `(async () => {
  const img = new Image(); img.src = "data:image/png;base64,${b64}"; await img.decode();
  const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = ${y1} - ${y0};
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, 0, -${y0});
  return c.toDataURL(${JSON.stringify(format === "PNG" ? "image/png" : "image/jpeg")}, ${quality / 100}).split(",")[1];
})()`;

async function exportOne(ctx, file, nodeId, format, scale) {
  const params = { format: format || "PNG" };
  if (scale > 0) params.scale = scale;
  const data = await ctx.files.plugin(file, "get_screenshot", [nodeId], params, 120000);
  const e = data && data.exports && data.exports[0];
  if (!e || !e.base64) throw new Error("no export returned for " + nodeId);
  return e;
}

function autoScale(w, h) {
  let s = w < 800 ? 2 : w <= 2400 ? 1 : Math.max(0.25, 1600 / w);
  if (w * h * s > 9e6) s = Math.max(0.25, 9e6 / (w * h));
  return s;
}

// Pixel diff in the page: returns mismatch ratio and a diff PNG.
const diffScript = (aB64, bB64, threshold) => `(async () => {
  const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const a = await load("data:image/png;base64,${aB64}"), b = await load("data:image/png;base64,${bB64}");
  const w = Math.max(a.naturalWidth, b.naturalWidth), h = Math.max(a.naturalHeight, b.naturalHeight);
  const px = (img) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h); };
  const A = px(a).data, Bd = px(b).data;
  const out = document.createElement("canvas"); out.width = w; out.height = h; const ox = out.getContext("2d");
  const od = ox.createImageData(w, h); let diff = 0;
  for (let i = 0; i < A.length; i += 4) {
    const d = Math.max(Math.abs(A[i] - Bd[i]), Math.abs(A[i + 1] - Bd[i + 1]), Math.abs(A[i + 2] - Bd[i + 2]));
    const g = (A[i] * 0.3 + A[i + 1] * 0.59 + A[i + 2] * 0.11);
    if (d > ${threshold}) { diff++; od.data[i] = 255; od.data[i + 1] = 0; od.data[i + 2] = 60; od.data[i + 3] = 255; }
    else { od.data[i] = od.data[i + 1] = od.data[i + 2] = 255 - (255 - g) * 0.25; od.data[i + 3] = 255; }
  }
  ox.putImageData(od, 0, 0);
  return { width: w, height: h, designSize: [a.naturalWidth, a.naturalHeight], implSize: [b.naturalWidth, b.naturalHeight],
           diffPixels: diff, mismatch: diff / (w * h), diffPng: out.toDataURL("image/png").split(",")[1] };
})()`;

function f2cBundlePath() {
  return process.env.FIGMA_TO_CODE_JS || join(homedir(), ".cache", "figma-slimium", "figmatocode.js");
}

// A plugin tool whose arguments map straight onto the request.
const plug = (type, map) => async (args, ctx) => {
  const { nodeIds, params } = map ? map(args) : {};
  return ctx.files.plugin(args.file, type, nodeIds, params);
};

// ── tools ───────────────────────────────────────────────────────────────────
export const TOOLS = [
  // Files (tabs of the slimium session)
  {
    name: "list_files",
    description: "List the Figma files open in the browser (one tab each): tab id, file name, current page, URL. Also says which one this session selected.",
    props: {},
    run: async (_a, ctx) => ({ files: await ctx.files.list(), selected: ctx.files.selected }),
  },
  {
    name: "select_file",
    description: "Choose the Figma file this session works on: every later call without `file` goes there. Pass a tab id (from list_files) or a file name / unique part of it; empty clears the choice. Use it before writing when more than one file is open, so you never edit someone else's file.",
    props: { file: S("Tab id or file name; empty string clears the selection") },
    run: async (a, ctx) => {
      if (!a.file) { ctx.files.selected = ""; return { selected: "" }; }
      const tab = await ctx.files.resolve(a.file);
      const metadata = await ctx.files.plugin(tab, "get_metadata");
      ctx.files.selected = tab;
      return { selected: tab.slice(0, 8), metadata };
    },
  },
  {
    name: "open_file",
    description: "NEW. Open a Figma file in the browser by URL (https://www.figma.com/design/KEY/...) or file key, wait for the editor, and select it. Figma tools then work on it — no plugin to run by hand.",
    props: { url: S("figma.com/design URL or the file key"), select: B("Select it for later calls (default true)") },
    required: ["url"],
    run: async (a, ctx) => {
      const url = /^https?:\/\//.test(a.url) ? a.url : "https://www.figma.com/design/" + a.url.trim();
      if (!/figma\.com\/(design|file|board|proto)\//.test(url)) throw new Error("not a figma.com file URL: " + url);
      const tab = await ctx.files.openTab(url);
      if (!tab) throw new Error("the browser did not report the new tab");
      await ctx.files.install(tab, 90000);
      if (a.select !== false) ctx.files.selected = tab;
      const metadata = await ctx.files.plugin(tab, "get_metadata");
      return { id: tab.slice(0, 8), tab, selected: a.select !== false, metadata };
    },
  },
  {
    name: "close_file",
    description: "NEW. Close the tab of an open Figma file (unsaved work is saved by Figma continuously).",
    props: { file: FILE },
    run: async (a, ctx) => {
      const tab = await ctx.files.resolve(a.file);
      await ctx.slim.tool("close", { id: tab });
      if (ctx.files.selected === tab) ctx.files.selected = "";
      return { closed: tab.slice(0, 8) };
    },
  },

  // Document & selection
  { name: "get_document", description: "Get the current Figma page document tree", props: { file: FILE }, run: plug("get_document") },
  { name: "get_metadata", description: "Get metadata about the current Figma document: file name, pages, current page", props: { file: FILE }, run: plug("get_metadata") },
  { name: "get_selection", description: "Get the currently selected nodes in Figma", props: { file: FILE }, run: plug("get_selection") },
  {
    name: "set_page",
    description: "NEW. Switch the current page by name, id, or unique part of the name. Page-scoped tools (get_document, search_nodes, build_from_spec...) then work on it.",
    props: { file: FILE, page: S("Page name, id, or unique part of the name") },
    required: ["page"],
    run: async (a, ctx) => ctx.files.extra(a.file, "setPage", [a.page]),
  },
  {
    name: "select_nodes",
    description: "NEW. Set the selection to these nodes (switching to their page) and optionally zoom the viewport to them. Useful before figma_to_code or a browser_screenshot of the canvas.",
    props: { file: FILE, nodeIds: A("Node IDs, colon format"), zoom: B("Scroll and zoom the viewport to them (default true)") },
    required: ["nodeIds"],
    run: async (a, ctx) => ctx.files.extra(a.file, "select", [a.nodeIds, a.zoom !== false]),
  },
  {
    name: "get_node",
    description: "Get a specific Figma node by ID. Must use colon format e.g. '4029:12345', never hyphens.",
    props: { file: FILE, nodeId: S("Node ID in colon format e.g. '4029:12345'") }, required: ["nodeId"],
    run: plug("get_node", (a) => ({ nodeIds: [a.nodeId] })),
  },
  {
    name: "get_nodes_info",
    description: "Get detailed information about multiple Figma nodes by ID in a single call.",
    props: { file: FILE, nodeIds: A("List of node IDs in colon format e.g. ['4029:12345', '4029:67890']") }, required: ["nodeIds"],
    run: plug("get_nodes_info", (a) => ({ nodeIds: a.nodeIds })),
  },
  {
    name: "get_design_context",
    description: "Get a depth-limited tree of the current selection or page. More token-efficient than get_document for large files.",
    props: { file: FILE, depth: N("How many levels deep to traverse (default 2)") },
    run: plug("get_design_context", (a) => ({ params: a.depth > 0 ? { depth: a.depth } : {} })),
  },
  {
    name: "get_layout_context",
    description: "Everything needed to place/align inside or next to a node WITHOUT guessing: parent layout mode (auto-layout vs absolute), sibling geometry, free space, page grid, and explicit hints. Call this BEFORE moving/creating nodes near existing content — the #1 cause of misplaced frames is ignoring the parent's auto-layout.",
    props: { file: FILE, nodeId: S("Node ID, colon format e.g. '4029:12345' or instance 'I80:165050;80:162650'") }, required: ["nodeId"],
    run: plug("get_layout_context", (a) => ({ params: { nodeId: a.nodeId } })),
  },
  {
    name: "scan_text_nodes",
    description: "Scan all TEXT nodes in a subtree. Useful for extracting all copy from a component or frame.",
    props: { file: FILE, nodeId: S("Root node ID to scan from, colon format e.g. '4029:12345'") }, required: ["nodeId"],
    run: plug("scan_text_nodes", (a) => ({ params: { nodeId: a.nodeId } })),
  },
  {
    name: "scan_nodes_by_types",
    description: "Find all nodes matching specific types (e.g. FRAME, COMPONENT, INSTANCE) within a subtree.",
    props: { file: FILE, nodeId: S("Root node ID to scan from, colon format e.g. '4029:12345'"), types: A("Node types to find e.g. ['FRAME', 'COMPONENT', 'INSTANCE']") },
    required: ["nodeId", "types"],
    run: plug("scan_nodes_by_types", (a) => ({ params: { nodeId: a.nodeId, types: a.types } })),
  },

  // Styles & variables
  { name: "get_styles", description: "Get all local styles in the document: paint, text, effect, and grid styles", props: { file: FILE }, run: plug("get_styles") },
  { name: "get_variable_defs", description: "Get all local variable definitions: collections, modes, and values. Variables are Figma's design token system.", props: { file: FILE }, run: plug("get_variable_defs") },
  { name: "get_local_components", description: "Get all components defined in the current Figma file.", props: { file: FILE }, run: plug("get_local_components") },
  {
    name: "get_annotations",
    description: "Get all dev-mode annotations in the current document or on a specific node.",
    props: { file: FILE, nodeId: S("Optional node ID to filter annotations, colon format e.g. '4029:12345'") },
    run: plug("get_annotations", (a) => ({ params: a.nodeId ? { nodeId: a.nodeId } : {} })),
  },
  {
    name: "search_nodes",
    description: "Find existing nodes by name BEFORE creating new ones — reuse beats rebuild. Case-insensitive substring match over the current page (or a parentId subtree), optional type filter (e.g. COMPONENT, FRAME, TEXT); returns id/name/type/geometry for up to `limit` (default 30) matches. If a suitable component or frame already exists, reuse or instance it instead of rebuilding from scratch.",
    props: { file: FILE, query: S("Case-insensitive name substring to search for, e.g. 'Button/Primary'"), type: S("Optional node type filter e.g. 'COMPONENT', 'FRAME', 'TEXT'"), parentId: S("Optional subtree root node ID; default searches the whole current page"), limit: N("Maximum matches to return (default 30)") },
    required: ["query"],
    run: plug("search_nodes", (a) => ({ params: pick(a, "query", "type", "parentId", "limit") })),
  },
  {
    name: "apply_style",
    description: "Bind an existing named style to nodes instead of hardcoding values: paint styles → fills, text styles → TEXT nodes, effect styles, grid styles → frames. `styleName` resolves case-insensitively (exact name, then unique prefix); ambiguous names error listing the matches, unknown names error with the 5 closest names. Nodes that cannot take the style are skipped with a per-node reason; the rest get the style id bound, so later style edits propagate. Call get_styles first to see what exists.",
    props: { file: FILE, nodeIds: A("Node IDs to bind the style to, colon format"), styleType: S("Kind of style to bind (default paint)", { enum: ["paint", "text", "effect", "grid"] }), styleName: S("Style name, case-insensitive exact or unique prefix e.g. 'Primary/Button'") },
    required: ["nodeIds", "styleName"],
    run: plug("apply_style", (a) => ({ nodeIds: a.nodeIds, params: pick(a, "styleType", "styleName") })),
  },
  {
    name: "apply_variable",
    description: "Bind a color variable (design token) to fills[0] of nodes instead of hardcoding hex values. `variableName` resolves across all local collections (exact name, then unique prefix; ambiguous or unknown names error). Needs a SOLID fill in fills[0] — unsuitable nodes are skipped with a per-node reason. Use get_variable_defs to list tokens, then prefer this over hand-written fills whenever a matching color token exists.",
    props: { file: FILE, nodeIds: A("Node IDs to bind the variable to, colon format"), variableName: S("Color variable name, case-insensitive exact or unique prefix e.g. 'brand/primary'"), field: S("Paint field to bind (only 'color' is supported for now)", { enum: ["color"] }) },
    required: ["nodeIds", "variableName"],
    run: plug("apply_variable", (a) => ({ nodeIds: a.nodeIds, params: pick(a, "variableName", "field") })),
  },
  {
    name: "annotate_finding",
    description: "Attach a QA finding as a dev-mode annotation on the exact node, so humans see the problem in Dev Mode right where it lives. Severity blocker|major|minor|nit (default minor). Idempotent: re-annotating a node replaces this tool's previous '**QA' note on it and leaves every other annotation untouched; finds or creates a red 'QA' category.",
    props: { file: FILE, nodeId: S("Node ID to annotate, colon format"), message: S("Finding description in plain English, e.g. 'label off the 8px grid by 3px'"), severity: S("Severity of the finding (default minor)", { enum: ["blocker", "major", "minor", "nit"] }) },
    required: ["nodeId", "message"],
    run: plug("annotate_finding", (a) => ({ params: pick(a, "nodeId", "message", "severity") })),
  },

  // Export
  {
    name: "get_screenshot",
    description: "Export a screenshot of selected or specific nodes. Returns base64-encoded image data (inline:true returns an image block instead, which a vision model can see).",
    props: { file: FILE, nodeIds: A("Optional node IDs to export, colon format. If empty, exports current selection."), format: S("Export format: PNG (default), SVG, JPG, or PDF"), scale: N("Export scale for raster formats (default 2)"), inline: B("NEW: return the first export as an MCP image block") },
    run: async (a, ctx) => {
      const data = await ctx.files.plugin(a.file, "get_screenshot", a.nodeIds || [], pick(a, "format", "scale"), 120000);
      if (a.inline && data && data.exports && data.exports[0]) {
        const e = data.exports[0];
        const fmt = (a.format || "PNG").toUpperCase();
        if (fmt === "PNG" || fmt === "JPG") return { __image: { type: "image", data: e.base64, mimeType: fmt === "PNG" ? "image/png" : "image/jpeg" }, text: { nodeId: e.nodeId, nodeName: e.nodeName, width: e.width, height: e.height } };
      }
      return data;
    },
  },
  {
    name: "export_code",
    description: "Export a Figma subtree as HTML+Tailwind (default), React+Tailwind JSX, or JSON AST. Auto-layout maps to flex utilities (gap/padding/justify/items), absolute frames to positioned divs, text styles to type utilities. Use for Figma→code migration, then map utilities to the target project's tokens. See also figma_to_code (FigmaToCode: HTML/Tailwind/Flutter/SwiftUI/Compose) and visual_diff to check the result.",
    props: { file: FILE, nodeId: S("Root node ID to export, colon format"), flavor: S("Output flavor", { enum: ["html-tailwind", "react-tailwind", "json"] }), maxNodes: N("Maximum nodes to walk before truncating the output (default 2000)") },
    required: ["nodeId"],
    run: plug("export_code", (a) => ({ params: pick(a, "nodeId", "flavor", "maxNodes") })),
  },
  {
    name: "save_screenshots",
    description: "Export screenshots for multiple nodes and save them to the local filesystem. Returns metadata only (no base64).",
    props: { file: FILE, items: A("List of {nodeId, outputPath, format?, scale?} objects", { type: "object" }), format: S("Default export format: PNG (default), SVG, JPG, or PDF"), scale: N("Default export scale for raster formats (default 2)") },
    required: ["items"],
    run: async (a, ctx) => {
      const results = [];
      for (const [index, it] of (a.items || []).entries()) {
        try {
          const full = outPath(it.outputPath);
          const inferred = FORMATS[extname(full).toLowerCase()];
          const format = (it.format || a.format || inferred || "PNG").toUpperCase();
          if (inferred && inferred !== format) throw new Error("format " + format + " conflicts with file extension " + inferred);
          const e = await exportOne(ctx, a.file, it.nodeId, format, it.scale || a.scale);
          results.push({ index, nodeId: e.nodeId, nodeName: e.nodeName, outputPath: full, format, width: e.width, height: e.height, bytesWritten: writeB64(e.base64, full), success: true });
        } catch (err) {
          results.push({ index, nodeId: it && it.nodeId, outputPath: it && it.outputPath, success: false, error: err.message });
        }
      }
      const failed = results.filter((r) => !r.success).length;
      return { total: results.length, succeeded: results.length - failed, failed, hasErrors: failed > 0, results };
    },
  },
  {
    name: "capture_review",
    description: "Screenshot a node to disk AND return its layout context + text inventory + a visual-review checklist in one call — everything a vision agent needs to review a design without extra round-trips. Write findings with annotate_finding, fix with place_node/align_nodes/auto_layout/set_text, then capture_review again to a NEW file and compare before/after.",
    props: { file: FILE, nodeId: S("Node to capture, colon format"), outputPath: S("Relative path for the PNG, inside the working directory, must not already exist (e.g. .figma-shots/review-1.png)"), scale: N("Export scale for the PNG (default 1)"), contextDepth: N("How many levels of surrounding layout to include in the context (default 2)") },
    required: ["nodeId", "outputPath"],
    run: async (a, ctx) => {
      if (isAbsolute(a.outputPath)) throw new Error("outputPath must be relative to the working directory");
      const full = outPath(a.outputPath);
      if (FORMATS[extname(full).toLowerCase()] && FORMATS[extname(full).toLowerCase()] !== "PNG") throw new Error("capture_review always exports PNG");
      const e = await exportOne(ctx, a.file, a.nodeId, "PNG", a.scale || 1);
      writeB64(e.base64, full);
      const lc = await ctx.files.plugin(a.file, "get_layout_context", [], { nodeId: a.nodeId, contextDepth: a.contextDepth || 2 });
      const tx = await ctx.files.plugin(a.file, "scan_text_nodes", [], { nodeId: a.nodeId });
      const textNodes = (tx && tx.textNodes) || [];
      return {
        outputPath: full, width: e.width, height: e.height,
        layoutContext: lc && { layout: lc.layout, parent: lc.parent && { layout: lc.parent.layout }, siblings: (lc.siblings || []).slice(0, 20), hints: lc.hints, grid: lc.grid },
        texts: textNodes.slice(0, 80).map((t) => ({ id: t.id, name: t.name, characters: String(t.characters || "").slice(0, 200), fontSize: t.fontSize })),
        textCount: (tx && tx.count) || textNodes.length,
        checklist: CHECKLIST,
        note: "open outputPath and review against the checklist; annotate findings with annotate_finding, fix with the layout tools, then re-run capture_review to a NEW path and compare",
      };
    },
  },
  {
    name: "export_visual_review",
    description: "Export EVERY reviewable frame of EVERY page (or filtered pages) as ready-to-review images in ONE call: enumerates top-level frames (optional nested), exports each at a legibility-preserving auto scale (2x small components, 1x screens, downscale for oversized), tiles frames taller than tileMaxHeight (default 1600 design px, 64px overlap) so text stays readable after model downscaling, writes JPG/PNG under outputDir (relative, must not exist) with deterministic page/frame naming, and returns a manifest (paths + tile counts + review checklist). No base64 reaches your context.",
    props: { file: FILE, outputDir: S("Relative output directory for the review images; must not exist yet"), pages: A("Optional page names/ids to review; default: every page"), filter: S("Optional case-insensitive regex on frame names"), includeNested: B("Also include nested frames one level deep (default: top-level screens only)"), scale: N("Fixed export scale; default 0 = auto"), format: S("JPG (default, quality 88) or PNG"), tileMaxHeight: N("Max tile height in design px (default 1600)"), maxFrames: N("Safety cap, default 200") },
    required: ["outputDir"],
    run: async (a, ctx) => {
      const root = outPath(a.outputDir);
      const format = (a.format || "JPG").toUpperCase();
      if (format !== "JPG" && format !== "PNG") throw new Error("format must be JPG or PNG");
      if (a.filter) new RegExp(a.filter);
      const tileMax = a.tileMaxHeight || 1600, overlap = 64, maxFrames = a.maxFrames || 200;
      const listed = await ctx.files.plugin(a.file, "list_review_frames", [], { includeNested: !!a.includeNested, ...pick(a, "pages", "filter") }, 120000);
      const tab = await ctx.files.resolve(a.file);
      const frames = []; let total = 0, truncated = false;
      for (const pg of (listed && listed.pages) || []) {
        const dir = join(root, sanitize(pg.pageName));
        for (const [fi, f] of (pg.frames || []).entries()) {
          if (total >= maxFrames) { truncated = true; break; }
          total++;
          const scale = a.scale > 0 ? a.scale : autoScale(f.width, f.height);
          try {
            const e = await exportOne(ctx, tab, f.id, "PNG", scale);
            const base = String(fi + 1).padStart(3, "0") + "-" + sanitize(f.name);
            const h = Math.round(f.height * scale), tilePx = Math.round(tileMax * scale), ovPx = Math.round(overlap * scale);
            const tiles = [];
            const ext = format === "PNG" ? ".png" : ".jpg";
            const n = h <= tilePx ? 1 : Math.ceil((h - ovPx) / (tilePx - ovPx));
            for (let i = 0; i < n; i++) {
              const y0 = i * (tilePx - ovPx), y1 = i === n - 1 ? h : Math.min(h, y0 + tilePx);
              const name = n === 1 ? base + ext : base + "-t" + (i + 1) + "of" + n + ext;
              const data = n === 1 && format === "PNG" ? e.base64 : await ctx.slim.eval(tab, cropScript(e.base64, y0, y1, format, 88), 60000);
              const path = join(dir, name);
              writeB64(data, path);
              tiles.push({ path, height: y1 - y0, tile: i + 1, tiles: n });
            }
            frames.push({ id: f.id, name: f.name, type: f.type, page: pg.pageName, scale, tiles });
          } catch (err) {
            frames.push({ id: f.id, name: f.name, type: f.type, page: pg.pageName, warnings: [err.message] });
          }
        }
        if (truncated) break;
      }
      return { outputDir: a.outputDir, totalFrames: total, pages: ((listed && listed.pages) || []).length, truncated, frames, checklist: CHECKLIST,
        note: "Review every image against the checklist; report issues with annotate_finding (severity), fix with the layout tools, then re-run export_visual_review into a NEW directory and compare." };
    },
  },

  // Design → code (new)
  {
    name: "figma_to_code",
    description: "NEW. Convert nodes with FigmaToCode (bernaferrari/FigmaToCode, the engine of the popular plugin) running in the file: HTML (inline styles, or JSX/styled), Tailwind (JSX or HTML, v4 by default), Flutter, SwiftUI or Jetpack Compose. Often closer to the design than export_code for whole screens; check either with visual_diff. HTML output assumes `*{box-sizing:border-box}` (Tailwind's preflight). Images become placehold.co placeholders unless options.embedImages:true (inlined as data URLs) — use it before visual_diff. Needs the bundle built once with scripts/build-figmatocode.sh.",
    props: {
      file: FILE, nodeIds: A("Node IDs to convert (usually one frame)"),
      framework: S("Target (default HTML)", { enum: ["HTML", "Tailwind", "Flutter", "SwiftUI", "Compose"] }),
      options: O("FigmaToCode settings overriding the defaults, e.g. {htmlGenerationMode:'jsx'|'html'|'styled-components'|'svelte', tailwindGenerationMode:'jsx'|'html', useTailwind4:true, roundTailwindValues:true, embedImages:false, embedVectors:false, showLayerNames:false, flutterGenerationMode:'snippet'|'fullApp'|'stateless', swiftUIGenerationMode, composeGenerationMode}"),
      outputPath: S("Optional relative file to write the code to (must not exist)"),
    },
    required: ["nodeIds"],
    run: async (a, ctx) => {
      const tab = await ctx.files.resolve(a.file);
      const loaded = await ctx.slim.eval(tab, "typeof window.__figmaToCode === 'object'", 10000);
      if (!loaded) {
        const p = f2cBundlePath();
        if (!existsSync(p)) throw new Error("FigmaToCode bundle not found at " + p + " — build it once with scripts/build-figmatocode.sh (GPL-3; built locally, not shipped)");
        await ctx.slim.eval(tab, readFileSync(p, "utf8") + "\n;typeof window.__figmaToCode", 60000);
      }
      const opts = { ...(a.options || {}), framework: a.framework || "HTML" };
      const code = await ctx.slim.eval(tab, `window.__figmaToCode.convert(${JSON.stringify(a.nodeIds)}, ${JSON.stringify(opts)}).then((c) => typeof c === "string" ? c : JSON.stringify(c))`, 180000);
      const out = { framework: opts.framework, length: (code || "").length };
      if (a.outputPath) { const full = outPath(a.outputPath); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, code, { flag: "wx" }); out.outputPath = full; }
      else out.code = code;
      return out;
    },
  },
  {
    name: "get_css",
    description: "NEW. The CSS Figma's Dev Mode shows for a node (node.getCSSAsync), optionally for its whole subtree: the exact properties Figma derives (sizes, flex, fills, typography, effects). Use it to check or hand-tune generated code.",
    props: { file: FILE, nodeId: S("Node ID, colon format"), recursive: B("Include every descendant (default false)"), maxNodes: N("Cap on nodes (default 300)") },
    required: ["nodeId"],
    run: async (a, ctx) => ctx.files.extra(a.file, "css", [a.nodeId, !!a.recursive, a.maxNodes || 300], 120000),
  },
  {
    name: "export_tokens",
    description: "NEW. Export the file's design tokens — local variables (every collection and mode, aliases kept as var() references) plus paint and text styles — as CSS custom properties (:root + [data-theme=mode]), a Tailwind v4 @theme block, W3C DTCG JSON, or raw JSON. The first step of a design→code migration: generated code then maps to these names.",
    props: { file: FILE, format: S("Output format (default css)", { enum: ["css", "tailwind", "dtcg", "json"] }), mode: S("Only this mode name/id (default every mode)"), outputPath: S("Optional relative file to write (must not exist)") },
    run: async (a, ctx) => {
      const r = await ctx.files.extra(a.file, "tokens", [a.format || "css", a.mode || null], 60000);
      if (a.outputPath) {
        const full = outPath(a.outputPath); mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, r.content !== undefined ? r.content : JSON.stringify(r, null, 2), { flag: "wx" });
        return { format: a.format || "css", outputPath: full };
      }
      return r;
    },
  },
  {
    name: "export_assets",
    description: "NEW. Export the assets a subtree needs in code: every image fill (original bytes, deduplicated) and every vector icon (SVG: vector nodes, boolean groups, and frames/instances named icon/logo) into outputDir, with a manifest mapping node → file. Pair with figma_to_code/export_code, whose output references images by node.",
    props: { file: FILE, nodeId: S("Root node ID, colon format"), outputDir: S("Relative output directory (created; files never overwritten)"), kinds: A("Which assets: 'images', 'icons' (default both)"), maxAssets: N("Cap (default 200)") },
    required: ["nodeId", "outputDir"],
    run: async (a, ctx) => {
      const dir = outPath(a.outputDir, { allowExisting: true });
      const r = await ctx.files.extra(a.file, "assets", [a.nodeId, { kinds: a.kinds, maxAssets: a.maxAssets }], 300000);
      const used = new Set(); const files = [];
      for (const it of r.items) {
        let base = sanitize(it.nodeName).toLowerCase(), name = base + "." + it.ext, k = 2;
        while (used.has(name) || existsSync(join(dir, name))) name = base + "-" + k++ + "." + it.ext;
        used.add(name);
        const path = join(dir, it.kind === "icon" ? "icons" : "images", name);
        const bytes = writeB64(it.base64, path);
        files.push({ kind: it.kind, nodeId: it.nodeId, nodeName: it.nodeName, path, bytes, width: it.width, height: it.height });
      }
      return { root: r.root, outputDir: dir, count: files.length, truncated: r.truncated, files };
    },
  },
  {
    name: "visual_diff",
    description: "NEW. Compare a design node with its implementation: exports the node from Figma, renders the implementation (a URL such as your dev server, an HTML string, or a local .html file) in the same browser at the node's size, and diffs them pixel by pixel. Returns the mismatch ratio and writes design.png, implementation.png and diff.png (red = different) to outputDir. Use after figma_to_code/export_code, fix, and re-run until the mismatch is low.",
    props: {
      file: FILE, nodeId: S("Design node, colon format"),
      url: S("Implementation URL (http(s):// or file://)"), html: S("Or: an HTML document/fragment to render"), htmlFile: S("Or: a local .html file"),
      selector: S("Optional CSS selector of the element to capture in the implementation (default: the viewport)"),
      outputDir: S("Relative directory for design.png / implementation.png / diff.png (must not exist)"),
      threshold: N("Per-channel tolerance 0-255 (default 32)"), reset: B("For html: prepend box-sizing:border-box and margin:0 (default true)"),
    },
    required: ["nodeId", "outputDir"],
    run: async (a, ctx) => {
      const dir = outPath(a.outputDir);
      const tab = await ctx.files.resolve(a.file);
      const e = await exportOne(ctx, tab, a.nodeId, "PNG", 1);
      let url = a.url, tmp = null;
      if (!url) {
        let html = a.html;
        if (!html && a.htmlFile) html = readFileSync(resolve(process.cwd(), a.htmlFile), "utf8").replace(/<head>/i, '<head><base href="file://' + dirname(resolve(process.cwd(), a.htmlFile)) + '/">');
        if (!html) throw new Error("pass url, html or htmlFile");
        if (!/<html|<!doctype/i.test(html) || a.reset !== false) {
          const reset = a.reset === false ? "" : "<style>*,*::before,*::after{box-sizing:border-box}html,body{margin:0}</style>";
          html = /<html|<!doctype/i.test(html) ? html.replace(/<head>/i, "<head>" + reset) : "<!doctype html><html><head><meta charset=utf-8>" + reset + "</head><body>" + html + "</body></html>";
        }
        tmp = mkdtempSync(join(tmpdir(), "fsl-diff-"));
        writeFileSync(join(tmp, "impl.html"), html);
        url = "file://" + join(tmp, "impl.html");
      }
      const opened = await ctx.slim.tool("open", { url, background: true, wait: "load" });
      const implTab = opened.id || opened.tab || opened.target;
      try {
        await new Promise((r) => setTimeout(r, 800)); // web fonts
        const shot = join(tmp || mkdtempSync(join(tmpdir(), "fsl-diff-")), "impl.png");
        const sargs = { tab: implTab, path: shot, width: Math.round(e.width), height: Math.round(e.height) };
        if (a.selector) sargs.selector = a.selector;
        await ctx.slim.tool("screenshot", sargs);
        const implB64 = readFileSync(shot).toString("base64");
        const d = await ctx.slim.eval(tab, diffScript(e.base64, implB64, a.threshold || 32), 120000);
        mkdirSync(dir, { recursive: true });
        writeB64(e.base64, join(dir, "design.png"));
        writeB64(implB64, join(dir, "implementation.png"));
        writeB64(d.diffPng, join(dir, "diff.png"));
        rmSync(dirname(shot), { recursive: true, force: true });
        return { nodeId: a.nodeId, mismatch: Math.round(d.mismatch * 10000) / 100 + "%", mismatchRatio: d.mismatch, diffPixels: d.diffPixels, size: [d.width, d.height], designSize: d.designSize, implementationSize: d.implSize,
          files: { design: join(dir, "design.png"), implementation: join(dir, "implementation.png"), diff: join(dir, "diff.png") } };
      } finally {
        await ctx.slim.tool("close", { id: implTab }).catch(() => {});
        if (tmp) rmSync(tmp, { recursive: true, force: true });
      }
    },
  },


  // Code → design (new)
  {
    name: "code_to_figma",
    description: "NEW. Rebuild a rendered web page or component in Figma (code → design). Renders the source — a URL such as your dev server, an HTML string, or a local .html file — in the same browser at the given viewport width, reads the DOM with the browser's computed styles, and creates real Figma nodes: frames with solid/gradient/image fills, borders, per-corner radius, shadows, opacity and clipping; flex containers as auto-layout where the browser's positions match Figma's model (else exact absolute positions); rich text with the real font when Figma has it (else Inter, reported), weight, italic, size, line height, letter spacing, alignment and mixed styles; <img>/background images as image fills with their real bytes; inline and .svg images as vector nodes. Colors and text styles that match the file's variables/text styles are bound to them (useTokens). With verify (default) the new frame is exported and diffed against the source render: the mismatch tells how faithful the result is. Selects and zooms to the new frame.",
    props: {
      file: FILE,
      url: S("Source URL (http(s):// or file://)"), html: S("Or: an HTML document/fragment"), htmlFile: S("Or: a local .html file"),
      selector: S("CSS selector of the element to rebuild (default: the whole page body)"),
      width: N("Viewport width in px (default 1440; e.g. 390 for mobile)"), height: N("Viewport height in px (default 900)"),
      name: S("Name of the new root frame (default: the page title or element)"),
      parentId: S("Optional parent node in Figma; default: the current page, to the right of existing content"),
      position: XY("Optional position (page coordinates, or parent-local with parentId)"),
      autoLayout: S("'auto' (default): flex → auto-layout when it reproduces the layout exactly; 'off': absolute positions only", { enum: ["auto", "off"] }),
      useTokens: B("Bind matching colors to local color variables and texts to text styles (default true)"),
      maxNodes: N("Cap on DOM elements read (default 1500)"),
      waitMs: N("Extra settle time after load for fonts/animations (default 1000)"),
      verify: B("Diff the new frame against the source render (default true)"),
      outputDir: S("Optional relative directory for source.png / figma.png / diff.png of the verification (must not exist)"),
      beforeCapture: S("Optional JS snippet evaluated in the source page right before DOM capture"),
      skipSvgMarkup: S("Optional regex matched against SVG data-name to omit XML markup while keeping computed color"),
      reuseTab: B("Reuse a single background capture tab across calls (default true)"),
      reuseDocument: B("Swap document.body in place when consecutive local HTML files share an identical <head> (default true)"),
      captureOnly: B("Return the captured DOM IR without building in Figma (default false)"),
      postCode: S("Optional async JS function body (figma, root, extras) run inside Figma in the same call after building"),
      removeId: S("Optional existing node ID to remove inside Figma in the same call after building"),
      refreshTokens: B("Force refresh of cached local variables and text styles before building (default false)"),
    },
    run: async (a, ctx) => {
      const width = Math.round(a.width || 1440), height = Math.round(a.height || 900);
      const dir = a.outputDir ? outPath(a.outputDir) : null;
      const figTab = a.captureOnly ? null : await ctx.files.resolve(a.file);
      const { cap, sourceB64 } = await ctx.capture.capture(a);
      if (a.captureOnly) {
        return { tree: cap.tree, images: cap.images, counts: cap.counts, warnings: cap.warnings, rect: cap.rect, title: cap.title, sourceB64 };
      }
      const built = await ctx.files.extra(figTab, "buildFromDom", [cap.tree, cap.images, {
        name: a.name, parentId: a.parentId, position: a.position, useTokens: a.useTokens !== false,
        postCode: a.postCode || null, removeId: a.removeId || null, refreshTokens: !!a.refreshTokens,
      }], 300000);
      const out = { ...built, source: { url: a.url || (a.htmlFile ? a.htmlFile : "html"), width, title: cap.title }, captured: cap.counts };
      if (a.verify !== false && sourceB64) {
        try {
          const e = await exportOne(ctx, figTab, built.rootId, "PNG", 1);
          const d = await ctx.slim.eval(figTab, diffScript(sourceB64, e.base64, 32), 180000);
          out.verify = { mismatch: Math.round(d.mismatch * 10000) / 100 + "%", mismatchRatio: d.mismatch, sourceSize: d.designSize, figmaSize: d.implSize };
          if (dir) {
            mkdirSync(dir, { recursive: true });
            writeB64(sourceB64, join(dir, "source.png")); writeB64(e.base64, join(dir, "figma.png")); writeB64(d.diffPng, join(dir, "diff.png"));
            out.verify.files = { source: join(dir, "source.png"), figma: join(dir, "figma.png"), diff: join(dir, "diff.png") };
          }
        } catch (err) { out.verify = { error: err.message }; }
      }
      return out;
    },
  },
  {
    name: "code_to_figma_batch",
    description: "NEW. Pipelined batch code_to_figma: captures the next batch of screens in a reusable capture tab while Figma builds the current batch, avoiding per-frame open/close and round-trip overhead. Supports optional postCode (runs per built frame) or buildCode (custom Figma batch builder receiving (figma, items, extras)).",
    props: {
      file: FILE,
      items: A("Array of {url?|html?|htmlFile?, selector?, width?, height?, name?, parentId?, position?, removeId?, meta?, autoLayout?, useTokens?, maxNodes?, waitMs?, beforeCapture?, skipSvgMarkup?, reuseDocument?}", { type: "object" }),
      batchSize: N("Frames sent per Figma call (default 4)"),
      selector: S("Default CSS selector"),
      autoLayout: S("Default autoLayout ('auto' or 'off')", { enum: ["auto", "off"] }),
      useTokens: B("Default useTokens (default true)"),
      maxNodes: N("Default maxNodes (default 1500)"),
      waitMs: N("Default waitMs (default 0)"),
      beforeCapture: S("Default JS snippet evaluated in the source page before capture"),
      skipSvgMarkup: S("Default regex on SVG data-name to omit XML markup"),
      reuseDocument: B("Swap document.body in place for identical local HTML <head> (default true)"),
      postCode: S("Optional async JS body (figma, root, item, extras) run per built frame"),
      buildCode: S("Optional custom async JS body (figma, items, extras) that builds a whole batch in Figma"),
      refreshTokens: B("Refresh cached local variables/styles on the first batch (default false)"),
    },
    required: ["items"],
    run: async (a, ctx) => {
      const figTab = await ctx.files.resolve(a.file);
      const batchSize = Math.max(1, Math.min(32, Math.round(a.batchSize || 4)));
      const chunks = [];
      for (let i = 0; i < a.items.length; i += batchSize) chunks.push(a.items.slice(i, i + batchSize));
      const captureChunk = async (chunk) => {
        const out = [];
        for (const it of chunk) {
          const capArgs = {
            url: it.url, html: it.html, htmlFile: it.htmlFile,
            selector: it.selector !== undefined ? it.selector : a.selector,
            width: it.width, height: it.height,
            autoLayout: it.autoLayout || a.autoLayout || "auto",
            maxNodes: it.maxNodes || a.maxNodes || 1500,
            waitMs: it.waitMs !== undefined ? it.waitMs : (a.waitMs !== undefined ? a.waitMs : 0),
            beforeCapture: it.beforeCapture !== undefined ? it.beforeCapture : a.beforeCapture,
            skipSvgMarkup: it.skipSvgMarkup !== undefined ? it.skipSvgMarkup : a.skipSvgMarkup,
            reuseDocument: it.reuseDocument !== undefined ? it.reuseDocument : a.reuseDocument,
            verify: false,
          };
          const t0 = Date.now();
          const { cap } = await ctx.capture.capture(capArgs);
          out.push({
            tree: cap.tree,
            images: cap.images,
            captureMs: Date.now() - t0,
            captured: cap.counts,
            meta: it.meta || null,
            options: {
              name: it.name,
              parentId: it.parentId,
              position: it.position,
              useTokens: it.useTokens !== undefined ? it.useTokens : (a.useTokens !== false),
              removeId: it.removeId || null,
              refreshTokens: false,
            },
          });
        }
        return out;
      };

      const results = [];
      let captured = chunks.length ? await captureChunk(chunks[0]) : [];
      for (let ci = 0; ci < chunks.length; ci++) {
        if (ci === 0 && a.refreshTokens && captured.length) captured[0].options.refreshTokens = true;
        // Observe both failures immediately and finish any in-flight writes before returning.
        const [build, next] = await Promise.allSettled([
          ctx.files.extra(figTab, "buildFromDomBatch", [captured, {
            postCode: a.postCode || null,
            buildCode: a.buildCode || null,
          }], 300000),
          ci + 1 < chunks.length ? captureChunk(chunks[ci + 1]) : [],
        ]);
        if (build.status === "rejected") throw build.reason;
        if (next.status === "rejected") throw next.reason;
        captured = next.value;
        const batchOut = build.value;
        if (Array.isArray(batchOut)) results.push(...batchOut);
        else results.push(batchOut);
      }
      return { count: results.length, results };
    },
  },

  // Layout writes
  {
    name: "set_text",
    description: "Set the text and typography of an existing TEXT node: characters, fontSize, fontName, textAlignHorizontal, textAutoResize. Loads every font the node currently uses (plus the fontName override) before writing, and applies font/style before characters. Safer than execute_code for text edits.",
    props: { file: FILE, nodeId: S("TEXT node ID in colon format"), characters: S("Replacement text"), fontSize: N("Font size in px"), fontName: O("Font override {family, style}", { family: S("Font family e.g. 'Inter'"), style: S("Font style e.g. 'Regular' or 'Bold'") }), textAlignHorizontal: S("Horizontal text alignment", { enum: ["LEFT", "CENTER", "RIGHT", "JUSTIFIED"] }), textAutoResize: S("Auto-resize behaviour", { enum: ["NONE", "WIDTH_AND_HEIGHT", "HEIGHT", "TRUNCATE"] }) },
    required: ["nodeId"],
    run: plug("set_text", (a) => ({ nodeIds: [a.nodeId], params: pick(a, "characters", "fontSize", "fontName", "textAlignHorizontal", "textAutoResize") })),
  },
  {
    name: "place_node",
    description: "Move and/or reparent a node. `position` is in ABSOLUTE page coordinates and is converted to the parent's local space via the parent's absoluteTransform (never naive subtraction), then snapped to an 8px grid by default; `relative` is already parent-local. Do NOT set x/y on children of auto-layout parents — Figma silently ignores it; this tool detects auto-layout and uses child order (`after`) plus parent alignment instead, reporting mode 'auto-layout'. Refuses nodes inside instances (edit the main component).",
    props: { file: FILE, nodeId: S("Node ID to place"), parentId: S("Optional target parent node ID"), position: XY("Absolute page coordinates {x, y}"), relative: XY("Parent-local coordinates {x, y}"), after: S("Sibling node ID to insert after"), align: S("Align within the parent", { enum: ["left", "hcenter", "right", "top", "vcenter", "bottom"] }), snap: N("Snap grid in px (default 8; <= 0 disables)") },
    required: ["nodeId"],
    run: plug("place_node", (a) => ({ nodeIds: [a.nodeId], params: pick(a, "parentId", "position", "relative", "after", "align", "snap") })),
  },
  {
    name: "align_nodes",
    description: "Align several nodes to a shared reference box: the union of the nodes' absolute bounding boxes, or a `relativeTo` node. Nodes inside auto-layout parents, under rotated ancestors or inside instances are skipped with per-node errors; the others still apply.",
    props: { file: FILE, nodeIds: A("Node IDs to align"), mode: S("Alignment mode", { enum: ["left", "hcenter", "right", "top", "vcenter", "bottom"] }), relativeTo: S("'selection' (default) or a node ID to align against") },
    required: ["nodeIds", "mode"],
    run: plug("align_nodes", (a) => ({ nodeIds: a.nodeIds, params: pick(a, "mode", "relativeTo") })),
  },
  {
    name: "distribute_nodes",
    description: "Distribute nodes along an axis: with `spacing`, fixed gaps from the first node; without it, equal gaps across the current span. Same guards as align_nodes.",
    props: { file: FILE, nodeIds: A("Node IDs to distribute (at least 2)"), axis: S("Axis", { enum: ["horizontal", "vertical"] }), spacing: N("Fixed gap in px") },
    required: ["nodeIds", "axis"],
    run: plug("distribute_nodes", (a) => ({ nodeIds: a.nodeIds, params: pick(a, "axis", "spacing") })),
  },
  {
    name: "auto_layout",
    description: "Stack nodes into auto layout in visual order: either reparent `nodeIds` into a new frame at their absolute union, or convert an existing `frameId` and reorder its children. Sets direction, spacing, padding and hug sizing. Afterwards do not set x/y on the children — use place_node order/`after`.",
    props: { file: FILE, nodeIds: A("Nodes to stack"), frameId: S("Existing frame to convert"), direction: S("Stack direction", { enum: ["horizontal", "vertical"] }), spacing: N("Gap in px (default 24)"), padding: { description: "Padding: a number or {top,right,bottom,left} (default 24)" }, hug: S("Which axes hug (default none)", { enum: ["none", "horizontal", "vertical", "both"] }) },
    required: ["direction"],
    run: plug("auto_layout", (a) => ({ nodeIds: a.nodeIds || [], params: pick(a, "frameId", "direction", "spacing", "padding", "hug") })),
  },
  {
    name: "build_from_spec",
    description: "Build a whole section in ONE call from a JSON spec (nested auto-layout frames, texts, fills). Prefer this over repeated execute_code for new UI. Grammar — auto node: {type:'auto', dir:'h'|'v', gap?, pad?: 16|{t,r,b,l}, align?: {main?: 'start'|'center'|'end'|'space-between', counter?: 'start'|'center'|'end'}, hug?: {w?, h?}}; other nodes: {type:'frame'|'text'|'rectangle'|'ellipse'}; common keys: name?, w?, h?, x?, y?, fill? ('#hex' or 'style:<name>'), radius?, stroke?, strokeWeight?, opacity?, children?. text adds text:{chars (required), size?, weight?: 'regular'|'medium'|'semibold'|'bold', align?, color?, lineHeight?}. spec = one node or an array.",
    props: { file: FILE, spec: { description: "Declarative node tree: one node object or an array", oneOf: [{ type: "object" }, { type: "array", items: { type: "object" } }] }, parentId: S("Optional parent node ID"), position: XY("Absolute page coordinates of the root (default {0,0})"), name: S("Root node name"), snap: N("Snap grid (default 8)"), maxNodes: N("Cap on nodes created (default 500)") },
    required: ["spec"],
    run: plug("build_from_spec", (a) => ({ params: pick(a, "spec", "parentId", "position", "name", "snap", "maxNodes") })),
  },
  {
    name: "update_nodes",
    description: "NEW. Edit common properties of many nodes in one call without writing JS: name, visible, opacity, width/height (resize), fill/stroke ('#hex' or 'none'), strokeWeight, cornerRadius, layoutSizingHorizontal/Vertical (FIXED|HUG|FILL). Per-node results; one failure does not stop the rest. Position: use place_node.",
    props: { file: FILE, updates: A("List of {id, name?, visible?, opacity?, width?, height?, fill?, stroke?, strokeWeight?, cornerRadius?, layoutSizingHorizontal?, layoutSizingVertical?}", { type: "object" }) },
    required: ["updates"],
    run: async (a, ctx) => ctx.files.extra(a.file, "update", [a.updates]),
  },
  {
    name: "delete_nodes",
    description: "NEW. Delete nodes by id (never pages). Returns what was removed.",
    props: { file: FILE, nodeIds: A("Node IDs to delete") },
    required: ["nodeIds"],
    run: async (a, ctx) => ctx.files.extra(a.file, "remove", [a.nodeIds]),
  },
  {
    name: "duplicate_nodes",
    description: "NEW. Duplicate nodes (same parent), optionally offset by {x, y}. Returns the new ids.",
    props: { file: FILE, nodeIds: A("Node IDs to duplicate"), offset: XY("Offset of each copy in px") },
    required: ["nodeIds"],
    run: async (a, ctx) => ctx.files.extra(a.file, "duplicate", [a.nodeIds, a.offset || null]),
  },
  {
    name: "create_component",
    description: "NEW. Turn a frame/group into a main component (keeps it in place). Returns its id and key.",
    props: { file: FILE, nodeId: S("Node to convert"), name: S("Optional component name") },
    required: ["nodeId"],
    run: async (a, ctx) => ctx.files.extra(a.file, "createComponent", [a.nodeId, a.name || null]),
  },
  {
    name: "create_instance",
    description: "NEW. Place an instance of a local component (componentId; a component set uses its default variant) or a library component (componentKey), optionally inside parentId at a parent-local position and with variant/property values.",
    props: { file: FILE, componentId: S("Local component or component set id"), componentKey: S("Or: a published library component key"), parentId: S("Optional parent"), position: XY("Parent-local {x, y}"), properties: O("Component properties, e.g. {Size:'Large', 'Label#12:0':'Buy'}") },
    run: async (a, ctx) => {
      if (!a.componentId && !a.componentKey) throw new Error("componentId or componentKey is required");
      return ctx.files.extra(a.file, "createInstance", [pick(a, "componentId", "componentKey", "parentId", "position", "properties")]);
    },
  },
  {
    name: "set_instance_properties",
    description: "NEW. Set variant and component properties of an instance (e.g. {State:'Hover', 'Label#12:0':'Save'}) and return the resulting values. Pass {} to just read them.",
    props: { file: FILE, nodeId: S("Instance node id"), properties: O("Property values") },
    required: ["nodeId"],
    run: async (a, ctx) => ctx.files.extra(a.file, "setInstanceProps", [a.nodeId, a.properties || {}]),
  },

  // Write
  {
    name: "execute_code",
    description: "Run JavaScript against the Figma Plugin API in the open file and return its result. The code is the body of an async function with `figma` in scope: use `await`, and `return` a JSON-serialisable value. Helpers in scope: snap(v, g=8), round2(v), boundsOf(n), loadFonts(...nodes), layoutInfo(f). Every response carries a changed manifest (created/removed nodes); on error it names the failing user-code line. Set rollback=true to delete the nodes a failed run created. Load fonts before editing text; use figma.getNodeByIdAsync and page.loadAsync().",
    props: { file: FILE, code: S("Async function body"), rollback: B("On error, delete every node the run created (best effort)"), timeout_ms: N("Per-call timeout in ms (default 30000, max 300000)"), trackChanges: B("Track created/removed nodes on the current page (default true; set false to skip the full-page scan on large files)") },
    required: ["code"],
    run: async (a, ctx) => {
      const t = Math.min(300000, a.timeout_ms > 0 ? a.timeout_ms : 30000);
      if (a.trackChanges === false && !a.rollback) {
        const result = await ctx.files.extra(a.file, "evalFast", [a.code, null], t + 5000);
        return { result, changed: { skipped: "disabled" } };
      }
      const params = { code: a.code };
      if (a.rollback) params.rollback = true;
      if (a.timeout_ms > 0) params.timeout_ms = t;
      return ctx.files.plugin(a.file, "execute_code", [], params, t + 5000);
    },
  },
  {
    name: "validate_layout",
    description: "Lint a subtree for the classic AI layout mistakes: overlapping siblings, children outside parent bounds, inconsistent gaps, off-grid values, auto-layout overflow. Run after every write batch.",
    props: { file: FILE, nodeId: S("Root node ID to validate"), grid: N("Grid size in px (default 8)"), checks: A("Subset: overlap, outOfBounds, spacing, grid, hug (default all)") },
    required: ["nodeId"],
    run: plug("validate_layout", (a) => ({ params: pick(a, "nodeId", "grid", "checks") })),
  },

  // Browser (what figma-cu gave)
  {
    name: "browser_screenshot",
    description: "NEW (was figma-cu). Screenshot of the Figma editor tab itself (canvas + UI), returned as an image block — what a person would see. For a node's own pixels use get_screenshot.",
    props: { file: FILE, path: S("Optional relative PNG path to also write") },
    run: async (a, ctx) => {
      const tab = await ctx.files.resolve(a.file);
      const args = { tab, inline: true };
      if (a.path) args.path = outPath(a.path);
      const r = await ctx.slim.tool("screenshot", args);
      if (r.__image) return { __image: r.__image, text: { tab: tab.slice(0, 8), path: args.path || null } };
      return r;
    },
  },
  {
    name: "browser_eval",
    description: "NEW (was figma-cu). Evaluate a JavaScript expression in the Figma tab's page (promises awaited; `figma` is the page's plugin API object). Prefer execute_code for document edits.",
    props: { file: FILE, expression: S("JS expression"), timeout_ms: N("Timeout (default 30000)") },
    required: ["expression"],
    run: async (a, ctx) => ({ value: await ctx.slim.eval(await ctx.files.resolve(a.file), a.expression, a.timeout_ms || 30000) }),
  },
  {
    name: "slim_cli",
    description: "NEW (was figma-cu). Run any slimium command on the Figma browser's session, e.g. ['tabs'], ['--tab', ID, 'snapshot'], ['console', '--level', 'error'].",
    props: { argv: A("slimium argv (no session flag)") },
    required: ["argv"],
    run: async (a, ctx) => ctx.slim.tool("slim_cli", { argv: a.argv }),
  },
];

export function validate(tool, args) {
  need(args, ...(tool.required || []));
}
