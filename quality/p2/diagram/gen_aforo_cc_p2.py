#!/usr/bin/env python3
"""Generate aforo-cc-p2.drawio + .svg with identical coordinates."""
import html, math, os, sys
from xml.sax.saxutils import escape

# Output prefix (no extension); default: next to this script, i.e. quality/p2/diagram/aforo-cc-p2
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "aforo-cc-p2")
W, H = 1480, 1080
FONT = "Helvetica, Arial, sans-serif"

SC = {  # sub-structure colors
    "S1": "#1f6fd1", "S2": "#e07b00", "S3": "#1e9e3a", "S4": "#8e3fbf", "S5": "#d0213a",
}
DASH = {"S1": "8 4", "S2": "8 4", "S3": "12 5", "S4": "14 6", "S5": "4 4"}

# ---------------- label helpers ----------------
# a label = list of lines; a line = list of segments (text, size, bold, color)
def seg(t, s=12, b=False, c="#1a1a1a"):
    return (t, s, b, c)

def mem(*ss):
    out = []
    for i, s in enumerate(ss):
        out.append(seg(s, 10, True, SC[s]))
        if i < len(ss) - 1:
            out.append(seg(" · ", 10, False, "#666666"))
    return out

def to_html(lines):
    parts = []
    for line in lines:
        p = ""
        for t, s, b, c in line:
            x = html.escape(t)
            if b:
                x = f"<b>{x}</b>"
            p += f'<font style="font-size:{s}px" color="{c}">{x}</font>'
        parts.append(p)
    return "<br>".join(parts)

# ---------------- model ----------------
nodes = []   # dict(id,x,y,w,h,shape,fill,stroke,label,dashed)
def node(i, x, y, w, h, label, shape="rect", fill="#ffffff", stroke="#333333", dashed=False, sw=1.5):
    nodes.append(dict(id=i, x=x, y=y, w=w, h=h, shape=shape, fill=fill, stroke=stroke,
                      label=label, dashed=dashed, sw=sw))

SVC_F, SVC_S = "#dae8fc", "#2b5797"
DB_F, DB_S = "#f8cecc", "#9c3d3a"
EXT_F, EXT_S = "#f5f5f5", "#666666"
GCP_F, GCP_S = "#fff2cc", "#b08900"
FN_F, FN_S = "#e1d5e7", "#6c4f80"
RES_F, RES_S = "#f7f7f7", "#9a9a9a"

node("actor", 615, 98, 30, 52, [[seg("Navegador / usuario", 11, True)], [seg("(actor externo)", 10, False, "#555")]],
     shape="actor", fill="#ffffff", stroke="#333333")
node("web", 760, 105, 200, 60, [[seg("web", 13, True)], [seg("Next.js SSR", 11)]], fill=RES_F, stroke=RES_S)
node("gateway", 760, 250, 200, 60, [[seg("gateway", 13, True)], [seg("NestJS", 11)], mem("S4")], fill=SVC_F, stroke=SVC_S)
node("queue", 1040, 105, 160, 60, [[seg("queue", 13, True)], [seg("NestJS", 11)]], fill=RES_F, stroke=RES_S)
node("redis", 1270, 100, 150, 70, [[seg("Redis", 12, True)], [seg("(Memorystore)", 10)]], shape="cyl", fill=RES_F, stroke=RES_S)
node("orders", 600, 430, 200, 70, [[seg("orders", 13, True)], [seg("NestJS", 11)], mem("S2", "S3", "S4", "S5")], fill=SVC_F, stroke=SVC_S)
node("inventory", 920, 430, 200, 70, [[seg("inventory", 13, True)], [seg("NestJS", 11)], mem("S1", "S3", "S4", "S5")], fill=SVC_F, stroke=SVC_S)
node("pg_orders", 600, 557, 130, 72, [[seg("Postgres", 11, True)], [seg("orders", 11)], mem("S2", "S3", "S4", "S5")], shape="cyl", fill=DB_F, stroke=DB_S)
node("pg_inv", 990, 557, 130, 72, [[seg("Postgres", 11, True)], [seg("inventory", 11)], mem("S1", "S3", "S4", "S5")], shape="cyl", fill=DB_F, stroke=DB_S)
node("pubsub", 720, 735, 270, 60, [[seg("Pub/Sub (broker)", 13, True)], [seg("topics + push subscriptions", 10)], mem("S5")], fill=GCP_F, stroke=GCP_S)
node("psp", 280, 425, 190, 80, [[seg("PSP (externo)", 13, True)], [seg("mock-payment-gateway", 10)], [seg("mock = doble de prueba", 10, False, "#555")]],
     fill=EXT_F, stroke=EXT_S, dashed=True)
