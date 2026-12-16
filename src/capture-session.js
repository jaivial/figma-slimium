// Reusable capture tab on a dedicated slimium MCP connection so DOM capture
// avoids open/close/font-reload churn and can run in parallel with Figma builds.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Slim } from "./slim.js";
import { capturePage, settlePage } from "./capture.js";

const INSTALL_HELPERS =
  `window.__fslSettle = ${settlePage.toString()};\n` +
  `window.__fslCap = ${capturePage.toString()};\n`;

function splitLocalHtml(raw) {
  const m = /^([\s\S]*?<head\b[^>]*>[\s\S]*?<\/head>)\s*<body([^>]*)>([\s\S]*)<\/body>\s*<\/html>\s*$/i.exec(raw);
  if (!m) return null;
  if (/<script\b/i.test(m[1])) return null;
  if (/<script\b[^>]*\bsrc\s*=/i.test(m[3])) return null;
  return { head: m[1], bodyAttrs: m[2].trim(), body: m[3] };
}

function hashStr(s) {
  return createHash("sha256").update(s).digest("hex");
}

function swapBodyScript(bodyHtml, bodyAttrs, beforeCapture, settleOpts, capOpts) {
  return `(async () => {
    if (!window.__fslCap || !window.__fslSettle) return JSON.stringify({ __fslNeedInstall: true });
    const b = document.body;
    for (const a of [...b.attributes]) b.removeAttribute(a.name);
    const attrSrc = ${JSON.stringify(bodyAttrs)};
    if (attrSrc) {
      const tmp = document.createElement("div");
      tmp.innerHTML = "<div " + attrSrc + "></div>";
      const srcEl = tmp.firstElementChild;
      if (srcEl) for (const a of srcEl.attributes) b.setAttribute(a.name, a.value);
    }
    b.innerHTML = ${JSON.stringify(bodyHtml)};
    for (const s of [...b.querySelectorAll("script")]) {
      if (!s.type || /^(text|application)\\/javascript$/i.test(s.type)) {
        (0, eval)(s.textContent);
      }
    }
    void b.offsetHeight;
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    ${beforeCapture === "__CACHED__" ? `if (window.__fslBefore) window.__fslBefore();` : beforeCapture ? `window.__fslBefore = new Function(${JSON.stringify(beforeCapture)}); window.__fslBefore();` : ""}
    scrollTo(0, 0);
    await window.__fslSettle(${JSON.stringify(settleOpts)});
    return JSON.stringify(await window.__fslCap(${JSON.stringify(capOpts)}));
  })()`;
}

function navCaptureScript(beforeCapture, settleOpts, capOpts) {
  return `(async () => {
    ${INSTALL_HELPERS}
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    ${beforeCapture ? `window.__fslBefore = new Function(${JSON.stringify(beforeCapture)}); window.__fslBefore();` : ""}
    await window.__fslSettle(${JSON.stringify(settleOpts)});
    return JSON.stringify(await window.__fslCap(${JSON.stringify(capOpts)}));
  })()`;
}

export class CaptureSession {
  constructor(slimOpts = {}) {
    this.slimOpts = slimOpts;
    this.slim = null;
    this.tab = null;
    this.width = 0;
    this.height = 0;
    this.headKey = null;
    this.beforeKey = null;
    this.queue = Promise.resolve();
  }

  _slim() {
    if (!this.slim) this.slim = new Slim(this.slimOpts);
    return this.slim;
  }

  async _resetTab() {
    const tab = this.tab;
    this.tab = null;
    this.width = 0;
    this.height = 0;
    this.headKey = null;
    this.beforeKey = null;
    if (tab && this.slim) {
      await this.slim.tool("close", { id: tab }).catch(() => {});
    }
  }

  async _ensureTab(url, wait) {
    const slim = this._slim();
    if (!this.tab) {
      const opened = await slim.tool("open", { url, background: true, wait });
      const id = opened.id || opened.tab || opened.target;
      if (!id) throw new Error("the browser did not report the source tab");
      this.tab = id;
      this.width = 0;
      this.height = 0;
      this.headKey = null;
      this.beforeKey = null;
      return true; // already navigated to url
    }
    return false;
  }

  async _setViewport(width, height) {
    if (this.width === width && this.height === height) return;
    if (this.width > 0 && (this.width < 600) !== (width < 600)) this.headKey = null;
    await this._slim().tool("slim_cdp", {
      tab: this.tab,
      method: "Emulation.setDeviceMetricsOverride",
      params: { width, height, deviceScaleFactor: 1, mobile: width < 600 },
    });
    this.width = width;
    this.height = height;
  }

  async _shot(r) {
    const out = await this._slim().tool("slim_cdp", {
      tab: this.tab,
      method: "Page.captureScreenshot",
      params: {
        format: "png",
        captureBeyondViewport: true,
        clip: { x: r.x, y: r.y, width: Math.max(1, r.w), height: Math.max(1, r.h), scale: 1 },
      },
    });
    return (out.result || out).data;
  }

  /** Serialize captures on this session's single capture tab. */
  capture(a) {
    const run = this.queue.then(() => this._captureOnce(a));
    this.queue = run.catch(() => {});
    return run;
  }

