// Runs in the SOURCE page (a URL or HTML rendered by slimium): walks the rendered DOM with computed
// styles and returns an intermediate tree (IR) that pageExtras.buildFromDom turns into Figma nodes.
// Serialised with toString(): no closures over Node code.
export async function capturePage(opts) {
  const maxNodes = opts.maxNodes || 1500;
  const rootEl = opts.selector ? document.querySelector(opts.selector) : document.body;
  if (!rootEl) return { error: "selector matched nothing: " + opts.selector };
  if (document.fonts && document.fonts.ready) await document.fonts.ready;

  const counts = { frames: 0, texts: 0, images: 0, svgs: 0, autoLayouts: 0, absoluteFallbacks: 0, capped: 0 };
  const images = {}; let imgSeq = 0; let nodeCount = 0;
  const warnings = [];
  const pending = [];
  const skipSvgRe = opts.skipSvgMarkup ? new RegExp(opts.skipSvgMarkup) : null;
  const px = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const r1 = (v) => Math.round(v * 10) / 10;
  const clean = (s) => String(s).replace(/\s+/g, " ").trim();
  const csCache = new WeakMap();
  const gcs = (el) => { let cs = csCache.get(el); if (!cs) { cs = getComputedStyle(el); csCache.set(el, cs); } return cs; };
  let ctx2d = null;
  const colorCache = new Map();
  const hex2 = (x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0");

  // any CSS color (oklch, color-mix, named...) → {c:'#rrggbb', a}
  const color = (css) => {
    if (!css || css === "transparent" || css === "rgba(0, 0, 0, 0)") return null;
    const hit = colorCache.get(css);
    if (hit !== undefined) return hit;
    let res = null;
    if (css.charCodeAt(0) === 114 && css.startsWith("rgb")) {
      const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/.exec(css);
      if (m) {
        const r = +m[1], g = +m[2], b = +m[3], a = m[4] === undefined ? 1 : +m[4];
        if (a > 0.01 && Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) && Number.isFinite(a)) {
          res = { c: "#" + hex2(r) + hex2(g) + hex2(b), a: Math.round(a * 1000) / 1000 };
        }
        colorCache.set(css, res);
        return res;
      }
    }
    if (!ctx2d) ctx2d = document.createElement("canvas").getContext("2d");
    ctx2d.fillStyle = "#000"; ctx2d.fillStyle = css;
    const v = String(ctx2d.fillStyle);
    let r, g, b, a = 1;
    if (v[0] === "#") { r = parseInt(v.slice(1, 3), 16); g = parseInt(v.slice(3, 5), 16); b = parseInt(v.slice(5, 7), 16); }
    else {
      const m = v.match(/\(([^)]+)\)/);
      if (m) {
        const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
        [r, g, b] = p; a = p.length > 3 ? p[3] : 1;
      }
    }
    if ([r, g, b, a].every(Number.isFinite) && a > 0.01) {
      res = { c: "#" + hex2(r) + hex2(g) + hex2(b), a: Math.round(a * 1000) / 1000 };
    }
    colorCache.set(css, res);
    return res;
  };

  const splitTop = (s) => { // split on commas not inside parentheses
    const out = []; let depth = 0, cur = "";
    for (const ch of s) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const colorTokens = /(rgba?\([^)]*\)|color\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|lab\([^)]*\)|lch\([^)]*\)|hsla?\([^)]*\)|#[0-9a-f]{3,8}\b|\b[a-z]+\b)/i;

  const gradient = (bgImage) => {
    const m = /^linear-gradient\((.*)\)$/.exec(bgImage.trim());
    if (!m) return null;
    const parts = splitTop(m[1]);
    let angle = 180;
    if (/deg$/.test(parts[0])) angle = parseFloat(parts.shift());
    else if (/^to /.test(parts[0])) {
      const d = parts.shift();
      angle = { "to top": 0, "to right": 90, "to bottom": 180, "to left": 270, "to top right": 45, "to right top": 45, "to bottom right": 135, "to right bottom": 135, "to bottom left": 225, "to left bottom": 225, "to top left": 315, "to left top": 315 }[d] ?? 180;
    }
    const stops = [];
    parts.forEach((p, i) => {
      const cm = colorTokens.exec(p); if (!cm) return;
      const col = color(cm[1]) || { c: "#000000", a: 0 };
      const pm = /(-?[\d.]+)%/.exec(p.replace(cm[1], ""));
      stops.push({ c: col.c, a: col.a, p: pm ? parseFloat(pm[1]) / 100 : (parts.length > 1 ? i / (parts.length - 1) : 0) });
    });
    return stops.length >= 2 ? { t: "linear", angle, stops } : null;
  };

  const shadows = (v) => {
    if (!v || v === "none") return [];
    return splitTop(v).map((s) => {
      const cm = colorTokens.exec(s); const col = cm ? color(cm[1]) : { c: "#000000", a: 0.25 };
      const nums = s.replace(cm ? cm[1] : "", "").match(/-?[\d.]+px/g) || [];
      const [x, y, blur, spread] = nums.map(px).concat([0, 0, 0, 0]);
      return col ? { x, y, blur, spread, c: col.c, a: col.a, inset: /\binset\b/.test(s) } : null;
    }).filter(Boolean);
  };

  const radius = (cs, w, h) => {
    const one = (v) => { const n = parseFloat(v); return String(v).trim().endsWith("%") ? n / 100 * Math.min(w, h) : n || 0; };
    const r = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map((v) => Math.min(one(String(v).split(" ")[0]), Math.min(w, h) / 2));
    return r.some((x) => x > 0) ? r.map(r1) : null;
  };

  const border = (cs) => {
    const sides = ["Top", "Right", "Bottom", "Left"].map((s) => ({ w: cs["border" + s + "Style"] === "none" ? 0 : px(cs["border" + s + "Width"]), col: color(cs["border" + s + "Color"]) }));
    const vis = sides.filter((s) => s.w > 0 && s.col);
    if (!vis.length) return null;
    const ref = vis[0];
    const uniform = sides.every((s) => s.w === ref.w && s.col && s.col.c === ref.col.c);
    return { c: ref.col.c, a: ref.col.a, w: ref.w, sides: uniform ? null : sides.map((s) => (s.col ? s.w : 0)) };
  };

  const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong)$/;
  const fontOf = (cs) => ({
    family: clean(cs.fontFamily.split(",")[0]).replace(/^["']|["']$/g, ""),
    generic: (cs.fontFamily.split(",").map((f) => clean(f).replace(/^["']|["']$/g, "")).find((f) => GENERIC.test(f)) || "sans-serif").replace(/^ui-/, "").replace("system-ui", "sans-serif"),
    weight: parseInt(cs.fontWeight, 10) || 400,
    italic: /italic|oblique/.test(cs.fontStyle),
    size: px(cs.fontSize),
    lh: cs.lineHeight === "normal" ? null : px(cs.lineHeight),
    ls: cs.letterSpacing === "normal" ? 0 : px(cs.letterSpacing),
    color: color(cs.color) || { c: "#000000", a: 1 },
    deco: /underline/.test(cs.textDecorationLine) ? "UNDERLINE" : /line-through/.test(cs.textDecorationLine) ? "STRIKETHROUGH" : null,
    tt: cs.textTransform,
  });
  const transform = (s, tt) => (tt === "uppercase" ? s.toUpperCase() : tt === "lowercase" ? s.toLowerCase() : tt === "capitalize" ? s.replace(/\b\w/g, (c) => c.toUpperCase()) : s);

  const visible = (el, cs) => cs.display !== "none" && cs.visibility !== "hidden" && cs.visibility !== "collapse" && px(cs.opacity) > 0.001 && el.getClientRects().length > 0;
  const INLINE = /^(inline|inline-block|contents)$/;
  const isInlineOnly = (el) => { // all descendants inline with text: one rich text node
    for (const c of el.children) {
      const cs = gcs(c);
      if (!INLINE.test(cs.display) || /^(IMG|SVG|svg|BUTTON|INPUT|SELECT|TEXTAREA|VIDEO|CANVAS|IFRAME)$/.test(c.tagName) || cs.display === "inline-block" && (px(cs.paddingLeft) + px(cs.paddingRight) > 0 || color(cs.backgroundColor) || border(cs))) return false;
      if (!isInlineOnly(c)) return false;
    }
    return true;
  };
  const nameOf = (el) => {
    const tag = el.tagName.toLowerCase();
    const label = el.getAttribute("aria-label") || el.getAttribute("data-name") || el.id || clean(el.getAttribute("class") || "").split(" ")[0];
    return (tag + (label ? " " + label : "")).slice(0, 60);
  };

  // A rich text node from the text under `el` (inline descendants only).
  const richText = (el, rect, cs) => {
    const segs = []; let chars = "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let prevSpace = true;
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const pcs = gcs(t.parentElement);
      if (!visible(t.parentElement, pcs)) continue;
      let s = /^(pre|pre-wrap|pre-line|break-spaces)$/.test(pcs.whiteSpace) ? t.textContent : t.textContent.replace(/\s+/g, " ");
      if (prevSpace) s = s.replace(/^ /, "");
      if (!s) continue;
      const f = fontOf(pcs);
      s = transform(s, f.tt);
      segs.push({ s: chars.length, e: chars.length + s.length, ...f });
      chars += s; prevSpace = /\s$/.test(s);
    }
    chars = chars.replace(/\s+$/, "");
    segs.forEach((g) => { g.e = Math.min(g.e, chars.length); });
    if (!chars) return null;
    const lineH = px(cs.lineHeight) || px(cs.fontSize) * 1.25;
    return {
      k: "text", name: chars.slice(0, 40), text: {
        chars, segs: segs.filter((g) => g.e > g.s),
        align: { left: "LEFT", start: "LEFT", center: "CENTER", right: "RIGHT", end: "RIGHT", justify: "JUSTIFIED" }[cs.textAlign] || "LEFT",
        single: rect.height < lineH * 1.6,
      },
    };
  };

  const imageRef = (el, rect, src, fit) => {
    const ref = "img" + (++imgSeq);
    const clip = { x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height };
    let b64 = null, mime = "image/png";
    try {
      if (el && el.tagName === "IMG" && el.complete && el.naturalWidth) {
        const c = document.createElement("canvas"); c.width = el.naturalWidth; c.height = el.naturalHeight;
        c.getContext("2d").drawImage(el, 0, 0); b64 = c.toDataURL("image/png").split(",")[1];
      }
    } catch { b64 = null; } // tainted: cross-origin
    if (b64) {
      images[ref] = { b64 };
    } else if (src) {
      pending.push((async () => {
        let fetched = null;
        try {
          const r = await fetch(src, { mode: "cors" });
          if (r.ok) {
            const buf = new Uint8Array(await r.arrayBuffer());
            mime = r.headers.get("content-type") || mime;
            let s = ""; for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
            fetched = btoa(s);
          }
        } catch { fetched = null; }
        images[ref] = fetched && /^image\/(png|jpe?g|gif|webp)/.test(mime) ? { b64: fetched } : { clip };
      })());
    } else {
      images[ref] = { clip };
    }
    return { ref, fit };
  };

  const fitOf = (v) => ({ contain: "FIT", "scale-down": "FIT", none: "CROP" }[v] || "FILL");

  // flex container → auto-layout only when the browser's own positions match what Figma will compute
  const layoutFor = (el, cs, rect, kids) => {
    if (opts.autoLayout === "off" || !/flex$/.test(cs.display)) return null;
    const dir = cs.flexDirection.startsWith("column") ? "v" : "h";
    if (/reverse/.test(cs.flexDirection)) return null;
    const inflow = kids.filter((k) => !k.abs);
    if (!inflow.length) return null;
    const bl = px(cs.borderLeftWidth), bt = px(cs.borderTopWidth);
    const pad = [px(cs.paddingTop) + bt, px(cs.paddingRight) + px(cs.borderRightWidth), px(cs.paddingBottom) + px(cs.borderBottomWidth), px(cs.paddingLeft) + bl];
    const gapCss = px(dir === "h" ? cs.columnGap : cs.rowGap);
    const pos = (k) => (dir === "h" ? k.x : k.y), size = (k) => (dir === "h" ? k.w : k.h);
    const gaps = inflow.slice(1).map((k, i) => pos(k) - (pos(inflow[i]) + size(inflow[i])));
    const main = { "flex-start": "start", "flow-start": "start", start: "start", normal: "start", left: "start", "flex-end": "end", "flow-end": "end", end: "end", right: "end", center: "center", "space-between": "space-between" }[cs.justifyContent];
    if (!main) return null;
    const wrap = cs.flexWrap === "wrap";
    const tol = 1.5;
    if (!wrap) {
      if (gaps.some((g) => Math.abs(g - (main === "space-between" ? gaps[0] : gapCss)) > tol)) return null;
      if (main === "start" && Math.abs(pos(inflow[0]) - (dir === "h" ? pad[3] : pad[0])) > tol) return null;
    }
    // margins break the model (Figma has none)
    for (const k of inflow) if (k._margin > tol) return null;
    const counter = { "flex-start": "start", "flow-start": "start", start: "start", "flex-end": "end", "flow-end": "end", end: "end", center: "center", baseline: "baseline", stretch: "start", normal: "start" }[cs.alignItems] || "start";
    return { dir, gap: main === "space-between" ? 0 : r1(gapCss), pad: pad.map(r1), main, counter, wrap, counterGap: wrap ? r1(px(dir === "h" ? cs.rowGap : cs.columnGap)) : 0 };
  };

  const node = (el, parentRect, depth) => {
    if (nodeCount >= maxNodes) { counts.capped++; return null; }
    const tag = el.tagName;
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|META|LINK|HEAD)$/.test(tag)) return null;
    const cs = gcs(el);
    if (!visible(el, cs)) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 0.5 || rect.height < 0.5) {
      // zero-size wrappers (uncleared floats, height:0 boxes) still show their children, unless they clip
      if (!el.children.length || cs.overflow !== "visible") return null;
      const out = [];
      for (const c of el.children) { const k = node(c, parentRect, depth); if (Array.isArray(k)) out.push(...k); else if (k) out.push(k); }
      return out.length ? out : null;
    }
    nodeCount++;
    const base = {
      name: nameOf(el), x: r1(rect.left - parentRect.left), y: r1(rect.top - parentRect.top), w: r1(rect.width), h: r1(rect.height),
      opacity: px(cs.opacity) < 0.999 ? px(cs.opacity) : undefined,
      abs: /^(absolute|fixed)$/.test(cs.position) || undefined,
      _margin: Math.max(Math.abs(px(cs.marginTop)), Math.abs(px(cs.marginRight)), Math.abs(px(cs.marginBottom)), Math.abs(px(cs.marginLeft))),
    };

    if (el instanceof SVGElement) {
      if (tag.toLowerCase() !== "svg") return null;
      const cur = color(cs.color);
      counts.svgs++;
      if (skipSvgRe && skipSvgRe.test(el.getAttribute("data-name") || "")) {
        return { ...base, k: "svg", color: cur };
      }
      const clone = el.cloneNode(true);
      clone.setAttribute("width", rect.width); clone.setAttribute("height", rect.height);
      if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      let markup = new XMLSerializer().serializeToString(clone);
      if (cur) markup = markup.replace(/currentColor/g, cur.c);
      return { ...base, k: "svg", svg: markup };
    }

    const fills = [];
    const bg = color(cs.backgroundColor);
    if (bg) fills.push({ t: "solid", ...bg });
    if (cs.backgroundImage && cs.backgroundImage !== "none") {
      for (const layer of splitTop(cs.backgroundImage).reverse()) {
        const g = gradient(layer);
        if (g) fills.push(g);
        const u = /^url\(["']?(.*?)["']?\)$/.exec(layer);
        if (u) fills.push({ t: "image", ...imageRef(null, rect, u[1], cs.backgroundSize === "contain" ? "FIT" : "FILL") });
      }
    }
    const style = { fills, stroke: border(cs), radius: radius(cs, rect.width, rect.height), shadows: shadows(cs.boxShadow), clip: cs.overflow !== "visible" || undefined };

    if (tag === "IMG" || tag === "VIDEO" || tag === "CANVAS" || tag === "PICTURE") {
      const img = tag === "PICTURE" ? el.querySelector("img") : el;
      if (img && img.currentSrc && /\.svg(\?|$)/i.test(img.currentSrc)) {
        const out = { ...base, k: "frame", ...style, fills: [...fills] };
        const srcUrl = img.currentSrc;
        const fit = fitOf(cs.objectFit);
        pending.push((async () => {
          try {
            const r = await fetch(srcUrl);
            if (r.ok) {
              counts.svgs++;
              out.k = "svg"; out.svg = (await r.text()).replace(/<\?xml[^>]*>/, "");
              delete out.fills; delete out.stroke; delete out.radius; delete out.shadows; delete out.clip;
              return;
            }
          } catch { /* fall through */ }
          counts.images++;
          const ref = imageRef(img.tagName === "IMG" ? img : null, rect, srcUrl, fit);
          out.fills.push({ t: "image", ...ref });
        })());
        return out;
      }
      counts.images++;
      const ref = imageRef(img && img.tagName === "IMG" ? img : null, rect, img && img.currentSrc, fitOf(cs.objectFit));
      return { ...base, k: "frame", ...style, fills: [...fills, { t: "image", ...ref }] };
    }

    // form controls: a frame with their visible text
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(tag) && !(tag === "BUTTON" && el.children.length)) {
      const val = tag === "SELECT" ? (el.selectedOptions[0] ? el.selectedOptions[0].text : "") : tag === "BUTTON" ? el.innerText : (el.value || el.placeholder || "");
      counts.frames++;
      const out = { ...base, k: "frame", ...style, children: [] };
      if (val && el.type !== "checkbox" && el.type !== "radio" && el.type !== "range") {
        const f = fontOf(cs);
        if (!el.value && el.placeholder) { const ph = color(getComputedStyle(el, "::placeholder").color); if (ph) f.color = ph; }
        const pl = px(cs.paddingLeft) + px(cs.borderLeftWidth), pt = px(cs.paddingTop) + px(cs.borderTopWidth);
        const lh = f.lh || f.size * 1.25;
        const align = { center: "CENTER", right: "RIGHT", end: "RIGHT" }[cs.textAlign] || (tag === "BUTTON" ? "CENTER" : "LEFT");
        counts.texts++;
        out.children.push({ k: "text", name: "value", x: align === "CENTER" ? 0 : r1(pl), y: r1(tag === "TEXTAREA" ? pt : (rect.height - lh) / 2), w: r1(align === "CENTER" ? rect.width : rect.width - 2 * pl), h: r1(lh), text: { chars: val, segs: [{ s: 0, e: val.length, ...f }], align, single: tag !== "TEXTAREA" } });
      }
      return out;
    }

    // text-only element (inline descendants): one rich text node, in a frame only when it paints a box
    if (el.childNodes.length && isInlineOnly(el)) {
      const t = richText(el, rect, cs);
      if (!t) return style.fills.length || style.stroke ? (counts.frames++, { ...base, k: "frame", ...style }) : null;
      counts.texts++;
      const boxed = style.fills.length || style.stroke || style.radius || style.shadows.length || px(cs.paddingLeft) + px(cs.paddingTop) > 0;
      if (!boxed) return { ...base, ...t };
      // the text's own box inside the padded element
      const range = document.createRange(); range.selectNodeContents(el); const tr = range.getBoundingClientRect();
      counts.frames++;
      return { ...base, k: "frame", ...style, children: [{ ...t, x: r1(tr.left - rect.left), y: r1(tr.top - rect.top), w: r1(tr.width), h: r1(tr.height) }] };
    }

    // container
    const kids = [];
    for (const c of el.childNodes) {
      if (c.nodeType === Node.ELEMENT_NODE) { const k = node(c, rect, depth + 1); if (Array.isArray(k)) kids.push(...k); else if (k) kids.push(k); }
      else if (c.nodeType === Node.TEXT_NODE && clean(c.textContent)) {
        const range = document.createRange(); range.selectNode(c); const tr = range.getBoundingClientRect();
        if (tr.width > 0 && tr.height > 0) {
          const f = fontOf(cs); const s = transform(clean(c.textContent), f.tt);
          counts.texts++;
          kids.push({ k: "text", name: s.slice(0, 40), x: r1(tr.left - rect.left), y: r1(tr.top - rect.top), w: r1(tr.width), h: r1(tr.height), _margin: 0,
            text: { chars: s, segs: [{ s: 0, e: s.length, ...f }], align: "LEFT", single: tr.height < (f.lh || f.size * 1.25) * 1.6 } });
        }
      }
    }
    // a plain wrapper with one child and nothing painted collapses into that child
    if (!style.fills.length && !style.stroke && !style.shadows.length && !style.clip && kids.length === 1 && !base.opacity && depth > 0) {
      const k = kids[0]; k.x = r1(k.x + base.x); k.y = r1(k.y + base.y); k._margin = Math.max(k._margin || 0, base._margin); if (base.abs) k.abs = true;
      return k;
    }
    const layout = layoutFor(el, cs, rect, kids);
    if (layout) counts.autoLayouts++; else if (/flex$/.test(cs.display)) counts.absoluteFallbacks++;
    counts.frames++;
    return { ...base, k: "frame", ...style, layout: layout || undefined, children: kids };
  };

  const top = rootEl.getBoundingClientRect();
  let tree = node(rootEl, { left: top.left, top: top.top }, 0);
  while (pending.length) {
    const batch = pending.splice(0, pending.length);
    await Promise.all(batch);
  }
  if (Array.isArray(tree)) tree = { k: "frame", name: "group", x: 0, y: 0, w: Math.max(...tree.map((k) => k.x + k.w)), h: Math.max(...tree.map((k) => k.y + k.h)), fills: [], children: tree };
  if (!tree) return { error: "nothing visible to capture" };
  tree.x = 0; tree.y = 0;
  const strip = (n) => { delete n._margin; (n.children || []).forEach(strip); };
  strip(tree);
  if (rootEl === document.body) {
    tree.name = document.title || "page";
    // the page background lives on <html>/<body>; make sure the root frame paints it
    if (!tree.fills || !tree.fills.length) { const b = color(gcs(document.documentElement).backgroundColor) || color(gcs(document.body).backgroundColor); tree.fills = [b ? { t: "solid", ...b } : { t: "solid", c: "#ffffff", a: 1 }]; }
    tree.h = r1(Math.max(tree.h, document.documentElement.scrollHeight));
    tree.clip = true;
  }
  return { tree, images, counts, warnings, rect: { x: top.left + scrollX, y: top.top + scrollY, w: top.width, h: tree.h }, title: document.title };
}

// Runs in the SOURCE page before capturePage. Lazy images and scroll-triggered content only exist when
// the page is taller than the viewport; a page that fits, with its images decoded, has nothing to wait for.
export async function settlePage(opts) {
  const H = document.documentElement.scrollHeight;
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  const pending = () => [...document.images].some((i) => !i.complete);
  if ((opts && opts.skipScroll && !pending()) || (H <= innerHeight && !pending())) return H;
  for (let y = 0; y < H; y += innerHeight) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); }
  scrollTo(0, 0);
  await new Promise((r) => setTimeout(r, 400));
  return H;
}
