#!/usr/bin/env python3
"""End-to-end check against a real Figma file. Every write goes to a temporary page that is deleted
at the end (also on failure); the file's own content is only read.

  FIGMA_FILE_URL=https://www.figma.com/design/KEY/...  python3 tests/e2e.py
  (the browser must be running: scripts/start.sh, or FIGMA_ENGINE set for auto-start)
"""
import base64, json, os, struct, subprocess, sys, tempfile, time, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
URL = os.environ.get("FIGMA_FILE_URL") or sys.exit("set FIGMA_FILE_URL")
WD = tempfile.mkdtemp(prefix="fsl-e2e-")
p = subprocess.Popen([os.path.join(HERE, "..", "bin", "figma-slimium")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=WD)
seq = 0
fails = []


def rpc(method, params=None):
    global seq
    seq += 1
    p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": seq, "method": method, "params": params or {}}) + "\n")
    p.stdin.flush()
    while True:
        r = json.loads(p.stdout.readline())
        if r.get("id") == seq:
            return r


def call(tool, expect_ok=True, **args):
    t = time.time()
    r = rpc("tools/call", {"name": tool, "arguments": args})["result"]
    text = next((c["text"] for c in r["content"] if c["type"] == "text"), "")
    image = next((c for c in r["content"] if c["type"] == "image"), None)
    try:
        data = json.loads(text)
    except ValueError:
        data = text
    good = r.get("isError", False) != expect_ok
    print(("ok  " if good else "FAIL"), f"{tool:24} {(time.time() - t) * 1000:7.0f} ms", ("[image]" if image else ""), str(data)[:90].replace("\n", " "))
    if not good:
        fails.append(tool)
    return data


def tiny_png():
    raw = b"".join(b"\x00" + b"\xff\x00\x00" * 4 for _ in range(4))
    ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b"")


rpc("initialize")
page = None
try:
    opened = call("open_file", url=URL)
    call("list_files")
    meta = call("get_metadata")
    home = meta["currentPageName"]
    for tool in ["get_design_context", "get_selection", "get_styles", "get_variable_defs", "get_annotations"]:
        call(tool)
    page = call("execute_code", code='const p = figma.createPage(); p.name = "fsl-e2e"; return p.id;')["result"]
    call("set_page", page="fsl-e2e")
    built = call("build_from_spec", position={"x": 0, "y": 0}, spec={"type": "auto", "dir": "v", "gap": 16, "pad": 24, "name": "Card", "fill": "#F4F5F7", "radius": 12, "children": [
        {"type": "text", "name": "Title", "text": {"chars": "Hello", "size": 24, "weight": "bold"}},
        {"type": "text", "name": "Body", "text": {"chars": "Body copy", "size": 14}},
        {"type": "rectangle", "name": "icon/star", "w": 24, "h": 24, "fill": "#1D63E2"}]})
    card = built["rootId"]
    kids = [k["id"] for k in call("get_node", nodeId=card).get("children", [])]
    title, body, icon = kids[:3]
    img = call("execute_code", code="const b=Uint8Array.from(atob('%s'),c=>c.charCodeAt(0)); const r=figma.createRectangle(); r.name='hero photo'; r.resize(64,64); r.fills=[{type:'IMAGE',imageHash:figma.createImage(b).hash,scaleMode:'FILL'}]; (await figma.getNodeByIdAsync('%s')).appendChild(r); return r.id;" % (base64.b64encode(tiny_png()).decode(), card))["result"]
    call("get_nodes_info", nodeIds=[card, title])
    call("get_layout_context", nodeId=card)
    call("scan_text_nodes", nodeId=card)
    call("scan_nodes_by_types", nodeId=card, types=["TEXT"])
    call("search_nodes", query="Card")
    call("select_nodes", nodeIds=[card])
    call("get_css", nodeId=card, recursive=True)
    call("export_code", nodeId=card)
    for fw in ["HTML", "Tailwind", "Flutter", "SwiftUI", "Compose"]:
        call("figma_to_code", nodeIds=[card], framework=fw)
    call("figma_to_code", nodeIds=[card], framework="HTML", options={"embedImages": True}, outputPath="card.html")
    for fmt in ["css", "tailwind", "dtcg", "json"]:
        call("export_tokens", format=fmt, outputPath="tokens." + fmt)
    assets = call("export_assets", nodeId=card, outputDir="assets")
    if not (isinstance(assets, dict) and {f["kind"] for f in assets["files"]} == {"image", "icon"}):
        fails.append("export_assets kinds")
    diff = call("visual_diff", nodeId=card, htmlFile="card.html", outputDir="diff")
    if not (isinstance(diff, dict) and diff["mismatchRatio"] < 0.1):
        fails.append("visual_diff mismatch")
    c2f = call("code_to_figma", html='<div style="display:flex;gap:16px;padding:24px;background:#fff;border:1px solid #e5e7eb;border-radius:12px;font-family:Inter,sans-serif"><div style="width:48px;height:48px;border-radius:24px;background:linear-gradient(135deg,#2563eb,#7c3aed)"></div><div><div style="font-weight:600;font-size:16px">Ada Lovelace</div><div style="color:#6b7280;font-size:14px">First <b>programmer</b></div></div></div>', width=420, selector="body > div", outputDir="c2f")
    if not (isinstance(c2f, dict) and c2f.get("verify", {}).get("mismatchRatio", 1) < 0.05 and c2f.get("autoLayouts", 0) >= 1):
        fails.append("code_to_figma fidelity")
    call("get_screenshot", nodeIds=[card], inline=True)
    call("save_screenshots", items=[{"nodeId": card, "outputPath": "shots/card.png"}, {"nodeId": card, "outputPath": "shots/card.svg"}])
    call("capture_review", nodeId=card, outputPath="review-1.png")
    call("update_nodes", updates=[{"id": title, "name": "Heading"}, {"id": icon, "fill": "#E2401D", "cornerRadius": 6}])
    copy = call("duplicate_nodes", nodeIds=[card], offset={"x": 200, "y": 0})["created"][0]["id"]
    comp = call("create_component", nodeId=copy, name="E2E/Card")
    inst = call("create_instance", componentId=comp["id"], position={"x": 400, "y": 0})
    call("set_instance_properties", nodeId=inst["id"], properties={})
    call("set_text", nodeId=body, characters="Edited", fontSize=15)
    call("place_node", nodeId=inst["id"], position={"x": 640, "y": 40})
    call("align_nodes", nodeIds=[card, comp["id"]], mode="top")
    call("distribute_nodes", nodeIds=[card, comp["id"], inst["id"]], axis="horizontal", spacing=40)
    call("auto_layout", nodeIds=[card, comp["id"], inst["id"]], direction="horizontal", spacing=24, padding=16, hug="both")
    call("annotate_finding", nodeId=title, message="e2e finding", severity="nit")
    call("validate_layout", nodeId=card)
    call("export_visual_review", outputDir="review", pages=["fsl-e2e"])
    call("delete_nodes", nodeIds=[img])
    call("browser_screenshot")
    call("browser_eval", expression="figma.currentPage.name")
    call("slim_cli", argv=["tabs"])
    call("get_node", expect_ok=False, nodeId="999999:1")
finally:
    if page:
        call("execute_code", code='const p = await figma.getNodeByIdAsync("%s"); const other = figma.root.children.find((x) => x !== p); if (figma.currentPage === p) await figma.setCurrentPageAsync(other); p.remove(); return "removed";' % page)
    call("close_file")
    p.stdin.close()
    print("outputs in", WD)
print("== e2e:", len(fails), "failed", fails)
sys.exit(1 if fails else 0)
