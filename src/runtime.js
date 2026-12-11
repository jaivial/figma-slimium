// The script that runs inside a Figma file tab: the figma-mcp-go plugin (vendor/plugin-code.js)
// with an in-memory figma.ui instead of the plugin iframe + WebSocket, plus pageExtras.
// window.__fsl.call(type, nodeIds, params) answers exactly what the plugin answered the Go server.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { pageExtras } from "./page-extras.js";

const here = dirname(fileURLToPath(import.meta.url));
const pluginCode = readFileSync(join(here, "..", "vendor", "plugin-code.js"), "utf8");
const extras = pageExtras.toString();

export const VERSION = createHash("sha256").update(pluginCode).update(extras).digest("hex").slice(0, 12);

/** Expression that installs the runtime (or reports why it cannot yet). */
export function installScript() {
  return `(() => {
  if (window.__fsl && window.__fsl.v === ${JSON.stringify(VERSION)}) return "already";
  if (typeof figma !== "object" || !figma || !figma.root) return "figma not ready";
  let handler = null;
  const pending = new Map();
  const ui = {
    postMessage(msg) {
      if (!msg || !msg.requestId || msg.type === "progress_update") return;
      const done = pending.get(msg.requestId);
      if (done) { pending.delete(msg.requestId); done(msg); }
    },
    get onmessage() { return handler; }, set onmessage(fn) { handler = fn; },
    on(type, fn) { if (type === "message") handler = fn; },
    show() {}, hide() {}, close() {}, resize() {},
  };
  const shim = new Proxy({}, {
    get(_t, key) {
      if (key === "ui") return ui;
      if (key === "showUI" || key === "closePlugin" || key === "notify") return () => ({ cancel() {} });
      const v = figma[key]; return typeof v === "function" ? v.bind(figma) : v;
    },
    set(_t, key, value) { figma[key] = value; return true; },
    has(_t, key) { return key in figma; },
  });
  new Function("figma", "__html__", ${JSON.stringify(pluginCode)})(shim, "");
  if (typeof handler !== "function") throw new Error("plugin did not register its message handler");
  let seq = 0;
  window.__fsl = {
    v: ${JSON.stringify(VERSION)},
    call(type, nodeIds, params) {
      return new Promise((resolve) => {
        const requestId = "fsl" + (++seq);
        pending.set(requestId, resolve);
        handler({ type: "server-request", payload: { type, requestId, nodeIds: nodeIds || [], params: params || {} } });
      });
    },
    x: (${extras})(figma),
  };
  return "installed";
})()`;
}

/** Expression for one call; "__FSL_MISSING__" when the tab has no (current) runtime yet. */
export function callScript(kind, name, args) {
  const guard = `window.__fsl && window.__fsl.v === ${JSON.stringify(VERSION)}`;
  const body = kind === "plugin"
    ? `window.__fsl.call(${JSON.stringify(name)}, ${JSON.stringify(args.nodeIds || [])}, ${JSON.stringify(args.params || {})})`
    : `window.__fsl.x[${JSON.stringify(name)}](...${JSON.stringify(args)}).then((data) => ({ data }), (e) => ({ error: String(e && e.message || e) }))`;
  return `(${guard}) ? ${body} : "__FSL_MISSING__"`;
}
