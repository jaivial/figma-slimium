// Figma files = figma.com/design tabs of the slimium session. Runs plugin calls and extras in them.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { installScript, callScript } from "./runtime.js";

const here = dirname(fileURLToPath(import.meta.url));
const FILE_URL = /^https:\/\/(www\.)?figma\.com\/(design|file|board|proto)\//;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Workaround for an O(1e6) linear scan in Figma's perf telemetry FinalizationRegistry
// (`e.operations.indexOf(t)` on Array(1e6)) that freezes the renderer for 10-30s during
// heavy plugin writes. Matches only that specific callback; disable with FIGMA_PATCH_PERF_REGISTRY=0.
export const PERF_REGISTRY_GUARD = `(() => {
  const Orig = window.FinalizationRegistry;
  if (!Orig || Orig.__fslPatched) return;
  class PatchedFR extends Orig {
    constructor(cb) {
      if (typeof cb === "function" && String(cb).includes(".operations.indexOf(")) {
        super(() => {});
        this.__fslNoop = true;
      } else {
        super(cb);
      }
    }
    register(target, held, token) {
      if (this.__fslNoop) return;
      return super.register(target, held, token);
    }
    unregister(token) {
      if (this.__fslNoop) return false;
      return super.unregister(token);
    }
  }
  PatchedFR.__fslPatched = true;
  window.FinalizationRegistry = PatchedFR;
})();`;

export class Files {
  constructor(slim) {
    this.slim = slim;
    this.selected = "";
    this.startedBrowser = false;
  }

  async tabs() {
    let out;
    try {
      out = await this.slim.tool("tabs");
    } catch (e) {
      if (!this.startedBrowser && /not running|no session|unknown session|connect/i.test(e.message) && process.env.FIGMA_AUTOSTART !== "0") {
        this.startedBrowser = true;
        const r = spawnSync(join(here, "..", "scripts", "start.sh"), { stdio: "ignore", timeout: 120000, env: { ...process.env, SLIMIUM: this.slim.bin } });
        if (r.status !== 0) throw new Error("the Figma browser is not running and scripts/start.sh failed (exit " + r.status + ")");
        out = await this.slim.tool("tabs");
      } else {
        throw new Error(e.message + " — start the Figma browser first (scripts/start.sh; auto-start is off with FIGMA_AUTOSTART=0)");
      }
    }
    return (out.tabs || []).filter((t) => FILE_URL.test(t.url || ""));
  }

  /** Every Figma file tab with its file name and page (when the editor is loaded). */
  async list() {
    const tabs = await this.tabs();
    const files = [];
    for (const t of tabs) {
      let info = null;
      try {
        info = await this.slim.eval(t.id, "(typeof figma === 'object' && figma && figma.root) ? { fileName: figma.root.name, currentPage: figma.currentPage.name } : null", 15000);
      } catch { /* tab busy or crashed */ }
      files.push({ id: t.id.slice(0, 8), tab: t.id, url: t.url, fileName: info ? info.fileName : (t.title || "").replace(/ – Figma$/, ""), currentPage: info ? info.currentPage : null, ready: !!info });
    }
    return files;
  }

  /** Resolve `file` (tab id prefix, file name, or a unique part of it) to a tab id. */
  async resolve(file) {
    const want = (file || this.selected || "").trim();
    // A full tab id needs no listing (which runs JS in every open file). If the tab is gone, eval reports it.
    if (/^[0-9A-F]{32}$/i.test(want)) return want;
    const files = await this.list();
    if (!files.length) throw new Error("no Figma file is open; use open_file with a figma.com/design URL");
    if (!want) {
      if (files.length === 1) return files[0].tab;
      throw new Error("several Figma files are open (" + files.map((f) => f.id + " " + f.fileName).join(", ") + "): pass `file` or call select_file");
    }
    const exact = files.filter((f) => f.tab.startsWith(want) || f.fileName === want);
    if (exact.length === 1) return exact[0].tab;
    const part = files.filter((f) => f.fileName && f.fileName.toLowerCase().includes(want.toLowerCase()));
    if (part.length === 1) return part[0].tab;
    throw new Error((part.length ? "ambiguous" : "no open file matches") + " '" + want + "'; open files: " + files.map((f) => f.id + " " + f.fileName).join(", "));
  }

