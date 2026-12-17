// No browser needed: the tool table is consistent, every schema is valid JSON Schema-ish,
// the page runtime compiles, and the MCP server answers initialize/tools/list/prompts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { TOOLS } from "../src/tools.js";
import { installScript, callScript, VERSION } from "../src/runtime.js";
import { Files, PERF_REGISTRY_GUARD } from "../src/files.js";

let n = 0; const ok = (m) => { n++; console.log("ok", n, m); };
const names = TOOLS.map((t) => t.name);
assert.equal(new Set(names).size, names.length); ok("unique tool names (" + names.length + ")");
for (const t of TOOLS) {
  assert.ok(t.description && t.description.length > 20, t.name);
  assert.equal(typeof t.run, "function", t.name);
  for (const r of t.required || []) assert.ok(r in (t.props || {}), t.name + ": required " + r + " has no property");
}
ok("every tool has a description, a handler and declared required properties");
new Function("return " + installScript()); ok("page runtime parses (version " + VERSION + ")");
new Function(PERF_REGISTRY_GUARD); ok("perf registry guard parses");
new Function("return " + callScript("plugin", "get_metadata", {})); new Function("return " + callScript("extra", "tokens", ["css", null]));
new Function("return " + callScript("extra", "evalFast", ["return 1", null]));
new Function("return " + callScript("extra", "buildFromDomBatch", [[], {}]));
ok("call scripts parse");
assert.ok(names.includes("code_to_figma_batch"), "code_to_figma_batch tool registered");
assert.ok("trackChanges" in TOOLS.find((t) => t.name === "execute_code").props, "execute_code.trackChanges registered");
ok("batch and fast-eval tools present");

// A full Chrome binary also reports Chrome/... in headless mode. Recheck on session changes.
let headless = true;
const opened = [];
const files = new Files({ async tool(name, args) {
  if (name === "status") return { headless, browser: "Chrome/156" };
  if (name === "open") { opened.push("tab"); return { id: "tab" }; }
  if (args.method === "Target.createTarget") {
    assert.equal(args.params.newWindow, true);
    opened.push("window");
    return { targetId: "window" };
  }
  if (name === "navigate") opened.push("navigate " + args.tab);
  return {};
} });
await files.openTab("about:blank");
headless = false;
await Promise.all([files.openTab("about:blank"), files.openTab("about:blank")]);
const expected = ["tab", "window", "window"];
assert.deepEqual(opened, process.env.FIGMA_PATCH_PERF_REGISTRY === "0" ? expected
  : expected.flatMap(id => [id, "navigate " + id]));
ok("session mode selects tabs or separate windows and serializes navigation");

let built = false;
const batch = TOOLS.find(t => t.name === "code_to_figma_batch");
await assert.rejects(batch.run({ items: [{}, { html: "bad" }], batchSize: 1 }, {
  files: {
    resolve: async () => "tab",
    extra: async () => { await new Promise(resolve => setImmediate(resolve)); built = true; },
  },
  capture: { capture: async ({ html }) => {
    if (html === "bad") throw new Error("capture failed");
    return { cap: {} };
  } },
}), /capture failed/);
assert.equal(built, true);
ok("a failed parallel capture waits for the current write and reports the error");

const p = spawn(new URL("../bin/figma-slimium", import.meta.url).pathname, [], { stdio: ["pipe", "pipe", "inherit"] });
const replies = new Map(); let buf = "";
p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.set(m.id, m); } });
const ask = (id, method, params) => { p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); return new Promise((r) => { const t = setInterval(() => { if (replies.has(id)) { clearInterval(t); r(replies.get(id)); } }, 10); }); };
const init = await ask(1, "initialize", {}); assert.equal(init.result.serverInfo.name, "figma-slimium"); ok("initialize");
const list = await ask(2, "tools/list", {}); assert.equal(list.result.tools.length, TOOLS.length); ok("tools/list");
const pr = await ask(3, "prompts/list", {}); assert.ok(pr.result.prompts.length >= 4); ok("prompts/list");
const bad = await ask(4, "tools/call", { name: "get_node", arguments: {} }); assert.equal(bad.result.isError, true); assert.match(bad.result.content[0].text, /nodeId is required/); ok("missing required argument is a tool error");
const unk = await ask(5, "tools/call", { name: "nope", arguments: {} }); assert.ok(unk.error); ok("unknown tool is a JSON-RPC error");
p.stdin.end();
console.log("# " + n + " checks passed");