node("firestore", 345, 565, 120, 62, [[seg("Firestore", 11, True)], [seg("payments", 10)]], shape="cyl", fill=RES_F, stroke=RES_S)
node("catalog", 60, 735, 160, 60, [[seg("catalog", 13, True)], [seg("NestJS", 11)]], fill=RES_F, stroke=RES_S)
node("pg_cat", 75, 845, 130, 62, [[seg("Postgres", 11, True)], [seg("catalog", 10)]], shape="cyl", fill=RES_F, stroke=RES_S)
node("prewarmer", 1270, 325, 150, 50, [[seg("prewarmer", 12, True)], [seg("función (Cloud Run)", 10)]], fill=RES_F, stroke=RES_S)
node("tasks", 1270, 425, 150, 60, [[seg("Cloud Tasks", 12, True)], [seg("reservation-expiry ·", 9)], [seg("payment-webhooks", 9)]], fill=GCP_F, stroke=GCP_S)
node("scheduler", 1270, 545, 150, 50, [[seg("Cloud Scheduler", 12, True)], [seg("cada minuto", 10)]], fill=GCP_F, stroke=GCP_S)
node("dlqmon", 1270, 735, 150, 60, [[seg("dlq-monitor", 12, True)], [seg("función (Cloud Run)", 10)]], fill=RES_F, stroke=RES_S)

N = {n["id"]: n for n in nodes}

# regions (drawn behind)
regions = [
    # id, x, y, w, h, label, align, valign
    ("S5", 525, 345, 670, 475, "S5", "left", "bottom"),
    ("S4", 545, 230, 630, 445, "S4 (S4a + S4b)", "left", "top"),
    ("S3", 565, 395, 590, 260, "S3", "right", "top"),
    ("S2", 585, 415, 230, 225, "S2", "right", "bottom"),
    ("S1", 905, 415, 230, 225, "S1", "left", "bottom"),
]

# badges
badges = []
def badge(i, x, y, w, h, text, fill, stroke):
    badges.append(dict(id=i, x=x, y=y, w=w, h=h, text=text, fill=fill, stroke=stroke))
WM_F, WM_S = "#ffe6cc", "#d79b00"
DR_F, DR_S = "#e6f0ff", "#4a73b5"
EM_F, EM_S = "#d5e8d4", "#4f8a3c"
badge("b_psp", 290, 497, 140, 18, "WireMock en S2 y S4", WM_F, WM_S)
badge("b_actor", 575, 172, 110, 18, "driver = prueba", DR_F, DR_S)
badge("b_tasks", 1290, 478, 110, 18, "driver = prueba", DR_F, DR_S)
badge("b_sched", 1290, 588, 110, 18, "driver = prueba", DR_F, DR_S)
badge("b_pubsub", 885, 786, 120, 18, "emulador oficial (S5)", EM_F, EM_S)

# edges: id, src, tgt, points(abs, incl. ends), K, kind, coverage, label t, label offset, extra
edges = []
def edge(k, src, tgt, pts, kind, cov, t=0.5, off=(0, 0), both=False):
    edges.append(dict(k=k, src=src, tgt=tgt, pts=pts, kind=kind, cov=cov, t=t, off=off, both=both))

