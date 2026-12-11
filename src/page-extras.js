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

  return {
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
  };
}
