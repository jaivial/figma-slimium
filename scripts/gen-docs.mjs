// Regenerate docs/TOOLS.md from src/tools.js.
import { writeFileSync } from "node:fs";
import { TOOLS } from "../src/tools.js";
const old = new Set("list_files select_file get_document get_metadata get_selection get_node get_nodes_info get_design_context get_layout_context scan_text_nodes scan_nodes_by_types get_styles get_variable_defs get_local_components get_annotations search_nodes apply_style apply_variable annotate_finding get_screenshot export_code save_screenshots capture_review export_visual_review set_text place_node align_nodes distribute_nodes auto_layout build_from_spec execute_code validate_layout".split(" "));
let md = "# Tools\n\nGenerated from src/tools.js (`node scripts/gen-docs.mjs`). **new** = not in figma-mcp-go.\n\n";
for (const t of TOOLS) {
  md += "## " + t.name + (old.has(t.name) ? "" : " (new)") + "\n\n" + t.description.replace(/^NEW( \(was figma-cu\))?\. /, "") + "\n\n";
  const props = Object.entries(t.props || {});
  if (props.length) {
    md += "| argument | | description |\n| --- | --- | --- |\n";
    for (const [k, v] of props) md += "| `" + k + "` | " + ((t.required || []).includes(k) ? "required" : "") + " | " + String(v.description || "").replace(/\|/g, "\\|") + (v.enum ? " (" + v.enum.join(", ") + ")" : "") + " |\n";
    md += "\n";
  }
}
writeFileSync(new URL("../docs/TOOLS.md", import.meta.url), md);
console.log("docs/TOOLS.md:", TOOLS.length, "tools");