COV, PAR, RES = "cov", "par", "res"
# data tier
edge("K1", "inventory", "pg_inv", [(1060, 500), (1060, 557)], "datos SQL", (COV, "S1"), off=(26, 0))
edge("K2", "orders", "pg_orders", [(665, 500), (665, 557)], "datos SQL", (COV, "S2"), off=(-30, 0))
edge("K3", "catalog", "pg_cat", [(140, 795), (140, 845)], "datos SQL", (RES, None), off=(32, 0))
edge("K4", "queue", "redis", [(1200, 135), (1270, 135)], "Redis + Lua", (RES, None), off=(0, -14))
edge("K5", "gateway", "redis", [(960, 295), (1345, 295), (1345, 170)], "Redis (cuotas)", (RES, None), t=0.35, off=(0, 12))
edge("K6", "psp", "firestore", [(450, 505), (450, 565)], "Firestore", (RES, None), off=(30, 0))
# sync HTTP
edge("K7", "web", "gateway", [(860, 165), (860, 250)], "HTTP + SSE", (RES, None), off=(0, 0))
edge("K8", "gateway", "catalog", [(760, 262), (140, 262), (140, 735)], "HTTP", (RES, None), t=0.72, off=(0, 0))
edge("K9", "gateway", "queue", [(960, 268), (1110, 268), (1110, 165)], "HTTP + SSE", (RES, None), t=0.62, off=(0, 0))
edge("K10", "gateway", "orders", [(780, 310), (780, 430)], "HTTP (ruta + webhook)", (COV, "S4"), t=0.33, off=(-62, 0))
edge("K11", "gateway", "inventory", [(940, 310), (940, 430)], "HTTP disponibilidad", (RES, None), t=0.33, off=(58, 0))
edge("K12", "gateway", "psp", [(760, 300), (440, 300), (440, 425)], "HTTP checkout", (RES, None), t=0.85, off=(0, 0))
edge("K13", "orders", "inventory", [(800, 465), (920, 465)], "HTTP interno", (COV, "S3"), off=(0, 0))
edge("K14", "orders", "psp", [(600, 465), (470, 465)], "HTTP + retry/CB", (COV, "S2"), off=(0, 0))
# Cloud Tasks / Scheduler
edge("K15", "inventory", "tasks", [(1120, 455), (1270, 455)], "/expire", (PAR, "S4b, S5"), off=(0, -14), both=True)
edge("K16", "psp", "gateway", [(370, 425), (370, 280), (760, 280)], "webhook firmado (vía Cloud Tasks)", (PAR, "S4"), t=0.62, off=(0, 0))
edge("K17", "prewarmer", "tasks", [(1345, 375), (1345, 425)], "Cloud Tasks + Admin API", (RES, None), off=(0, 0))
edge("K18", "scheduler", "inventory", [(1270, 570), (1215, 570), (1215, 488), (1120, 488)], "/housekeeping (catalog, inventory, orders)", (PAR, "S5"), t=0.5, off=(0, 0))
# events
edge("K19", "inventory", "pubsub", [(950, 500), (950, 735)], "outbox → broker", (PAR, "S5"), t=0.7, off=(0, 0))
edge("K20", "catalog", "pubsub", [(220, 750), (720, 750)], "EventPublished → inventory, queue, prewarmer", (RES, None), t=0.45, off=(0, -24))
edge("K21", "catalog", "pubsub", [(220, 780), (720, 780)], "SalesRulesConfigured → inventory, queue", (RES, None), t=0.45, off=(0, 24))
edge("K22", "pubsub", "orders", [(775, 735), (775, 500)], "ReservationExpired (inventory → orders)", (COV, "S5"), t=0.75, off=(64, 0))
edge("K23", "orders", "pubsub", [(740, 500), (740, 735)], "OrderPaid (sin consumidor)", (PAR, "S4b"), t=0.8, off=(-62, 0))
edge("K24", "pubsub", "dlqmon", [(990, 765), (1270, 765)], "6 × DLQ → Eventarc", (RES, None), off=(0, 0))
# non-K helper line: actor -> web
plain = [("actor", "web", [(645, 128), (760, 128)])]

def edge_label(e):
    st, s = e["cov"]
    l1 = [seg(e["k"], 12, True, "#000" if st != RES else "#777")]
    if st == COV:
        l1 += [seg("  " + s, 10, True, SC[s])]
    elif st == PAR:
        l1 += [seg("  parcial " + s, 10, True, "#444")]
    l2 = [seg(e["kind"], 9, False, "#333" if st != RES else "#888")]
    return [l1, l2]

# label geometry for edges: manual overrides for long labels (wrap)
WRAP = {"K18": ["/housekeeping", "(catalog, inventory, orders)"],
        "K20": ["EventPublished", "→ inventory, queue, prewarmer"],
        "K21": ["SalesRulesConfigured", "→ inventory, queue"],
        "K22": ["ReservationExpired", "inventory → orders"],
        "K23": ["OrderPaid", "sin consumidor"],
        "K16": ["webhook firmado", "(vía Cloud Tasks)"],
        "K17": ["Cloud Tasks +", "Admin API"],
        "K10": ["HTTP", "(ruta + webhook)"],
        "K11": ["HTTP", "disponibilidad"]}

def full_label(e):
    l = edge_label(e)
    if e["k"] in WRAP:
        c = l[1][0][3]
        l = [l[0]] + [[seg(t, 9, False, c)] for t in WRAP[e["k"]]]
    return l

def edge_style(e):
    st = e["cov"][0]
    if st == COV:
        return dict(color="#1a1a1a", w=2.4, dash=None)
    if st == PAR:
        return dict(color="#1a1a1a", w=2.0, dash="7 4")
    return dict(color="#b5b5b5", w=1.4, dash=None)

def point_at(pts, t):
    L = [math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1)]
    d = t * sum(L)
    for i, l in enumerate(L):
        if d <= l or i == len(L) - 1:
            f = d / l if l else 0
            return (pts[i][0] + f * (pts[i + 1][0] - pts[i][0]), pts[i][1] + f * (pts[i + 1][1] - pts[i][1]))
        d -= l

# ---------------- text metrics (approx Helvetica) ----------------
def tw(t, s, b):
    return len(t) * s * (0.60 if b else 0.54)

def block_size(lines):
    w = max(sum(tw(t, s, b) for t, s, b, c in line) for line in lines)
    h = sum(max(s for _, s, _, _ in line) * 1.2 for line in lines)
    return w, h

