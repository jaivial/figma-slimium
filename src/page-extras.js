// Page-side helpers for the tools figma-fork does not have. This function is serialised with
// toString() and runs inside the Figma tab with the real `figma` object: no closures over Node code.
export function pageExtras(figma) {
  const round2 = (v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v);
  const node = async (id) => {
    const n = await figma.getNodeByIdAsync(id);
    if (!n) throw new Error("node not found: " + id);
    return n;
  };
  const pageOf = (n) => { let p = n; while (p && p.type !== "PAGE") p = p.parent; return p; };
  const hex = (h) => {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(h || "").trim());
    if (!m) throw new Error("bad color: " + h + " (use #rgb, #rrggbb or #rrggbbaa)");
    let s = m[1];
    if (s.length === 3) s = s.split("").map((c) => c + c).join("");
    const v = (i) => parseInt(s.slice(i, i + 2), 16) / 255;
    return { color: { r: v(0), g: v(2), b: v(4) }, opacity: s.length === 8 ? v(6) : 1 };
  };
  const toHex = (c, a) => {
    const x = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
    return "#" + x(c.r) + x(c.g) + x(c.b) + (a !== undefined && a < 1 ? x(a) : "");
  };
  const slug = (s) => String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
  const b64 = (bytes) => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return btoa(s);
  };
  const walk = (root, fn, max) => {
    const stack = [root]; let n = 0;
    while (stack.length && n < max) {
      const x = stack.pop(); n++;
      if (fn(x) === false) continue;
      if ("children" in x) for (let i = x.children.length - 1; i >= 0; i--) stack.push(x.children[i]);
    }
    return n;
  };

  // Per-tab caches shared across buildFromDom calls (fonts never disappear mid-session;
  // variables/styles refresh after 60s or on invalidateCache / refreshTokens).
  let availFontsPromise = null;
  const loadedFonts = new Set();
  const fontResolveCache = new Map();
  let tokenCache = null;

  const getAvailFonts = () => {
    if (!availFontsPromise) {
      availFontsPromise = figma.listAvailableFontsAsync().then((list) => {
        const avail = new Map();
        for (const f of list) {
          const k = f.fontName.family.toLowerCase();
          if (!avail.has(k)) avail.set(k, { family: f.fontName.family, styles: new Set() });
          avail.get(k).styles.add(f.fontName.style);
        }
        return avail;
      }).catch((e) => { availFontsPromise = null; throw e; });
    }
    return availFontsPromise;
  };

  const getTokens = async (refresh) => {
    const now = Date.now();
    if (!refresh && tokenCache && now - tokenCache.ts < 60000) return tokenCache;
    const colorVars = new Map();
    const textStyles = [];
    const textStyleMap = new Map();
    const boundPaints = new Map();
    const cols = await figma.variables.getLocalVariableCollectionsAsync();
    const colById = new Map(cols.map((c) => [c.id, c]));
    for (const v of await figma.variables.getLocalVariablesAsync("COLOR")) {
      const col = colById.get(v.variableCollectionId);
      const val = col && v.valuesByMode[col.defaultModeId];
      if (val && val.r !== undefined) {
        const h = "#" + [val.r, val.g, val.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
        if (!colorVars.has(h)) colorVars.set(h, v);
      }
    }
    for (const s of await figma.getLocalTextStylesAsync()) {
      textStyles.push(s);
      const k = s.fontName.family + "|" + s.fontName.style + "|" + Math.round(s.fontSize * 100);
      if (!textStyleMap.has(k)) textStyleMap.set(k, s);
    }
    tokenCache = { ts: now, colorVars, textStyles, textStyleMap, boundPaints };
    return tokenCache;
  };

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const compiledCodeCache = new Map();
  const compileAsync = (sig, code) => {
    const key = sig + "\0" + code;
    let fn = compiledCodeCache.get(key);
    if (!fn) {
      if (compiledCodeCache.size > 16) compiledCodeCache.clear();
      fn = new AsyncFunction(...sig.split(","), code);
      compiledCodeCache.set(key, fn);
    }
    return fn;
  };

  const api = {
    async pages() {
      return figma.root.children.map((p) => ({ id: p.id, name: p.name, current: p === figma.currentPage }));
    },

    async setPage(ref) {
      const p = figma.root.children.find((x) => x.id === ref || x.name === ref) ||
        figma.root.children.find((x) => x.name.toLowerCase().includes(String(ref).toLowerCase()));
      if (!p) throw new Error("no page " + ref + "; pages: " + figma.root.children.map((x) => x.name).join(", "));
      await figma.setCurrentPageAsync(p);
      return { id: p.id, name: p.name };
    },

    async select(ids, zoom) {
      const nodes = [];
      for (const id of ids) nodes.push(await node(id));
      const page = nodes.length ? pageOf(nodes[0]) : figma.currentPage;
      if (nodes.some((n) => pageOf(n) !== page)) throw new Error("nodes are on different pages");
      if (page !== figma.currentPage) await figma.setCurrentPageAsync(page);
      figma.currentPage.selection = nodes;
      if (zoom && nodes.length) figma.viewport.scrollAndZoomIntoView(nodes);
      return { page: page.name, selected: nodes.map((n) => ({ id: n.id, name: n.name, type: n.type })) };
    },

    // Dev Mode CSS, per node, as Figma itself generates it.
    async css(id, recursive, maxNodes) {
      const root = await node(id);
      const out = [];
      const list = [];
      walk(root, (n) => { list.push(n); return !!recursive; }, maxNodes || 300);
      for (const n of list) {
        if (typeof n.getCSSAsync !== "function") continue;
        try { out.push({ id: n.id, name: n.name, type: n.type, css: await n.getCSSAsync() }); }
        catch (e) { out.push({ id: n.id, name: n.name, error: String(e && e.message || e) }); }
      }
      return { count: out.length, nodes: out };
    },

    // Variables (+ paint/text styles) as design tokens.
    async tokens(format, mode) {
      const cols = await figma.variables.getLocalVariableCollectionsAsync();
      const vars = await figma.variables.getLocalVariablesAsync();
      const byId = new Map(vars.map((v) => [v.id, v]));
      const name = (v) => slug(v.name.replace(/\//g, "-"));
      // the CSS custom property of a variable; Tailwind v4 wants colors under --color-*
      const cssVar = (v) => {
        const n = name(v);
        return format === "tailwind" && v.resolvedType === "COLOR" && !n.startsWith("color-") ? "color-" + n : n;
      };
      const value = (v, modeId) => {
        const raw = v.valuesByMode[modeId];
        if (raw && typeof raw === "object" && raw.type === "VARIABLE_ALIAS") {
          const t = byId.get(raw.id);
          if (!t) return null;
          return format === "dtcg" ? "{" + t.name.replace(/\//g, ".") + "}" : "var(--" + cssVar(t) + ")";
        }
        if (v.resolvedType === "COLOR" && raw) return toHex(raw, raw.a);
        if (v.resolvedType === "FLOAT") return format === "dtcg" ? raw : (/(opacity|weight|z|ratio|line-?height)/i.test(v.name) ? String(raw) : raw + "px");
        return raw;
      };
      const out = { collections: [] };
      for (const c of cols) {
        const modes = mode ? c.modes.filter((m) => m.name === mode || m.modeId === mode) : c.modes;
        const entry = { name: c.name, modes: [] };
        for (const m of modes) {
          const list = c.variableIds.map((id) => byId.get(id)).filter(Boolean)
            .map((v) => ({ name: v.name, cssName: cssVar(v), type: v.resolvedType, value: value(v, m.modeId) }));
          entry.modes.push({ name: m.name, variables: list });
        }
        out.collections.push(entry);
      }
      const paints = (await figma.getLocalPaintStylesAsync()).map((s) => {
        const p = s.paints[0];
        return { name: s.name, cssName: slug(s.name.replace(/\//g, "-")), value: p && p.type === "SOLID" ? toHex(p.color, p.opacity) : null };
      }).filter((s) => s.value);
      const texts = (await figma.getLocalTextStylesAsync()).map((s) => ({
        name: s.name, cssName: slug(s.name.replace(/\//g, "-")), fontFamily: s.fontName.family, fontStyle: s.fontName.style,
        fontSize: s.fontSize, lineHeight: s.lineHeight && s.lineHeight.unit !== "AUTO" ? s.lineHeight : null,
        letterSpacing: s.letterSpacing,
      }));
      out.paintStyles = paints; out.textStyles = texts;

      if (format === "json") return out;
      if (format === "dtcg") {
        const doc = {};
        const put = (path, tok) => { let o = doc; const parts = path.split("/"); for (const p of parts.slice(0, -1)) o = o[p] = o[p] || {}; o[parts[parts.length - 1]] = tok; };
        const typeOf = (t) => ({ COLOR: "color", FLOAT: "number", STRING: "string", BOOLEAN: "boolean" })[t] || "string";
        for (const c of out.collections) for (const m of c.modes) for (const v of m.variables)
          put((c.modes.length > 1 ? c.name + "/" + m.name + "/" : c.name + "/") + v.name, { $type: typeOf(v.type), $value: v.value });
        for (const s of paints) put("styles/" + s.name, { $type: "color", $value: s.value });
        for (const s of texts) put("typography/" + s.name, { $type: "typography", $value: { fontFamily: s.fontFamily, fontWeight: s.fontStyle, fontSize: s.fontSize + "px" } });
        return { format, content: JSON.stringify(doc, null, 2) };
      }
      // css | tailwind
      const lines = [];
      const block = (sel, decls) => { if (decls.length) lines.push(sel + " {", ...decls.map((d) => "  " + d), "}", ""); };
      for (const c of out.collections) {
        c.modes.forEach((m, i) => {
          const decls = m.variables.filter((v) => v.value !== null && v.value !== undefined && typeof v.value !== "boolean")
            .map((v) => "--" + v.cssName + ": " + v.value + ";");
          // first mode is the default; the others apply under [data-theme="mode"]
          const sel = i === 0 ? (format === "tailwind" ? "@theme" : ":root") : "[data-theme=\"" + slug(m.name) + "\"]";
          block(sel, decls);
        });
      }
      const sdecls = paints.map((s) => "--" + (format === "tailwind" ? "color-" : "") + s.cssName + ": " + s.value + ";")
        .concat(texts.map((s) => "--" + (format === "tailwind" ? "text-" : "font-") + s.cssName + ": " + s.fontSize + "px;"));
      block(format === "tailwind" ? "@theme" : ":root", sdecls);
      return { format, content: (format === "tailwind" ? "@import \"tailwindcss\";\n\n" : "") + lines.join("\n") };
    },

    // Image fills and vector icons of a subtree, as files for the code side.
    async assets(id, opts) {
      const root = await node(id);
      const max = (opts && opts.maxAssets) || 200;
      const want = new Set((opts && opts.kinds) || ["images", "icons"]);
      const items = []; const seen = new Set();
      const list = [];
      const iconish = (n) => n !== root && (/^(VECTOR|BOOLEAN_OPERATION|STAR|POLYGON|LINE)$/.test(n.type) || (n.type !== "TEXT" && /(^|[\s/_-])(icon|ic|logo|svg)([\s/_-]|$)/i.test(n.name)));
      walk(root, (n) => { list.push(n); return !(want.has("icons") && iconish(n)); }, 5000);
      for (const n of list) {
        if (items.length >= max) break;
        if (want.has("images") && "fills" in n && Array.isArray(n.fills)) {
          for (const f of n.fills) {
            if (f.type !== "IMAGE" || !f.imageHash || seen.has(f.imageHash) || f.visible === false) continue;
            seen.add(f.imageHash);
            const img = figma.getImageByHash(f.imageHash);
            if (!img) continue;
            const bytes = await img.getBytesAsync();
            const ext = bytes[0] === 0x89 ? "png" : bytes[0] === 0xff ? "jpg" : bytes[0] === 0x47 ? "gif" : bytes[0] === 0x52 ? "webp" : "bin";
            const size = await img.getSizeAsync().catch(() => null);
            items.push({ kind: "image", nodeId: n.id, nodeName: n.name, hash: f.imageHash, ext, width: size && size.width, height: size && size.height, base64: b64(bytes) });
          }
        }
        const isIcon = n !== root && (/^(VECTOR|BOOLEAN_OPERATION|STAR|POLYGON|LINE)$/.test(n.type) ||
          (n.type !== "TEXT" && /(^|[\s/_-])(icon|ic|logo|svg)([\s/_-]|$)/i.test(n.name)));
        if (want.has("icons") && isIcon && !seen.has(n.id)) {
          seen.add(n.id);
          const svg = await n.exportAsync({ format: "SVG" });
          items.push({ kind: "icon", nodeId: n.id, nodeName: n.name, ext: "svg", width: round2(n.width), height: round2(n.height), base64: b64(svg) });
        }
      }
      return { root: { id: root.id, name: root.name }, count: items.length, truncated: items.length >= max, items };
    },

    async update(updates) {
      const results = [];
      for (const u of updates) {
        try {
          const n = await node(u.id);
          if (u.name !== undefined) n.name = String(u.name);
          if (u.visible !== undefined) n.visible = !!u.visible;
          if (u.opacity !== undefined) n.opacity = Number(u.opacity);
          if (u.width !== undefined || u.height !== undefined) {
            if (!("resize" in n)) throw new Error("node cannot be resized");
            n.resize(u.width !== undefined ? Number(u.width) : n.width, u.height !== undefined ? Number(u.height) : n.height);
          }
          if (u.fill !== undefined) {
            if (!("fills" in n)) throw new Error("node has no fills");
            if (u.fill === null || u.fill === "none") n.fills = [];
            else { const c = hex(u.fill); n.fills = [{ type: "SOLID", color: c.color, opacity: c.opacity }]; }
          }
          if (u.stroke !== undefined) {
            if (!("strokes" in n)) throw new Error("node has no strokes");
            if (u.stroke === null || u.stroke === "none") n.strokes = [];
            else { const c = hex(u.stroke); n.strokes = [{ type: "SOLID", color: c.color, opacity: c.opacity }]; }
          }
          if (u.strokeWeight !== undefined) n.strokeWeight = Number(u.strokeWeight);
          if (u.cornerRadius !== undefined) n.cornerRadius = Number(u.cornerRadius);
          if (u.layoutSizingHorizontal) n.layoutSizingHorizontal = u.layoutSizingHorizontal;
          if (u.layoutSizingVertical) n.layoutSizingVertical = u.layoutSizingVertical;
          results.push({ id: n.id, name: n.name, ok: true });
        } catch (e) {
          results.push({ id: u.id, ok: false, error: String(e && e.message || e) });
        }
      }
      return { results, failed: results.filter((r) => !r.ok).length };
    },

    async remove(ids) {
      const out = [];
      for (const id of ids) {
        const n = await figma.getNodeByIdAsync(id);
        if (!n) { out.push({ id, ok: false, error: "not found" }); continue; }
        if (n.type === "PAGE" || n.type === "DOCUMENT") { out.push({ id, ok: false, error: "refusing to delete a " + n.type }); continue; }
        const name = n.name; n.remove(); out.push({ id, name, ok: true });
      }
      return { removed: out.filter((r) => r.ok).length, results: out };
    },

    async duplicate(ids, offset) {
      const out = [];
      for (const id of ids) {
        const n = await node(id);
        const c = n.clone();
        if (offset && "x" in c) { c.x = n.x + (offset.x || 0); c.y = n.y + (offset.y || 0); }
        out.push({ from: id, id: c.id, name: c.name });
      }
      return { created: out };
    },

    async createComponent(id, name) {
      const n = await node(id);
      const c = figma.createComponentFromNode(n);
      if (name) c.name = name;
      return { id: c.id, name: c.name, key: c.key };
    },

    async createInstance(p) {
      let comp;
      if (p.componentKey) comp = await figma.importComponentByKeyAsync(p.componentKey);
      else {
        comp = await node(p.componentId);
        if (comp.type === "COMPONENT_SET") comp = comp.defaultVariant;
        if (comp.type !== "COMPONENT") throw new Error(p.componentId + " is a " + comp.type + ", not a component");
      }
      const inst = comp.createInstance();
      if (p.parentId) (await node(p.parentId)).appendChild(inst);
      if (p.position) { inst.x = p.position.x; inst.y = p.position.y; }
      if (p.properties) inst.setProperties(p.properties);
      return { id: inst.id, name: inst.name, component: comp.name };
    },

    async setInstanceProps(id, props) {
      const n = await node(id);
      if (n.type !== "INSTANCE") throw new Error(id + " is a " + n.type + ", not an instance");
      if (props && Object.keys(props).length) n.setProperties(props);
      const defs = n.componentProperties;
      return { id: n.id, name: n.name, properties: Object.fromEntries(Object.entries(defs).map(([k, v]) => [k, v.value])) };
    },

    invalidateCache() {
      tokenCache = null;
      return { ok: true };
    },

    async evalFast(code, arg) {
      const fn = new AsyncFunction("figma", "arg", "extras", code);
      const result = await fn(figma, arg, api);
      try {
        return result === undefined ? null : JSON.parse(JSON.stringify(result));
      } catch {
        return String(result);
      }
    },

    async buildFromDomBatch(items, opts) {
      opts = opts || {};
      if (opts.buildCode) {
        const fn = compileAsync("figma,items,extras", opts.buildCode);
        const result = await fn(figma, items, api);
        try {
          return result === undefined ? null : JSON.parse(JSON.stringify(result));
        } catch {
          return String(result);
        }
      }
      const postFn = opts.postCode ? compileAsync("figma,root,item,extras", opts.postCode) : null;
      const results = [];
      for (const it of items) {
        const built = await api.buildFromDom(it.tree, it.images, it.options);
        let post = null;
        if (postFn) {
          const root = await figma.getNodeByIdAsync(built.rootId);
          post = await postFn(figma, root, it, api);
        }
        if (it.options && it.options.removeId) {
          const old = await figma.getNodeByIdAsync(it.options.removeId);
          if (old && old.id !== built.rootId) old.remove();
        }
        results.push(post !== null && post !== undefined ? { ...built, post } : built);
      }
      return results;
    },

    // code_to_figma: build the captured DOM tree (src/capture.js) as Figma nodes.
    async buildFromDom(tree, images, o) {
      o = o || {};
      const report = { created: 0, texts: 0, images: 0, svgs: 0, autoLayouts: 0, fontsSubstituted: {}, tokensBound: 0, stylesBound: 0, warnings: [] };
      const rgb = (c) => { const h = c.replace("#", ""); return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255 }; };

      // fonts: the real family/style when Figma has it, else Inter (reported)
      const avail = await getAvailFonts();
      const WEIGHTS = { 100: ["Thin", "Hairline"], 200: ["ExtraLight", "Extra Light", "UltraLight"], 300: ["Light"], 400: ["Regular", "Normal", "Book", "Roman"], 500: ["Medium"], 600: ["SemiBold", "Semi Bold", "DemiBold", "Demi Bold"], 700: ["Bold"], 800: ["ExtraBold", "Extra Bold", "UltraBold", "Heavy"], 900: ["Black", "Heavy"] };
      // web font files often register a family per face ("SourceSansProBold", "Flux-Regular"):
      // read weight/italic out of the name and look the real family up ("Source Sans Pro")
      const SUFFIX = /[-_ ]?(Thin|Hairline|ExtraLight|UltraLight|Light|Regular|Normal|Book|Roman|Medium|SemiBold|DemiBold|Bold|ExtraBold|UltraBold|Heavy|Black)?[-_ ]?(Italic|Oblique)?$/i;
      const SUFFIX_W = { thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400, roman: 400, medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, heavy: 900, black: 900 };
      const GENERIC_FALLBACK = { serif: ["Noto Serif", "Source Serif Pro", "Merriweather", "Lora", "Georgia"], monospace: ["Roboto Mono", "Source Code Pro", "JetBrains Mono", "IBM Plex Mono", "Fira Code"], cursive: ["Caveat", "Dancing Script"], "sans-serif": ["Inter"] };
      const variantsOf = (family) => {
        const out = [family];
        const m = SUFFIX.exec(family); let base = family, w = null, it = false;
        if (m && (m[1] || m[2]) && m.index > 0) { base = family.slice(0, m.index); w = m[1] ? SUFFIX_W[m[1].toLowerCase()] : null; it = !!m[2]; }
        const spaced = base.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim();
        for (const f of [base, spaced, spaced.replace(/ Pro$/, " 3")]) if (f && !out.includes(f)) out.push(f);
        return { names: out, w, it };
      };
      const fontFor = async (family, weight, italic, generic) => {
        const key = family + "|" + weight + "|" + italic + "|" + generic;
        let entry = fontResolveCache.get(key);
        if (!entry) {
          const v = variantsOf(family);
          let rw = weight, ri = italic;
          if (v.w && rw === 400) rw = v.w;
          if (v.it) ri = true;
          const pick = (fam) => {
            const e = avail.get(String(fam).toLowerCase()); if (!e) return null;
            const w = Math.min(900, Math.max(100, Math.round(rw / 100) * 100));
            const order = [w, w + 100, w - 100, w + 200, w - 200, 400, 700].filter((x) => x >= 100 && x <= 900);
            for (const ww of order) for (const base of WEIGHTS[ww]) {
              const cands = ri ? [base + " Italic", base === "Regular" ? "Italic" : null] : [base];
              for (const st of cands) if (st && e.styles.has(st)) return { family: e.family, style: st };
            }
            return e.styles.has("Regular") ? { family: e.family, style: "Regular" } : { family: e.family, style: [...e.styles][0] };
          };
          let f = null, sub = null;
          for (const name of v.names) { f = pick(name); if (f) break; }
          if (!f) {
            for (const name of GENERIC_FALLBACK[generic] || GENERIC_FALLBACK["sans-serif"]) { f = pick(name); if (f) break; }
            if (!f) f = pick("Inter") || { family: "Inter", style: "Regular" };
            sub = f.family;
          }
          entry = { font: f, sub };
          fontResolveCache.set(key, entry);
        }
        if (entry.sub) report.fontsSubstituted[family] = entry.sub;
        const f = entry.font;
        const k = f.family + "|" + f.style;
        if (!loadedFonts.has(k)) { await figma.loadFontAsync(f); loadedFonts.add(k); }
        return f;
      };

      // optional: bind colors to local color variables and texts to text styles
      let colorVars = null, textStyleMap = null, boundPaints = null;
      if (o.useTokens !== false) {
        try {
          const tok = await getTokens(!!o.refreshTokens);
          colorVars = tok.colorVars;
          textStyleMap = tok.textStyleMap;
          boundPaints = tok.boundPaints;
        } catch (e) { report.warnings.push("tokens: " + e.message); }
      }
      const solid = (c, a) => {
        const op = a === undefined ? 1 : a;
        const low = c.toLowerCase();
        if (colorVars) {
          const v = colorVars.get(low);
          if (v) {
            const pk = low + "|" + op;
            let bp = boundPaints.get(pk);
            if (!bp) {
              bp = figma.variables.setBoundVariableForPaint({ type: "SOLID", color: rgb(low), opacity: op }, "color", v);
              boundPaints.set(pk, bp);
            }
            report.tokensBound++;
            return bp;
          }
        }
        return { type: "SOLID", color: rgb(low), opacity: op };
      };
      const gradientPaint = (g, w, h) => {
        // CSS: angle 0 = towards the top, clockwise; the gradient line spans |w sin| + |h cos| through the centre.
        // Figma: gradientTransform maps node space (0..1) to gradient space, where the line runs (0,.5) → (1,.5).
        w = w || 1; h = h || 1;
        const th = g.angle * Math.PI / 180, dx = Math.sin(th), dy = -Math.cos(th);
        const L = Math.abs(w * dx) + Math.abs(h * dy);
        const S = { x: (w / 2 - dx * L / 2) / w, y: (h / 2 - dy * L / 2) / h }, E = { x: (w / 2 + dx * L / 2) / w, y: (h / 2 + dy * L / 2) / h };
        const D = { x: E.x - S.x, y: E.y - S.y };
        const P = { x: -(D.y * h) / w, y: (D.x * w) / h }; // perpendicular in pixel space, back to node space
        const a = D.x, b = P.x, c = S.x - 0.5 * P.x, d = D.y, e = P.y, f = S.y - 0.5 * P.y; // gradient → node
        const det = a * e - b * d || 1e-9;
        return { type: "GRADIENT_LINEAR",
          gradientTransform: [[e / det, -b / det, (b * f - e * c) / det], [-d / det, a / det, (d * c - a * f) / det]],
          gradientStops: g.stops.map((s) => ({ position: Math.min(1, Math.max(0, s.p)), color: { ...rgb(s.c), a: s.a } })) };
      };
      const imageHashes = new Map();
      const imagePaint = (f) => {
        const img = images[f.ref];
        if (!img || !img.b64) { report.warnings.push("image " + f.ref + " missing"); return null; }
        let hash = imageHashes.get(f.ref);
        if (!hash) {
          const bytes = Uint8Array.from(atob(img.b64), (c) => c.charCodeAt(0));
          try { hash = figma.createImage(bytes).hash; } catch (e) { report.warnings.push("image " + f.ref + ": " + e.message); return null; }
          imageHashes.set(f.ref, hash);
        }
        report.images++;
        return { type: "IMAGE", imageHash: hash, scaleMode: f.fit || "FILL" };
      };
      const paints = (fills, w, h) => (fills || []).map((f) => f.t === "solid" ? solid(f.c, f.a) : f.t === "linear" ? gradientPaint(f, w, h) : f.t === "image" ? imagePaint(f) : null).filter(Boolean);

      const applyBox = (n, d) => {
        if (d.fills && d.fills.length) n.fills = paints(d.fills, d.w, d.h);
        if (d.stroke) {
          n.strokes = [solid(d.stroke.c, d.stroke.a)];
          if (d.stroke.sides && "strokeTopWeight" in n) { [n.strokeTopWeight, n.strokeRightWeight, n.strokeBottomWeight, n.strokeLeftWeight] = d.stroke.sides; }
          else if (d.stroke.w !== 1) n.strokeWeight = d.stroke.w;
        }
        if (d.radius && "topLeftRadius" in n) {
          const r = d.radius;
          if (r[0] === r[1] && r[0] === r[2] && r[0] === r[3]) { if (r[0]) n.cornerRadius = r[0]; }
          else { if (r[0]) n.topLeftRadius = r[0]; if (r[1]) n.topRightRadius = r[1]; if (r[2]) n.bottomRightRadius = r[2]; if (r[3]) n.bottomLeftRadius = r[3]; }
        }
        if (d.shadows && d.shadows.length) n.effects = d.shadows.map((s) => ({ type: s.inset ? "INNER_SHADOW" : "DROP_SHADOW", color: { ...rgb(s.c), a: s.a }, offset: { x: s.x, y: s.y }, radius: s.blur, spread: s.spread, visible: true, blendMode: "NORMAL" }));
        if (d.opacity !== undefined && d.opacity !== 1) n.opacity = d.opacity;
        if (d.clip && "clipsContent" in n) n.clipsContent = true;
      };

      const buildText = async (d) => {
        const t = figma.createText();
        const segs = d.text.segs.length ? d.text.segs : [{ s: 0, e: d.text.chars.length, family: "Inter", weight: 400, size: 16, color: { c: "#000000", a: 1 } }];
        const first = await fontFor(segs[0].family, segs[0].weight, segs[0].italic, segs[0].generic);
        t.fontName = first;
        t.characters = d.text.chars;
        if (segs.length === 1 && segs[0].s === 0 && segs[0].e === d.text.chars.length) {
          const g = segs[0];
          t.fontSize = Math.max(1, g.size);
          t.fills = [solid(g.color.c, g.color.a)];
          if (g.lh) t.lineHeight = { unit: "PIXELS", value: g.lh };
          if (g.ls) t.letterSpacing = { unit: "PIXELS", value: g.ls };
          if (g.deco) t.textDecoration = g.deco;
        } else {
          for (const g of segs) {
            if (g.e <= g.s) continue;
            t.setRangeFontName(g.s, g.e, await fontFor(g.family, g.weight, g.italic, g.generic));
            t.setRangeFontSize(g.s, g.e, Math.max(1, g.size));
            t.setRangeFills(g.s, g.e, [solid(g.color.c, g.color.a)]);
            if (g.lh) t.setRangeLineHeight(g.s, g.e, { unit: "PIXELS", value: g.lh });
            if (g.ls) t.setRangeLetterSpacing(g.s, g.e, { unit: "PIXELS", value: g.ls });
            if (g.deco) t.setRangeTextDecoration(g.s, g.e, g.deco);
          }
        }
        if (d.text.align && d.text.align !== "LEFT") t.textAlignHorizontal = d.text.align;
        if (d.text.single) {
          const extra = d.w - t.width; // keep the visual anchor of centred / right-aligned text
          d.x += d.text.align === "CENTER" ? extra / 2 : d.text.align === "RIGHT" ? extra : 0;
          d.y += (d.h - t.height) / 2;
        } else { t.textAutoResize = "HEIGHT"; t.resizeWithoutConstraints(Math.max(1, d.w + 1), Math.max(1, d.h)); }
        // a whole-node text style that matches exactly
        if (segs.length === 1 && textStyleMap && textStyleMap.size) {
          const g = segs[0];
          const st = textStyleMap.get(first.family + "|" + first.style + "|" + Math.round(g.size * 100));
          if (st) {
            try { t.textStyleId = st.id; report.stylesBound++; }
            catch { try { await t.setTextStyleIdAsync(st.id); report.stylesBound++; } catch { /* keep raw */ } }
          }
        }
        report.texts++;
        return t;
      };

      const parent = o.parentId ? await node(o.parentId) : figma.currentPage;
      const scratch = figma.createFrame();
      parent.appendChild(scratch);
      scratch.x = -50000; scratch.y = -50000; scratch.fills = []; scratch.clipsContent = false;
      const tplFrame = figma.createFrame();
      scratch.appendChild(tplFrame);
      tplFrame.fills = []; tplFrame.clipsContent = false;

      const build = async (d, par, parentAuto) => {
        let n;
        if (d.k === "text") n = await buildText(d);
        else if (d.k === "svg") {
          if (d.svg) {
            try { n = figma.createNodeFromSvg(d.svg); n.resizeWithoutConstraints(Math.max(0.01, d.w), Math.max(0.01, d.h)); report.svgs++; }
            catch (e) { n = tplFrame.clone(); n.resizeWithoutConstraints(Math.max(0.01, d.w), Math.max(0.01, d.h)); report.warnings.push("svg " + d.name + ": " + e.message); }
          } else {
            n = tplFrame.clone(); n.resizeWithoutConstraints(Math.max(0.01, d.w), Math.max(0.01, d.h));
          }
        } else {
          n = tplFrame.clone();
          n.resizeWithoutConstraints(Math.max(0.01, d.w), Math.max(0.01, d.h));
          applyBox(n, d);
        }
        if (d.name) n.name = d.name;
        par.appendChild(n);
        report.created++;
        if (parentAuto && d.abs) n.layoutPositioning = "ABSOLUTE";
        if (!parentAuto || d.abs) { if (d.x || d.abs) n.x = d.x || 0; if (d.y || d.abs) n.y = d.y || 0; }
        if (d.k === "frame") {
          const L = d.layout;
          if (L) {
            n.layoutMode = L.dir === "v" ? "VERTICAL" : "HORIZONTAL";
            n.primaryAxisSizingMode = "FIXED"; n.counterAxisSizingMode = "FIXED";
            if (L.gap) n.itemSpacing = L.gap;
            if (L.pad[0]) n.paddingTop = L.pad[0];
            if (L.pad[1]) n.paddingRight = L.pad[1];
            if (L.pad[2]) n.paddingBottom = L.pad[2];
            if (L.pad[3]) n.paddingLeft = L.pad[3];
            const pa = { start: "MIN", center: "CENTER", end: "MAX", "space-between": "SPACE_BETWEEN" }[L.main] || "MIN";
            const ca = { start: "MIN", center: "CENTER", end: "MAX", baseline: "BASELINE" }[L.counter] || "MIN";
            if (pa !== "MIN") n.primaryAxisAlignItems = pa;
            if (ca !== "MIN") n.counterAxisAlignItems = ca;
            if (L.wrap) { n.layoutWrap = "WRAP"; if (L.counterGap) n.counterAxisSpacing = L.counterGap; }
            n.resizeWithoutConstraints(Math.max(0.01, d.w), Math.max(0.01, d.h));
            report.autoLayouts++;
          }
          for (const c of d.children || []) await build(c, n, !!L);
          if (L) for (const c of n.children) if (c.type === "TEXT" && c.layoutPositioning !== "ABSOLUTE") { try { c.layoutSizingHorizontal = "FIXED"; c.layoutSizingVertical = "FIXED"; } catch { /* text hug */ } }
        }
        return n;
      };

      let x = o.position && o.position.x, y = o.position && o.position.y;
      if (x === undefined && !o.parentId) {
        // to the right of everything on the page
        let maxX = 0; for (const c of figma.currentPage.children) maxX = Math.max(maxX, c.x + c.width);
        x = figma.currentPage.children.length ? Math.ceil((maxX + 200) / 8) * 8 : 0; y = 0;
      }
      let root;
      try {
        root = await build({ ...tree, x: x || 0, y: y || 0, name: o.name || tree.name }, parent, false);
      } finally {
        scratch.remove();
      }
      if (!o.parentId) { figma.currentPage.selection = [root]; figma.viewport.scrollAndZoomIntoView([root]); }
      let post = undefined;
      if (o.postCode) {
        const fn = new AsyncFunction("figma", "root", "extras", o.postCode);
        post = await fn(figma, root, api);
      }
      if (o.removeId) {
        const old = await figma.getNodeByIdAsync(o.removeId);
        if (old && old.id !== root.id) old.remove();
      }
      const out = { rootId: root.id, name: root.name, page: figma.currentPage.name, width: Math.round(root.width), height: Math.round(root.height), ...report };
      if (post !== undefined) out.post = post;
      return out;
    },
  };
  return api;
}
