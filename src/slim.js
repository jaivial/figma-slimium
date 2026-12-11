// A client for slimium's MCP server (`slimium --session S mcp`), kept as one long-lived child:
// one DevTools connection for every call, restarted if it dies.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, delimiter } from "node:path";

/** slimium's path: $SLIMIUM, else PATH, else the usual install dirs (services often run with a short PATH). */
export function slimiumBin() {
  if (process.env.SLIMIUM) return process.env.SLIMIUM;
  for (const d of (process.env.PATH || "").split(delimiter)) if (d && existsSync(join(d, "slimium"))) return join(d, "slimium");
  for (const p of [join(homedir(), ".local/bin/slimium"), "/usr/local/bin/slimium", "/usr/bin/slimium"]) if (existsSync(p)) return p;
  return "slimium";
}

export class Slim {
  constructor({ bin = slimiumBin(), session = process.env.FIGMA_SESSION || "figma-fork" } = {}) {
    this.bin = bin;
    this.session = session;
    this.child = null;
    this.pending = new Map();
    this.seq = 0;
    this.ready = null;
  }

  start() {
    if (this.ready) return this.ready;
    const env = { ...process.env };
    delete env.SLIM_AGENT; // one shared tab per Figma file, never per-agent tabs
    this.child = spawn(this.bin, ["--session", this.session, "mcp"], { stdio: ["pipe", "pipe", "ignore"], env });
    const rl = createInterface({ input: this.child.stdout });
    rl.on("line", (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message || "slimium error")) : p.resolve(msg.result);
    });
    // a missing binary must be an error for this call, never an unhandled crash of the server
    this.child.on("error", (e) => {
      for (const p of this.pending.values()) p.reject(new Error("cannot run slimium (" + this.bin + "): " + e.message));
      this.pending.clear();
      this.child = null;
      this.ready = null;
    });
    this.child.on("exit", () => {
      for (const p of this.pending.values()) p.reject(new Error("slimium exited"));
      this.pending.clear();
      this.child = null;
      this.ready = null;
    });
    this.ready = this.rpc("initialize", {
      protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "figma-slimium", version: "1" },
    });
    return this.ready;
  }

  rpc(method, params) {
    return new Promise((resolve, reject) => {
      if (!this.child) return reject(new Error("slimium is not running"));
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  /** Call one slimium tool; returns its parsed JSON payload, throws on a tool error. */
  async tool(name, args = {}) {
    await this.start();
    const res = await this.rpc("tools/call", { name, arguments: args });
    const block = (res.content || []).find((c) => c.type === "text");
    let data = block ? block.text : "";
    try { data = JSON.parse(data); } catch { /* plain text */ }
    if (res.isError) throw new Error((data && data.error) || String(data) || "slimium tool failed");
    const image = (res.content || []).find((c) => c.type === "image");
    if (image && data && typeof data === "object") data.__image = image;
    return data;
  }

  /** Evaluate `expr` in tab `tab` (promises awaited), with a per-call timeout. Returns the value. */
  async eval(tab, expr, timeoutMs = 30000) {
    const argv = ["--timeout", String(Math.ceil(timeoutMs)), "eval", expr];
    if (tab) argv.unshift("--tab", tab);
    const out = await this.tool("slim_cli", { argv });
    return out && typeof out === "object" && "value" in out ? out.value : out;
  }

  close() {
    if (this.child) this.child.stdin.end();
  }
}