# ---------------- legend & title ----------------
TITLE = "Aforo — componentes, conectores (K1–K24) y sub-estructuras verificadas (S1–S5)"
SUB = "Integración, Project Delivery 2 · versión bajo prueba quality/p2 @ be52370 (producto main @ 6ed614e) · fuente: quality/p2/CONNECTORS.md, README.md, DECISIONS.md"
LX, LY, LW, LH = 240, 865, 1180, 200

legend_items = []  # (kind, ...)

# ---------------- SVG ----------------
def svg_text_block(cx, cy, lines, anchor="middle", bg=None):
    w, h = block_size(lines)
    out = []
    if bg:
        out.append(f'<rect x="{cx - w/2 - 3:.1f}" y="{cy - h/2 - 1:.1f}" width="{w + 6:.1f}" height="{h + 2:.1f}" fill="{bg}" fill-opacity="0.92"/>')
    y = cy - h / 2
    for line in lines:
        lh = max(s for _, s, _, _ in line) * 1.2
        y += lh
        x = cx if anchor == "middle" else cx
        spans = "".join(
            f'<tspan font-size="{s}" font-weight="{"bold" if b else "normal"}" fill="{c}">{escape(t)}</tspan>'
            for t, s, b, c in line)
        out.append(f'<text x="{x:.1f}" y="{y - lh*0.25:.1f}" text-anchor="{anchor}" font-family="{FONT}" xml:space="preserve">{spans}</text>')
    return "\n".join(out)

def svg():
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
         '<defs>',
         '<marker id="ad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0,0 L10,5 L0,10 z" fill="#1a1a1a"/></marker>',
         '<marker id="ag" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0,0 L10,5 L0,10 z" fill="#b5b5b5"/></marker>',
         '</defs>',
         f'<rect width="{W}" height="{H}" fill="#ffffff"/>']
    o.append(f'<text x="20" y="38" font-family="{FONT}" font-size="22" font-weight="bold" fill="#111">{escape(TITLE)}</text>')
    o.append(f'<text x="20" y="60" font-family="{FONT}" font-size="12" fill="#555">{escape(SUB)}</text>')
    # regions
    for rid, x, y, w, h, lab, al, va in regions:
        c = SC[rid]
        o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{c}" fill-opacity="0.05" stroke="{c}" stroke-width="2.2" stroke-dasharray="{DASH[rid]}"/>')
        fs = 15
        tx = x + 8 if al == "left" else x + w - 8
        ty = y + fs + 3 if va == "top" else y + h - 7
        o.append(f'<text x="{tx}" y="{ty}" text-anchor="{"start" if al == "left" else "end"}" font-family="{FONT}" font-size="{fs}" font-weight="bold" fill="{c}">{escape(lab)}</text>')
    # plain lines
    for s, t, pts in plain:
        d = " ".join(f"{x},{y}" for x, y in pts)
        o.append(f'<polyline points="{d}" fill="none" stroke="#b5b5b5" stroke-width="1.4" marker-end="url(#ag)"/>')
    # edges
    for e in edges:
        st = edge_style(e)
        d = " ".join(f"{x},{y}" for x, y in e["pts"])
        mk = "ad" if st["color"] == "#1a1a1a" else "ag"
        dash = f' stroke-dasharray="{st["dash"]}"' if st["dash"] else ""
        ms = f' marker-start="url(#{mk})"' if e["both"] else ""
        o.append(f'<polyline points="{d}" fill="none" stroke="{st["color"]}" stroke-width="{st["w"]}"{dash} marker-end="url(#{mk})"{ms}/>')
    # nodes
    for n in nodes:
        x, y, w, h = n["x"], n["y"], n["w"], n["h"]
        dash = ' stroke-dasharray="6 3"' if n["dashed"] else ""
        if n["shape"] == "rect":
            o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="7" fill="{n["fill"]}" stroke="{n["stroke"]}" stroke-width="{n["sw"]}"{dash}/>')
            o.append(svg_text_block(x + w / 2, y + h / 2, n["label"]))
        elif n["shape"] == "cyl":
            ry = 8
            o.append(f'<path d="M{x},{y+ry} A{w/2},{ry} 0 0 1 {x+w},{y+ry} L{x+w},{y+h-ry} A{w/2},{ry} 0 0 1 {x},{y+h-ry} Z" fill="{n["fill"]}" stroke="{n["stroke"]}" stroke-width="{n["sw"]}"/>')
            o.append(f'<path d="M{x},{y+ry} A{w/2},{ry} 0 0 0 {x+w},{y+ry}" fill="none" stroke="{n["stroke"]}" stroke-width="{n["sw"]}"/>')
            o.append(svg_text_block(x + w / 2, y + ry + (h - ry) / 2, n["label"]))
        elif n["shape"] == "actor":
            cx = x + w / 2
            r = w * 0.27
            s_ = n["stroke"]
            o.append(f'<circle cx="{cx}" cy="{y + r}" r="{r}" fill="#fff" stroke="{s_}" stroke-width="1.6"/>')
            o.append(f'<path d="M{cx},{y+2*r} L{cx},{y+h*0.68} M{x},{y+h*0.38} L{x+w},{y+h*0.38} M{cx},{y+h*0.68} L{x},{y+h} M{cx},{y+h*0.68} L{x+w},{y+h}" stroke="{s_}" stroke-width="1.6" fill="none"/>')
            # label left of actor
            bw, bh = block_size(n["label"])
            o.append(svg_text_block(x - 8 - bw / 2, y + h / 2, n["label"]))
    # edge labels
    for e in edges:
        px, py = point_at(e["pts"], e["t"])
        px += e["off"][0]; py += e["off"][1]
        o.append(svg_text_block(px, py, full_label(e), bg="#ffffff"))
    # badges
    for b in badges:
        o.append(f'<rect x="{b["x"]}" y="{b["y"]}" width="{b["w"]}" height="{b["h"]}" rx="9" fill="{b["fill"]}" stroke="{b["stroke"]}" stroke-width="1.2"/>')
        o.append(f'<text x="{b["x"] + b["w"]/2}" y="{b["y"] + b["h"]/2 + 3.5}" text-anchor="middle" font-family="{FONT}" font-size="10" font-weight="bold" fill="#333">{escape(b["text"])}</text>')
    o.append(svg_legend())
    o.append("</svg>")
    return "\n".join(o)