  async isHeadful() {
    if (this._headful !== undefined) return this._headful;
    try {
      const st = await this.slim.tool("status");
      this._headful = !!(st && (st.headless === false || (st.browser && !/headless/i.test(st.browser))));
    } catch {
      this._headful = false;
    }
    return this._headful;
  }

  async openTab(url) {
    // Serialize open->addScript->nav so concurrent open_file calls on one slimium mcp daemon
    // never detach a tab's CDP session before Page.addScriptToEvaluateOnNewDocument runs on nav.
    const prev = this._openLock || Promise.resolve();
    let release;
    this._openLock = new Promise((r) => { release = r; });
    await prev;
    try {
      const headful = await this.isHeadful();
      const patch = process.env.FIGMA_PATCH_PERF_REGISTRY !== "0";
      let tab;
      if (headful) {
        // Headful Chrome (e.g. WSL2 D3D12 over Xvfb) freezes rAF in background tabs so Figma never
        // finishes booting window.figma. Giving each file its own Xvfb window keeps every tab visible.
        const r = await this.slim.tool("slim_cdp", {
          method: "Target.createTarget",
          params: { url: patch ? "about:blank" : url, newWindow: true },
        });
        tab = r.targetId || (r.result && r.result.targetId);
        if (!tab) throw new Error("the browser did not report the new window tab");
        if (!patch) return tab;
      } else if (!patch) {
        const opened = await this.slim.tool("open", { url, background: true, wait: "load" });
        return opened.id || opened.tab || opened.target;
      } else {
        const opened = await this.slim.tool("open", { url: "about:blank", background: true });
        tab = opened.id || opened.tab || opened.target;
        if (!tab) throw new Error("the browser did not report the new tab");
      }
      await this.slim.tool("slim_cdp", { tab, method: "Page.enable", params: {} }).catch(() => {});
      await this.slim.tool("slim_cdp", {
        tab,
        method: "Page.addScriptToEvaluateOnNewDocument",
        params: { source: PERF_REGISTRY_GUARD },
      }).catch(() => {});
      await this.slim.tool("navigate", { tab, url, wait: "load" }, 60000);
      return tab;
    } finally {
      release();
    }
  }

  async install(tab, waitMs = 60000) {
    const dl = Date.now() + waitMs;
    let reloaded = false;
    const t0 = Date.now();
    for (;;) {
      const r = await this.slim.eval(tab, installScript(), 30000);
      if (r === "installed" || r === "already") return;
      if (Date.now() > dl) throw new Error("the Figma editor did not load in this tab (" + r + ")");
      // A tab that came up blank (seen once on a fresh session) never boots the editor: reload it once.
      if (!reloaded && Date.now() - t0 > 20000) {
        reloaded = true;
        await this.slim.eval(tab, "location.reload(), 1", 10000).catch(() => {});
      }
      await sleep(1000);
    }
  }

  async exec(file, kind, name, args, timeoutMs = 30000) {
    const tab = await this.resolve(file);
    let r = await this.slim.eval(tab, callScript(kind, name, args), timeoutMs);
    if (r === "__FSL_MISSING__") {
      await this.install(tab);
      r = await this.slim.eval(tab, callScript(kind, name, args), timeoutMs);
    }
    if (r && r.error) throw new Error(r.error);
    return r ? r.data : r;
  }

  /** A figma-mcp-go plugin command, same request/response as the Go bridge. */
  plugin(file, type, nodeIds, params, timeoutMs) {
    return this.exec(file, "plugin", type, { nodeIds, params }, timeoutMs);
  }

  /** One of the page extras (src/page-extras.js). */
  extra(file, name, args, timeoutMs) {
    return this.exec(file, "extra", name, args, timeoutMs);
  }
}