  async _captureOnce(a) {
    const width = Math.round(a.width || 1440);
    const height = Math.round(a.height || 900);
    const waitMs = a.waitMs >= 0 ? a.waitMs : 1000;
    const reuseTab = a.reuseTab !== false;
    const reuseDocument = reuseTab && a.reuseDocument !== false;
    const capOpts = {
      selector: a.selector || null,
      maxNodes: a.maxNodes || 1500,
      autoLayout: a.autoLayout || "auto",
      ...(a.skipSvgMarkup ? { skipSvgMarkup: a.skipSvgMarkup } : {}),
    };
    const settleOpts = { skipScroll: a.skipScroll !== undefined ? !!a.skipScroll : waitMs === 0 };
    const beforeCapture = a.beforeCapture || "";

    let url = a.url || null;
    let rawHtml = null;
    let baseDir = "";
    let tmp = null;

    if (!url && a.htmlFile) {
      const full = resolve(process.cwd(), a.htmlFile);
      if (!existsSync(full)) throw new Error("no such file: " + full);
      url = "file://" + full;
      baseDir = dirname(full);
      if (reuseDocument) rawHtml = readFileSync(full, "utf8");
    } else if (!url) {
      let html = a.html;
      if (!html) throw new Error("pass url, html or htmlFile");
      if (!/<html|<!doctype/i.test(html)) {
        html = "<!doctype html><html><head><meta charset=utf-8><style>*,*::before,*::after{box-sizing:border-box}html,body{margin:0}</style></head><body>" + html + "</body></html>";
      }
      rawHtml = html;
      baseDir = "__inline__";
    }

    const parts = reuseDocument && rawHtml ? splitLocalHtml(rawHtml) : null;
    const headKey = parts ? hashStr(baseDir + "\0" + parts.head) : null;
    const beforeKey = beforeCapture ? hashStr(beforeCapture) : "";
    const parseCap = (v) => (typeof v === "string" ? JSON.parse(v) : v);

    const attempt = async () => {
      const slim = this._slim();
      let cap = null;

      const mobileChanged = this.width > 0 && (this.width < 600) !== (width < 600);
      if (reuseTab && headKey && this.tab && this.headKey === headKey && !mobileChanged) {
        await this._setViewport(width, height);
        const bcArg = beforeKey && this.beforeKey === beforeKey ? "__CACHED__" : beforeCapture;
        cap = parseCap(await slim.eval(this.tab, swapBodyScript(parts.body, parts.bodyAttrs, bcArg, settleOpts, capOpts), 180000));
        if (cap && cap.__fslNeedInstall) {
          this.headKey = null;
          this.beforeKey = null;
          cap = null;
        } else {
          this.beforeKey = beforeKey;
        }
      }

      if (!cap) {
        if (!url) {
          tmp = mkdtempSync(join(tmpdir(), "fsl-c2f-"));
          writeFileSync(join(tmp, "source.html"), rawHtml);
          url = "file://" + join(tmp, "source.html");
        }
        if (reuseTab) {
          const openedNow = await this._ensureTab(url, "load");
          await this._setViewport(width, height);
          if (!openedNow) {
            await slim.tool("navigate", { tab: this.tab, url, wait: "load" });
          }
          if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
          cap = parseCap(await slim.eval(this.tab, navCaptureScript(beforeCapture, settleOpts, capOpts), 180000));
          this.headKey = headKey;
          this.beforeKey = beforeKey;
        } else {
          const opened = await slim.tool("open", { url, background: true, wait: "load" });
          const src = opened.id || opened.tab || opened.target;
          if (!src) throw new Error("the browser did not report the source tab");
          try {
            await slim.tool("slim_cdp", {
              tab: src,
              method: "Emulation.setDeviceMetricsOverride",
              params: { width, height, deviceScaleFactor: 1, mobile: width < 600 },
            });
            if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
            cap = parseCap(await slim.eval(src, navCaptureScript(beforeCapture, settleOpts, capOpts), 180000));
            if (!cap || cap.error) throw new Error((cap && cap.error) || "capture failed");
            for (const [ref, img] of Object.entries(cap.images)) {
              if (img.clip) {
                try {
                  const out = await slim.tool("slim_cdp", {
                    tab: src,
                    method: "Page.captureScreenshot",
                    params: { format: "png", captureBeyondViewport: true, clip: { x: img.clip.x, y: img.clip.y, width: Math.max(1, img.clip.w), height: Math.max(1, img.clip.h), scale: 1 } },
                  });
                  cap.images[ref] = { b64: (out.result || out).data };
                } catch { cap.images[ref] = {}; }
              }
            }
            let sourceB64 = null;
            if (a.verify !== false) {
              const out = await slim.tool("slim_cdp", {
                tab: src,
                method: "Page.captureScreenshot",
                params: { format: "png", captureBeyondViewport: true, clip: { x: cap.rect.x, y: cap.rect.y, width: Math.max(1, cap.rect.w), height: Math.max(1, cap.rect.h), scale: 1 } },
              });
              sourceB64 = (out.result || out).data;
            }
            return { cap, sourceB64 };
          } finally {
            await slim.tool("close", { id: src }).catch(() => {});
          }
        }
      }

      if (!cap || cap.error) throw new Error((cap && cap.error) || "capture failed");
      for (const [ref, img] of Object.entries(cap.images)) {
        if (img.clip) {
          try { cap.images[ref] = { b64: await this._shot(img.clip) }; } catch { cap.images[ref] = {}; }
        }
      }
      const sourceB64 = a.verify !== false ? await this._shot(cap.rect) : null;
      return { cap, sourceB64 };
    };

    try {
      return await attempt();
    } catch (e) {
      if (reuseTab && this.tab) {
        await this._resetTab();
        return await attempt();
      }
      throw e;
    } finally {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    }
  }

  async close() {
    await this._resetTab().catch(() => {});
    if (this.slim) {
      this.slim.close();
      this.slim = null;
    }
  }
}