LEG_LINES = [("cov", "total (S1–S5): conector ejercitado en todos sus tramos"),
             ("par", "parcial: solo se ejercitan algunos tramos (detalle en §7)"),
             ("res", "residual: no seleccionado, riesgo residual (DECISIONS #12)")]
LEG_S = [("S1", "inventory + Postgres inventory (K1)"),
         ("S2", "orders + Postgres orders (K2, K14; PSP = WireMock)"),
         ("S3", "orders + inventory + Postgres (K13)"),
         ("S4", "S4a+S4b: gateway + orders + inventory + Postgres (K10, flujos)"),
         ("S5", "inventory + Pub/Sub emulador + orders + Postgres (K22)")]
LEG_B = [(WM_F, WM_S, "WireMock", "PSP fuera del sistema, virtualizado (DECISIONS #7)"),
         (DR_F, DR_S, "driver = prueba", "la prueba actúa como navegador, Cloud Tasks, Scheduler (#10)"),
         (EM_F, EM_S, "emulador oficial", "Pub/Sub dentro de S5; el broker no se sustituye (#11)")]
LEG_NOTE = ["Fondo gris = componente fuera de toda sub-estructura. K16: PSP → Cloud Tasks → PSP → gateway → orders (un conector, varios tramos).",
            "K19–K21: publicación vía outbox; los consumidores se indican en la etiqueta. K18 llega a catalog, inventory y orders."]

def svg_legend():
    o = [f'<rect x="{LX}" y="{LY}" width="{LW}" height="{LH}" rx="6" fill="#fcfcfc" stroke="#999" stroke-width="1"/>',
         f'<text x="{LX+12}" y="{LY+20}" font-family="{FONT}" font-size="13" font-weight="bold" fill="#222">Leyenda</text>']
    c1, c2, c3 = LX + 12, LX + 420, LX + 830
    y0 = LY + 42
    o.append(f'<text x="{c1}" y="{y0}" font-family="{FONT}" font-size="11" font-weight="bold" fill="#333">Conectores (Kn)</text>')
    for i, (k, t) in enumerate(LEG_LINES):
        y = y0 + 22 + i * 26
        st = edge_style(dict(cov=(k, None)))
        dash = f' stroke-dasharray="{st["dash"]}"' if st["dash"] else ""
        mk = "ad" if st["color"] == "#1a1a1a" else "ag"
        o.append(f'<line x1="{c1}" y1="{y-4}" x2="{c1+50}" y2="{y-4}" stroke="{st["color"]}" stroke-width="{st["w"]}"{dash} marker-end="url(#{mk})"/>')
        o.append(f'<text x="{c1+60}" y="{y}" font-family="{FONT}" font-size="10.5" fill="#222">{escape(t)}</text>')
    o.append(f'<text x="{c2}" y="{y0}" font-family="{FONT}" font-size="11" font-weight="bold" fill="#333">Sub-estructuras (componentes reales)</text>')
    for i, (s, t) in enumerate(LEG_S):
        y = y0 + 20 + i * 21
        o.append(f'<rect x="{c2}" y="{y-11}" width="34" height="14" rx="3" fill="{SC[s]}" fill-opacity="0.08" stroke="{SC[s]}" stroke-width="2" stroke-dasharray="{DASH[s]}"/>')
        o.append(f'<text x="{c2+17}" y="{y}" text-anchor="middle" font-family="{FONT}" font-size="10" font-weight="bold" fill="{SC[s]}">{s}</text>')
        o.append(f'<text x="{c2+42}" y="{y}" font-family="{FONT}" font-size="10.5" fill="#222">{escape(t)}</text>')
    o.append(f'<text x="{c3}" y="{y0}" font-family="{FONT}" font-size="11" font-weight="bold" fill="#333">Sustituciones</text>')
    for i, (f, s, b, t) in enumerate(LEG_B):
        y = y0 + 12 + i * 34
        o.append(f'<rect x="{c3}" y="{y}" width="100" height="18" rx="9" fill="{f}" stroke="{s}" stroke-width="1.2"/>')
        o.append(f'<text x="{c3+50}" y="{y+12.5}" text-anchor="middle" font-family="{FONT}" font-size="10" font-weight="bold" fill="#333">{escape(b)}</text>')
        # wrap description in two lines if long
        words = t.split(" ")
        o.append(f'<text x="{c3+108}" y="{y+8}" font-family="{FONT}" font-size="10" fill="#222">{escape(" ".join(words[:len(words)//2+1]))}</text>')
        o.append(f'<text x="{c3+108}" y="{y+21}" font-family="{FONT}" font-size="10" fill="#222">{escape(" ".join(words[len(words)//2+1:]))}</text>')
    for i, t in enumerate(LEG_NOTE):
        o.append(f'<text x="{c1}" y="{LY+LH-26+i*15}" font-family="{FONT}" font-size="10" fill="#555">{escape(t)}</text>')
    return "\n".join(o)

