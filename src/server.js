// figma-slimium MCP server (stdio, JSON-RPC 2.0, no dependencies).
import { createInterface } from "node:readline";
import { Slim } from "./slim.js";
import { Files } from "./files.js";
import { CaptureSession } from "./capture-session.js";
import { TOOLS, validate } from "./tools.js";
import { PROMPTS } from "./prompts.js";
import { VERSION } from "./runtime.js";

const NAME = "figma-slimium";
const PKG_VERSION = "0.1.0";

export function serve() {
  const slim = new Slim();
  const capture = new CaptureSession({ bin: slim.bin, session: slim.session });
  const ctx = { slim, files: new Files(slim), capture };
  const byName = new Map(TOOLS.map((t) => [t.name, t]));
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
  const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
  const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });

  const toolList = TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: { type: "object", properties: t.props || {}, ...(t.required && t.required.length ? { required: t.required } : {}) },
  }));

  async function call(id, params) {
    const tool = byName.get(params && params.name);
    if (!tool) return fail(id, -32602, "unknown tool: " + (params && params.name));
    const args = (params && params.arguments) || {};
    try {
      validate(tool, args);
      const out = await tool.run(args, ctx);
      if (out && out.__image) {
        const content = [out.__image];
        if (out.text !== undefined) content.push({ type: "text", text: JSON.stringify(out.text) });
        return reply(id, { content });
      }
      const text = typeof out === "string" ? out : JSON.stringify(out === undefined ? null : out);
      reply(id, { content: [{ type: "text", text }] });
    } catch (e) {
      reply(id, { content: [{ type: "text", text: e && e.message ? e.message : String(e) }], isError: true });
    }
  }

  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return fail(null, -32700, "parse error"); }
    const { id, method, params } = msg;
    if (id === undefined || id === null) return; // notifications
    switch (method) {
      case "initialize":
        return reply(id, {
          protocolVersion: (params && params.protocolVersion) || "2024-11-05",
          capabilities: { tools: {}, prompts: {} },
          serverInfo: { name: NAME, version: PKG_VERSION + "+" + VERSION },
          instructions: "Figma through slimium: every open figma.com/design tab of the browser is a file. list_files → select_file (or open_file) → read (get_metadata, get_design_context, get_node) → write (build_from_spec, execute_code, set_text, place_node) → check (validate_layout, capture_review). Design→code: export_tokens, export_assets, figma_to_code or export_code, then visual_diff against the implementation.",
        });
      case "ping":
        return reply(id, {});
      case "tools/list":
        return reply(id, { tools: toolList });
      case "tools/call":
        return void call(id, params);
      case "prompts/list":
        return reply(id, { prompts: PROMPTS.map((p) => ({ name: p.name, description: p.description })) });
      case "prompts/get": {
        const p = PROMPTS.find((x) => x.name === (params && params.name));
        if (!p) return fail(id, -32602, "unknown prompt");
        return reply(id, { description: p.description, messages: [{ role: "user", content: { type: "text", text: p.text } }] });
      }
      default:
        return fail(id, -32601, "method not found: " + method);
    }
  });
  rl.on("close", () => { capture.close().finally(() => { slim.close(); process.exit(0); }); });
}
