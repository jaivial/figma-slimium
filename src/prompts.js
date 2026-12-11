// MCP prompts: the figma-mcp-go strategies, updated for figma-slimium's tools.
export const PROMPTS = [
  {
    name: "read_design_strategy",
    description: "Best practices for reading Figma designs with figma-slimium",
    text: `To read a Figma design with figma-slimium:

0. Every open figma.com/design tab is a file: list_files, then select_file (or open_file URL)
1. get_metadata — file name, pages, current page; set_page to switch pages
2. get_design_context (depth=2) for a summary of the current selection or page
3. Drill into nodes with get_node or get_nodes_info (prefer batch over single calls)
4. scan_text_nodes for all copy of a component or frame
5. scan_nodes_by_types to find FRAME/COMPONENT/INSTANCE nodes in a subtree
6. get_styles and get_variable_defs once per session (export_tokens for code-ready tokens)
7. get_screenshot (inline:true to see it) only when visual confirmation is needed
8. Node IDs use colon format: 4029:12345 — never hyphens`,
  },
  {
    name: "write_design_strategy",
    description: "Best practices for WRITING/EDITING Figma designs with figma-slimium",
    text: `To write or edit a Figma design with figma-slimium:

0. list_files, then select_file before writing — never rely on the single-file default
1. get_layout_context(nodeId) BEFORE creating or moving anything near existing content
2. Prefer structure over coordinates: build_from_spec for new sections, auto_layout for messy
   groups, place_node (absolute→local + snap) over manual x/y, align_nodes/distribute_nodes
3. Rebuilding an existing web page/component in Figma? code_to_figma(url|html|htmlFile, width) does it
   in one call and reports how faithful the result is (verify)
4. set_text for text edits; update_nodes for fills/strokes/radius/size/visibility in bulk;
   delete_nodes / duplicate_nodes / create_component / create_instance / set_instance_properties
5. execute_code for everything else (helpers: snap, round2, boundsOf, loadFonts, layoutInfo;
   rollback:true undoes nodes created before a throw)
6. After every write batch: validate_layout and FIX the findings; capture_review to confirm`,
  },
  {
    name: "visual_review_strategy",
    description: "Protocol for visually reviewing a Figma design: capture, review, fix, re-capture",
    text: `Visual review protocol with figma-slimium:

0. list_files then select_file so the review targets the right file
1. Whole file? export_visual_review(outputDir). Single frame? capture_review(nodeId, .figma-shots/review-N.png)
2. Open the images and review EVERY checklist item, citing concrete nodes
3. annotate_finding for each issue (blocker / major / minor / nit)
4. Fix with place_node, align_nodes, distribute_nodes, auto_layout, set_text, apply_style, update_nodes
5. capture_review to a NEW path and compare: every finding visibly fixed, nothing regressed
6. validate_layout(nodeId) must end with 0 warnings`,
  },
  {
    name: "design_to_code_strategy",
    description: "Migrating a Figma design to code with figma-slimium",
    text: `Design → code with figma-slimium:

1. export_tokens(format: 'tailwind' or 'css', outputPath) — the variables and styles become the
   project's tokens first, so generated code can be mapped onto them
2. export_assets(nodeId, outputDir) — images and SVG icons of the screen, with a node → file manifest
3. Generate: figma_to_code(nodeIds, framework: HTML|Tailwind|Flutter|SwiftUI|Compose) for whole
   screens, export_code for a structural HTML/React+Tailwind tree, get_css for exact per-node CSS
4. Adapt the output to the project's components and tokens (never ship generated absolute layouts as-is)
5. visual_diff(nodeId, url: your dev server page, selector, outputDir) — read diff.png, fix,
   re-run into a new directory until the mismatch is low and every red area is explained
   (fonts, anti-aliasing, real data)

The other direction (code → design): code_to_figma(url of the running page or component, width: 1440/390)
rebuilds it as editable Figma frames (auto-layout where exact, real fonts/images/SVGs, tokens bound) and
returns its own mismatch against the source render.`,
  },
];