# ---------------- draw.io ----------------
def q(s):
    return html.escape(s, quote=True)

def drawio():
    cells = []
    cid = [0]
    def add(xml):
        cells.append(xml)
    add(f'<mxCell id="title" value="{q("<b>" + html.escape(TITLE) + "</b>")}" style="text;html=1;fontSize=22;align=left;verticalAlign=middle;fontFamily=Helvetica;" vertex="1" parent="1"><mxGeometry x="20" y="18" width="1100" height="28" as="geometry"/></mxCell>')
    add(f'<mxCell id="subtitle" value="{q(SUB)}" style="text;html=1;fontSize=12;fontColor=#555555;align=left;verticalAlign=middle;" vertex="1" parent="1"><mxGeometry x="20" y="48" width="1100" height="18" as="geometry"/></mxCell>')
    for rid, x, y, w, h, lab, al, va in regions:
        c = SC[rid]
        add(f'<mxCell id="region_{rid}" value="{q(lab)}" style="rounded=1;arcSize=3;whiteSpace=wrap;html=1;fillColor={c};opacity=100;fillOpacity=5;strokeColor={c};strokeWidth=2.2;dashed=1;dashPattern={DASH[rid]};fontColor={c};fontStyle=1;fontSize=15;align={al};verticalAlign={va};spacingLeft=6;spacingRight=6;spacingTop=0;spacingBottom=0;container=0;connectable=0;" vertex="1" parent="1"><mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry"/></mxCell>')
    for n in nodes:
        base = "html=1;whiteSpace=wrap;fontFamily=Helvetica;"
        if n["shape"] == "rect":
            st = f"rounded=1;arcSize=10;fillColor={n['fill']};strokeColor={n['stroke']};strokeWidth={n['sw']};" + ("dashed=1;" if n["dashed"] else "")
        elif n["shape"] == "cyl":
            st = f"shape=cylinder3;boundedLbl=1;size=8;fillColor={n['fill']};strokeColor={n['stroke']};strokeWidth={n['sw']};"
        else:
            st = f"shape=umlActor;verticalLabelPosition=middle;labelPosition=left;align=right;verticalAlign=middle;spacingRight=8;outlineConnect=0;fillColor=#ffffff;strokeColor={n['stroke']};strokeWidth=1.6;"
        add(f'<mxCell id="{n["id"]}" value="{q(to_html(n["label"]))}" style="{st}{base}" vertex="1" parent="1"><mxGeometry x="{n["x"]}" y="{n["y"]}" width="{n["w"]}" height="{n["h"]}" as="geometry"/></mxCell>')
    def port(nid, p):
        n = N[nid]
        return (round((p[0] - n["x"]) / n["w"], 4), round((p[1] - n["y"]) / n["h"], 4))
    def edge_xml(eid, src, tgt, pts, style, label="", t=0.5, off=(0, 0)):
        ex, ey = port(src, pts[0]); nx, ny = port(tgt, pts[-1])
        s = f"{style}exitX={ex};exitY={ey};exitDx=0;exitDy=0;entryX={nx};entryY={ny};entryDx=0;entryDy=0;"
        wp = "".join(f'<mxPoint x="{x}" y="{y}"/>' for x, y in pts[1:-1])
        arr = f'<Array as="points">{wp}</Array>' if wp else ""
        return (f'<mxCell id="{eid}" value="{q(label)}" style="{s}" edge="1" parent="1" source="{src}" target="{tgt}">'
                f'<mxGeometry x="{round(2*t-1, 4)}" y="0" relative="1" as="geometry"><mxPoint as="offset" x="{off[0]}" y="{off[1]}"/>{arr}</mxGeometry></mxCell>')
    for i, (s, t, pts) in enumerate(plain):
        add(edge_xml(f"plain_{i}", s, t, pts, "endArrow=block;endFill=1;html=1;rounded=0;strokeColor=#b5b5b5;strokeWidth=1.4;"))
    for e in edges:
        st = edge_style(e)
        s = (f"endArrow=block;endFill=1;html=1;rounded=0;strokeColor={st['color']};strokeWidth={st['w']};"
             f"labelBackgroundColor=#ffffff;fontFamily=Helvetica;")
        if st["dash"]:
            s += "dashed=1;dashPattern=" + st["dash"].replace(" ", " ") + ";"
        if e["both"]:
            s += "startArrow=block;startFill=1;"
        add(edge_xml(f"edge_{e['k']}", e["src"], e["tgt"], e["pts"], s, to_html(full_label(e)), e["t"], e["off"]))
    for b in badges:
        add(f'<mxCell id="{b["id"]}" value="{q(b["text"])}" style="rounded=1;arcSize=50;html=1;fillColor={b["fill"]};strokeColor={b["stroke"]};fontSize=10;fontStyle=1;fontColor=#333333;" vertex="1" parent="1"><mxGeometry x="{b["x"]}" y="{b["y"]}" width="{b["w"]}" height="{b["h"]}" as="geometry"/></mxCell>')
    # legend as a group of cells
    add(f'<mxCell id="legend" value="" style="rounded=1;arcSize=2;fillColor=#fcfcfc;strokeColor=#999999;html=1;" vertex="1" parent="1"><mxGeometry x="{LX}" y="{LY}" width="{LW}" height="{LH}" as="geometry"/></mxCell>')
    c1, c2, c3 = LX + 12, LX + 420, LX + 830
    y0 = LY + 42
    def txt(i, x, y, w, h, v, extra=""):
        add(f'<mxCell id="{i}" value="{q(v)}" style="text;html=1;align=left;verticalAlign=middle;fontSize=10.5;fontColor=#222222;{extra}" vertex="1" parent="1"><mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry"/></mxCell>')
    txt("leg_t", c1, LY + 8, 200, 16, "<b>Leyenda</b>", "fontSize=13;")
    txt("leg_h1", c1, y0 - 12, 300, 16, "<b>Conectores (Kn)</b>", "fontSize=11;")
    for i, (k, t) in enumerate(LEG_LINES):
        y = y0 + 22 + i * 26
        st = edge_style(dict(cov=(k, None)))
        s = f"endArrow=block;endFill=1;html=1;rounded=0;strokeColor={st['color']};strokeWidth={st['w']};" + (f"dashed=1;dashPattern={st['dash']};" if st["dash"] else "")
        add(f'<mxCell id="leg_l{i}" value="" style="{s}" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="{c1}" y="{y-4}" as="sourcePoint"/><mxPoint x="{c1+50}" y="{y-4}" as="targetPoint"/></mxGeometry></mxCell>')
        txt(f"leg_lt{i}", c1 + 60, y - 12, 340, 16, html.escape(t))
    txt("leg_h2", c2, y0 - 12, 300, 16, "<b>Sub-estructuras (componentes reales)</b>", "fontSize=11;")
    for i, (s, t) in enumerate(LEG_S):
        y = y0 + 20 + i * 21
        add(f'<mxCell id="leg_s{s}" value="{s}" style="rounded=1;html=1;fillColor={SC[s]};fillOpacity=8;strokeColor={SC[s]};strokeWidth=2;dashed=1;dashPattern={DASH[s]};fontColor={SC[s]};fontStyle=1;fontSize=10;" vertex="1" parent="1"><mxGeometry x="{c2}" y="{y-11}" width="34" height="14" as="geometry"/></mxCell>')
        txt(f"leg_st{s}", c2 + 42, y - 12, 360, 16, html.escape(t))
    txt("leg_h3", c3, y0 - 12, 300, 16, "<b>Sustituciones</b>", "fontSize=11;")
    for i, (f, s, b, t) in enumerate(LEG_B):
        y = y0 + 12 + i * 34
        add(f'<mxCell id="leg_b{i}" value="{q(b)}" style="rounded=1;arcSize=50;html=1;fillColor={f};strokeColor={s};fontSize=10;fontStyle=1;fontColor=#333333;" vertex="1" parent="1"><mxGeometry x="{c3}" y="{y}" width="100" height="18" as="geometry"/></mxCell>')
        txt(f"leg_bt{i}", c3 + 108, y - 4, 230, 28, html.escape(t), "whiteSpace=wrap;fontSize=10;")
    for i, t in enumerate(LEG_NOTE):
        txt(f"leg_n{i}", c1, LY + LH - 37 + i * 15, LW - 24, 14, html.escape(t), "fontSize=10;fontColor=#555555;")
    body = "\n".join(cells)
    return (f'<mxfile host="drawio-skill" type="device"><diagram id="aforo-cc-p2" name="C&amp;C P2">'
            f'<mxGraphModel dx="{W}" dy="{H}" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="{W}" pageHeight="{H}" background="#ffffff" math="0" shadow="0">'
            f'<root><mxCell id="0"/><mxCell id="1" parent="0"/>\n{body}\n</root></mxGraphModel></diagram></mxfile>')

# ---------------- validation against data ----------------
def validate():
    expect = {
        "K1": ("inventory", "pg_inv", COV), "K2": ("orders", "pg_orders", COV), "K3": ("catalog", "pg_cat", RES),
        "K4": ("queue", "redis", RES), "K5": ("gateway", "redis", RES), "K6": ("psp", "firestore", RES),
        "K7": ("web", "gateway", RES), "K8": ("gateway", "catalog", RES), "K9": ("gateway", "queue", RES),
        "K10": ("gateway", "orders", COV), "K11": ("gateway", "inventory", RES), "K12": ("gateway", "psp", RES),
        "K13": ("orders", "inventory", COV), "K14": ("orders", "psp", COV), "K15": ("inventory", "tasks", PAR),
        "K16": ("psp", "gateway", PAR), "K17": ("prewarmer", "tasks", RES), "K18": ("scheduler", "inventory", PAR),
        "K19": ("inventory", "pubsub", PAR), "K20": ("catalog", "pubsub", RES), "K21": ("catalog", "pubsub", RES),
        "K22": ("pubsub", "orders", COV), "K23": ("orders", "pubsub", PAR), "K24": ("pubsub", "dlqmon", RES)}
    ks = [e["k"] for e in edges]
    assert sorted(ks, key=lambda k: int(k[1:])) == [f"K{i}" for i in range(1, 25)], ks
    for e in edges:
        s, t, c = expect[e["k"]]
        assert (e["src"], e["tgt"], e["cov"][0]) == (s, t, c), e["k"]
        # endpoints lie on the node border
        for nid, p in ((e["src"], e["pts"][0]), (e["tgt"], e["pts"][-1])):
            n = N[nid]
            onx = n["x"] - 0.5 <= p[0] <= n["x"] + n["w"] + 0.5 and n["y"] - 0.5 <= p[1] <= n["y"] + n["h"] + 0.5
            border = min(abs(p[0] - n["x"]), abs(p[0] - n["x"] - n["w"]), abs(p[1] - n["y"]), abs(p[1] - n["y"] - n["h"])) < 0.6
            assert onx and border, (e["k"], nid, p)
    members = {"S1": {"inventory", "pg_inv"}, "S2": {"orders", "pg_orders"},
               "S3": {"orders", "inventory", "pg_orders", "pg_inv"},
               "S4": {"gateway", "orders", "inventory", "pg_orders", "pg_inv"},
               "S5": {"inventory", "pubsub", "orders", "pg_orders", "pg_inv"}}
    for rid, x, y, w, h, *_ in regions:
        inside = {n["id"] for n in nodes if n["x"] >= x and n["y"] >= y and n["x"] + n["w"] <= x + w and n["y"] + n["h"] <= y + h}
        partly = {n["id"] for n in nodes if n["x"] < x + w and n["x"] + n["w"] > x and n["y"] < y + h and n["y"] + n["h"] > y} - inside
        assert inside == members[rid], (rid, inside)
        assert not partly, (rid, partly)
    # no node overlaps
    for a in nodes:
        for b in nodes:
            if a["id"] < b["id"] and a["x"] < b["x"] + b["w"] and b["x"] < a["x"] + a["w"] and a["y"] < b["y"] + b["h"] and b["y"] < a["y"] + a["h"]:
                raise AssertionError(("overlap", a["id"], b["id"]))
    print("data validation OK: 24 connectors, 5 regions")

validate()
open(OUT + ".svg", "w").write(svg())
open(OUT + ".drawio", "w").write(drawio())
open(OUT + ".html", "w").write(f'<!DOCTYPE html><html><head><style>html,body{{margin:0;padding:0;background:#fff}}</style></head><body>{svg()}</body></html>')
print("written", OUT)
