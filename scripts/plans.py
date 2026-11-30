"""Draws the demo site drawings (general arrangement plans) as SVG, and prints
the matching zone positions for supabase/demo.sql.

Run:  python3 scripts/plans.py
Writes public/plans/<site>.svg. Units are metres. Zone positions are printed
on a grid 100 wide (the site's plan_w), so markers sit on the right rooms.
"""
import json, math, os

INK = '#1c1f21'
SOFT = '#5f6468'
FAINT = '#a7abad'
PAPER = '#ffffff'

class Sheet:
    def __init__(self, w, h, ml=5, mt=5, mr=5, mb=8):
        self.w, self.h, self.ml, self.mt = w, h, ml, mt
        self.SW, self.SH = w + ml + mr, h + mt + mb
        self.out = []
        self.zones = []

    def X(self, x): return round(x + self.ml, 3)
    def Y(self, y): return round(y + self.mt, 3)
    def add(self, s): self.out.append(s)

    # ---------- primitives ----------
    def line(self, x1, y1, x2, y2, w=0.03, c=INK, dash=None, cap='butt'):
        d = f' stroke-dasharray="{dash}"' if dash else ''
        self.add(f'<line x1="{self.X(x1)}" y1="{self.Y(y1)}" x2="{self.X(x2)}" y2="{self.Y(y2)}" stroke="{c}" stroke-width="{w}" stroke-linecap="{cap}"{d}/>')

    def rect(self, x, y, w, h, fill='none', stroke=INK, sw=0.03, dash=None, rx=0):
        d = f' stroke-dasharray="{dash}"' if dash else ''
        self.add(f'<rect x="{self.X(x)}" y="{self.Y(y)}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>')

    def text(self, x, y, s, size=0.42, weight=400, c=INK, anchor='middle', italic=False, spacing=0):
        st = ' font-style="italic"' if italic else ''
        ls = f' letter-spacing="{spacing}"' if spacing else ''
        self.add(f'<text x="{self.X(x)}" y="{self.Y(y)}" font-size="{size}" font-weight="{weight}" fill="{c}" text-anchor="{anchor}"{st}{ls}>{s}</text>')

    def circle(self, x, y, r, fill='none', stroke=INK, sw=0.03, dash=None):
        d = f' stroke-dasharray="{dash}"' if dash else ''
        self.add(f'<circle cx="{self.X(x)}" cy="{self.Y(y)}" r="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>')

    # ---------- architecture ----------
    def wall(self, x1, y1, x2, y2, t=0.2):
        """A wall as a filled band centred on the line."""
        if y1 == y2:
            x1, x2 = sorted((x1, x2)); self.add(f'<rect x="{self.X(x1 - t/2)}" y="{self.Y(y1 - t/2)}" width="{x2 - x1 + t}" height="{t}" fill="url(#poche)" stroke="{INK}" stroke-width="0.025"/>')
        else:
            y1, y2 = sorted((y1, y2)); self.add(f'<rect x="{self.X(x1 - t/2)}" y="{self.Y(y1 - t/2)}" width="{t}" height="{y2 - y1 + t}" fill="url(#poche)" stroke="{INK}" stroke-width="0.025"/>')

    def door(self, x, y, side, width=0.9, t=0.2, swing=1):
        """Clear a gap in a wall and draw the leaf and its swing arc.
        side: 'h' for a door in a horizontal wall, 'v' for a vertical wall."""
        if side == 'h':
            self.add(f'<rect x="{self.X(x)}" y="{self.Y(y - t/2 - 0.02)}" width="{width}" height="{t + 0.04}" fill="{PAPER}"/>')
            yy = y + swing * width
            self.line(x, y, x, yy, 0.03)
            sweep = 1 if swing > 0 else 0
            self.add(f'<path d="M{self.X(x + width)} {self.Y(y)} A{width} {width} 0 0 {sweep} {self.X(x)} {self.Y(yy)}" fill="none" stroke="{SOFT}" stroke-width="0.02"/>')
        else:
            self.add(f'<rect x="{self.X(x - t/2 - 0.02)}" y="{self.Y(y)}" width="{t + 0.04}" height="{width}" fill="{PAPER}"/>')
            xx = x + swing * width
            self.line(x, y, xx, y, 0.03)
            sweep = 0 if swing > 0 else 1
            self.add(f'<path d="M{self.X(x)} {self.Y(y + width)} A{width} {width} 0 0 {sweep} {self.X(xx)} {self.Y(y)}" fill="none" stroke="{SOFT}" stroke-width="0.02"/>')

    def window(self, x1, y1, x2, y2, t=0.3):
        if y1 == y2:
            self.add(f'<rect x="{self.X(x1)}" y="{self.Y(y1 - t/2)}" width="{x2 - x1}" height="{t}" fill="{PAPER}" stroke="{INK}" stroke-width="0.02"/>')
            self.line(x1, y1, x2, y1, 0.015)
        else:
            self.add(f'<rect x="{self.X(x1 - t/2)}" y="{self.Y(y1)}" width="{t}" height="{y2 - y1}" fill="{PAPER}" stroke="{INK}" stroke-width="0.02"/>')
            self.line(x1, y1, x1, y2, 0.015)

    def room_label(self, x, y, w, h, number, name, extra=None, top=False):
        cx, cy = x + w / 2, (y + 1.5 if top else y + h / 2)
        self.text(cx, cy - 0.45, number, 0.34, 500, SOFT, spacing=0.02)
        lines = wrap(name, max(8, int(w * 1.9)))
        for i, ln in enumerate(lines):
            self.text(cx, cy + 0.15 + i * 0.55, ln.upper(), 0.44, 600, INK, spacing=0.03)
        self.text(cx, cy + 0.2 + len(lines) * 0.55, f'{w * h:.0f} m²' if extra is None else extra, 0.32, 400, SOFT)

    def zone(self, name, x, y, w, h, kind):
        u = self.SW / 100
        self.zones.append({'name': name, 'x': round((x + self.ml) / u, 2), 'y': round((y + self.mt) / u, 2), 'w': round(w / u, 2), 'h': round(h / u, 2), 'kind': kind})

    # ---------- drawing furniture ----------
    def grid(self, xs, ys):
        letters = 'ABCDEFGHJKLM'
        for i, gx in enumerate(xs):
            self.line(gx, -2.6, gx, self.h + 0.6, 0.012, FAINT, '0.6 0.15 0.08 0.15')
            self.circle(gx, -3.1, 0.48, PAPER, INK, 0.025)
            self.text(gx, -2.95, letters[i], 0.46, 600)
        for i, gy in enumerate(ys):
            self.line(-2.6, gy, self.w + 0.6, gy, 0.012, FAINT, '0.6 0.15 0.08 0.15')
            self.circle(-3.1, gy, 0.48, PAPER, INK, 0.025)
            self.text(-3.1, gy + 0.16, str(i + 1), 0.46, 600)
        # dimension string between grid lines
        y = -1.6
        self.line(xs[0], y, xs[-1], y, 0.012, SOFT)
        for gx in xs:
            self.line(gx - 0.15, y + 0.15, gx + 0.15, y - 0.15, 0.02, SOFT)
        for a, b in zip(xs, xs[1:]):
            self.text((a + b) / 2, y - 0.18, f'{round((b - a) * 1000)}', 0.3, 400, SOFT)

    def north(self, x, y):
        X, Y = self.X(x), self.Y(y)
        self.add(f'<g transform="translate({X} {Y})"><circle r="0.9" fill="none" stroke="{INK}" stroke-width="0.03"/>'
                 f'<path d="M0 -0.85 L0.32 0.5 L0 0.25 L-0.32 0.5 Z" fill="{INK}"/><text y="-1.15" font-size="0.42" font-weight="700" text-anchor="middle" fill="{INK}">N</text></g>')

    def scale_bar(self, x, y):
        for i in range(5):
            self.rect(x + i, y, 1, 0.22, INK if i % 2 == 0 else PAPER, INK, 0.02)
        for i in (0, 1, 5):
            self.text(x + i, y + 0.7, f'{i}', 0.28, 400, SOFT)
        self.text(x + 5.4, y + 0.7, 'm', 0.28, 400, SOFT, 'start')

    def title_block(self, project, title, number, rev, scale='1:100 @ A1'):
        w, h = 22.0, 4.6
        x, y = self.w + 5 - 0.5 - w - 5 + 5 - self.ml + self.ml - 5, self.h + 1.9  # right-aligned to the frame
        x = self.SW - self.ml - 1.6 - w
        self.rect(x, y, w, h, PAPER, INK, 0.035)
        cols = [0, 9.2, 15.4, 22]
        for c in cols[1:-1]:
            self.line(x + c, y, x + c, y + h, 0.02)
        self.line(x, y + 2.3, x + w, y + 2.3, 0.02)
        cells = [(0, 0, 'PROJECT', project), (9.2, 0, 'DRAWING', title), (15.4, 0, 'CLIENT', 'NHS Trust (sample)'),
                 (0, 2.3, 'CONTRACTOR', 'Calder Build Ltd'), (9.2, 2.3, 'DRAWING NO.', number), (15.4, 2.3, 'REV  ·  SCALE', f'{rev}  ·  {scale}')]
        for cx, cy, k, v in cells:
            self.text(x + cx + 0.3, y + cy + 0.65, k, 0.26, 600, SOFT, 'start', spacing=0.04)
            for i, ln in enumerate(wrap(v, 30)[:2]):
                self.text(x + cx + 0.3, y + cy + 1.3 + i * 0.5, ln, 0.4, 600, INK, 'start')

    def frame(self):
        self.add(f'<rect x="0.6" y="0.6" width="{self.SW - 1.2}" height="{self.SH - 1.2}" fill="none" stroke="{INK}" stroke-width="0.05"/>')

    def svg(self):
        defs = ('<defs><pattern id="poche" width="0.35" height="0.35" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
                f'<rect width="0.35" height="0.35" fill="#2b2f31"/><line x1="0" y1="0" x2="0" y2="0.35" stroke="#4a4f52" stroke-width="0.06"/></pattern>'
                '<pattern id="tarmac" width="0.6" height="0.6" patternUnits="userSpaceOnUse"><circle cx="0.15" cy="0.2" r="0.025" fill="#b9bcbd"/><circle cx="0.45" cy="0.48" r="0.02" fill="#c8cacb"/></pattern>'
                '<pattern id="hatch" width="0.5" height="0.5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="0.5" stroke="#c9cccd" stroke-width="0.03"/></pattern></defs>')
        body = '\n'.join(self.out)
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.SW} {self.SH}" width="{self.SW * 40:.0f}" height="{self.SH * 40:.0f}" '
                f'font-family="Arial Narrow, Arial, Helvetica, sans-serif">\n<rect width="{self.SW}" height="{self.SH}" fill="{PAPER}"/>\n{defs}\n{body}\n</svg>\n')


def wrap(s, n):
    words, lines, cur = s.split(), [], ''
    for w in words:
        if len(cur) + len(w) + 1 > n and cur:
            lines.append(cur); cur = w
        else:
            cur = (cur + ' ' + w).strip()
    if cur: lines.append(cur)
    return lines

# ---------- symbols ----------
def mri(s, cx, cy):
    s.rect(cx - 1.25, cy - 1.15, 2.5, 2.3, '#eef2f7', INK, 0.035, rx=0.35)
    s.circle(cx, cy, 0.42, PAPER, INK, 0.03)
    s.rect(cx - 0.35, cy + 1.15, 0.7, 2.4, PAPER, INK, 0.025, rx=0.1)
    s.circle(cx, cy, 3.1, 'none', '#1a5fb4', 0.025, '0.25 0.15')
    s.text(cx, cy - 3.3, '5 GAUSS LINE', 0.26, 600, '#1a5fb4', spacing=0.03)

def ct(s, cx, cy):
    s.rect(cx - 1.2, cy - 0.5, 2.4, 1.0, '#f3f4f4', INK, 0.03, rx=0.3)
    s.circle(cx, cy, 0.32, PAPER, INK, 0.025)
    s.rect(cx - 0.3, cy + 0.5, 0.6, 2.2, PAPER, INK, 0.025, rx=0.1)

def bed(s, x, y, rot=False):
    if rot: s.rect(x, y, 2.1, 0.95, PAPER, INK, 0.025, rx=0.1); s.rect(x + 0.05, y + 0.1, 0.4, 0.75, PAPER, SOFT, 0.015, rx=0.08)
    else: s.rect(x, y, 0.95, 2.1, PAPER, INK, 0.025, rx=0.1); s.rect(x + 0.1, y + 0.05, 0.75, 0.4, PAPER, SOFT, 0.015, rx=0.08)

def lift(s, x, y, w=2.0, h=2.0):
    s.rect(x, y, w, h, PAPER, INK, 0.03); s.line(x, y, x + w, y + h, 0.02); s.line(x + w, y, x, y + h, 0.02)

def stair(s, x, y, w, h, n=10):
    s.rect(x, y, w, h, PAPER, INK, 0.03)
    for i in range(1, n): s.line(x + w * i / n, y, x + w * i / n, y + h, 0.015)
    s.line(x + 0.2, y + h / 2, x + w - 0.3, y + h / 2, 0.02); s.add(f'<path d="M{s.X(x + w - 0.3)} {s.Y(y + h / 2 - 0.15)} l0.25 0.15 l-0.25 0.15" fill="none" stroke="{INK}" stroke-width="0.02"/>')

def unit(s, x, y, w, h, label):
    s.rect(x, y, w, h, '#f3f4f4', INK, 0.03); s.line(x, y, x + w, y + h, 0.012, FAINT); s.text(x + w / 2, y + h / 2 + 0.12, label, 0.3, 600, SOFT)

def bays(s, x, y, n, bw=2.5, bl=5.0):
    for i in range(n + 1): s.line(x + i * bw, y, x + i * bw, y + bl, 0.03, '#ffffff')
    for i in range(n + 1): s.line(x + i * bw, y, x + i * bw, y + bl, 0.02, SOFT)

def room(s, x, y, w, h, number, name, extra=None, fill=None, top=False):
    if fill: s.rect(x, y, w, h, fill, 'none', 0)
    s.room_label(x, y, w, h, number, name, extra, top)


# ======================= Riverside Clinic: MRI replacement =======================
def riverside():
    s = Sheet(40, 26, mb=9)
    s.frame()
    s.grid([0, 12, 24, 31, 40], [0, 12, 18])
    # external
    s.rect(-1.5, 20, 43, 6, 'url(#tarmac)', SOFT, 0.02)
    bays(s, 2, 20.6, 8); s.text(22, 21.9, 'DELIVERY ROUTE', 0.36, 600, SOFT, 'start', spacing=0.05)
    s.add(f'<path d="M{s.X(22)} {s.Y(23.6)} h10 l-0.5 -0.3 m0.5 0.3 l-0.5 0.3" fill="none" stroke="{SOFT}" stroke-width="0.04"/>')
    s.rect(33, 21, 5.5, 3.6, 'none', '#b45f00', 0.04, '0.4 0.2'); s.text(35.75, 22.9, 'MAGNET LIFT ZONE', 0.28, 700, '#b45f00')
    s.zone('Delivery route and car park', -1.5, 20, 43, 6, 'external')
    # rooms
    room(s, 0, 0, 12, 12, 'G.01', 'Waiting area', fill='#f4f8f5'); s.zone('Waiting area (occupied)', 0, 0, 12, 12, 'clinical')
    for i in range(4):
        for j in range(3): s.rect(1.3 + i * 2.5, 1.4 + j * 1.6, 1.8, 0.5, PAPER, SOFT, 0.02)
    room(s, 0, 12, 12, 6, 'G.02', 'Reception')
    s.rect(1, 13, 5, 0.8, PAPER, INK, 0.025, rx=0.3)
    room(s, 12, 0, 12, 12, 'G.03', 'MRI scan room', '144 m²  ·  RF cage', top=True); mri(s, 18, 7.0); s.zone('MRI scan room', 12, 0, 12, 12, 'mri')
    s.rect(12.35, 0.35, 11.3, 11.3, 'none', '#1a5fb4', 0.03, '0.5 0.2')
    room(s, 24, 0, 7, 7, 'G.04', 'Control room'); s.rect(24.5, 0.6, 5.8, 0.7, PAPER, INK, 0.025); s.zone('Control room', 24, 0, 7, 7, 'room')
    room(s, 24, 7, 7, 5, 'G.05', 'Equipment room', top=True); unit(s, 24.5, 10.2, 1.7, 1.4, 'CAB'); unit(s, 26.5, 10.2, 1.7, 1.4, 'CAB'); unit(s, 28.5, 10.2, 2.0, 1.4, 'CHILLER'); s.zone('Equipment room', 24, 7, 7, 5, 'plant')
    room(s, 31, 0, 4.5, 6, 'G.06', 'Patient change')
    room(s, 35.5, 0, 4.5, 6, 'G.07', 'WC')
    room(s, 31, 6, 9, 6, 'G.08', 'Store')
    room(s, 12, 14.5, 14, 3.5, 'G.10', 'Staff room')
    room(s, 26, 14.5, 14, 3.5, 'G.11', 'Office')
    s.text(26, 13.55, 'CORRIDOR', 0.32, 600, SOFT, spacing=0.05)
    # walls
    for a in [(0, 0, 40, 0), (0, 18, 40, 18), (0, 0, 0, 18), (40, 0, 40, 18)]: s.wall(*a, t=0.3)
    for a in [(12, 0, 12, 12), (24, 0, 24, 12), (31, 0, 31, 12), (35.5, 0, 35.5, 6), (0, 12, 40, 12), (24, 7, 31, 7), (31, 6, 40, 6), (12, 14.5, 40, 14.5), (26, 14.5, 26, 18), (12, 12, 12, 18)]:
        s.wall(*a, t=0.2 if a not in [(12, 0, 12, 12), (24, 0, 24, 12)] else 0.35)
    for d in [(4, 12, 'h', 1.2, 0.2, -1), (17.4, 12, 'h', 1.2, 0.35, -1), (26, 12, 'h', 0.9, 0.2, -1), (27, 7, 'h', 0.9, 0.2, 1), (33, 6, 'v', 0.9, 0.2, 1), (34, 12, 'h', 0.9, 0.2, -1), (18, 14.5, 'h', 0.9, 0.2, 1), (32, 14.5, 'h', 0.9, 0.2, 1), (12, 13.0, 'v', 1.0, 0.2, 1), (40, 12.6, 'v', 1.6, 0.3, -1)]:
        x, y, side, w, t, sw = d; s.door(x, y, side, w, t, sw)
    for a in [(2, 0, 10, 0), (32, 0, 34.5, 0), (2, 18, 10, 18), (28, 18, 38, 18), (0, 2, 0, 10)]: s.window(*a)
    s.north(s.w + 2.6, -3.2); s.scale_bar(0, s.h + 2.4)
    s.text(0, s.h + 1.6, 'GROUND FLOOR GENERAL ARRANGEMENT', 0.5, 700, INK, 'start', spacing=0.04)
    s.title_block('Riverside Clinic: MRI replacement', 'Ground floor GA', 'CB-RIV-A-GA-100', 'C')
    return s

# ======================= Northgate General: Ward 7 refurbishment =======================
def northgate():
    s = Sheet(48, 26, mb=9)
    s.frame()
    s.grid([0, 7, 14, 21, 28, 31, 39.5, 48], [0, 14, 17, 26])
    # Ward 7 works enclosure
    room(s, 0, 0, 28, 14, 'W7', 'Ward 7 (works area)', '392 m²  ·  inside hoarding', fill='#fffbea')
    for i in range(4):
        s.rect(0.6 + i * 6.9, 0.6, 6.2, 4.2, 'none', SOFT, 0.025, '0.3 0.15')
        s.text(3.7 + i * 6.9, 2.9, f'BAY {i + 1}  ·  NEW PARTITIONS', 0.26, 600, SOFT)
    s.rect(0.25, 0.25, 27.5, 13.5, 'none', '#b45f00', 0.06, '0.6 0.25'); s.text(27.5, 13.3, 'HOARDING LINE, NEGATIVE PRESSURE', 0.28, 700, '#b45f00', 'end')
    s.rect(22, 9.5, 1.4, 1.4, '#eef2f7', INK, 0.025); s.text(22.7, 10.35, 'HEPA', 0.24, 700, SOFT)
    s.zone('Ward 7 enclosure', 0, 0, 28, 14, 'room')
    room(s, 0, 14, 28, 3, 'C6', 'Ward 6 corridor', '84 m²  ·  ceiling void works', fill='#f6f7f7'); s.zone('Ward 6 corridor ceiling void', 0, 14, 28, 3, 'route')
    for i in range(14): s.line(0.5 + i * 2, 14.3, 0.5 + i * 2, 16.7, 0.01, FAINT)
    room(s, 0, 17, 28, 9, 'W6', 'Ward 6 (occupied)', '252 m²  ·  patients', fill='#f1f8f3'); s.zone('Ward 6 (occupied)', 0, 17, 28, 9, 'clinical')
    for i in range(6): bed(s, 1.2 + i * 4.4, 17.8)
    for i in range(6): bed(s, 1.2 + i * 4.4, 23.0)
    room(s, 31, 0, 17, 9, 'PB', 'Plant room B'); unit(s, 32, 0.6, 5, 2.0, 'AHU 07'); unit(s, 38, 0.6, 4, 2.0, 'AHU 06'); unit(s, 32, 6.4, 6, 2.0, 'MGPS MANIFOLD')
    s.zone('Plant room B', 31, 0, 17, 9, 'plant')
    room(s, 31, 9, 17, 17, 'R3', 'Debris route and lift 3', '289 m²  ·  covered route'); lift(s, 44, 20, 3, 3); s.text(45.5, 24, 'LIFT 3', 0.3, 700); stair(s, 32, 21.5, 7, 3.5)
    s.add(f'<path d="M{s.X(39.5)} {s.Y(11)} V{s.Y(19)} H{s.Y(0) + 0 if False else s.X(43.4)}" fill="none" stroke="#b45f00" stroke-width="0.08" stroke-dasharray="0.4 0.2"/>')
    s.text(40, 14, 'DEBRIS ROUTE', 0.3, 700, '#b45f00', 'start', spacing=0.04)
    s.zone('Debris route and lift 3', 31, 9, 17, 17, 'route')
    for a in [(0, 0, 48, 0), (0, 26, 48, 26), (0, 0, 0, 26), (48, 0, 48, 26), (31, 0, 31, 26)]: s.wall(*a, t=0.3)
    for a in [(0, 14, 28, 14), (0, 17, 28, 17), (28, 0, 28, 26), (31, 9, 48, 9)]: s.wall(*a, t=0.2)
    s.rect(28.15, 0, 2.7, 26, 'url(#hatch)', 'none', 0); s.text(29.5, 13, 'RISER', 0.28, 700, SOFT)
    for d in [(12, 14, 'h', 1.2, 0.2, -1), (12, 17, 'h', 1.2, 0.2, 1), (28, 15, 'v', 1.2, 0.2, 1), (31, 15, 'v', 1.2, 0.3, 1), (36, 9, 'h', 1.2, 0.2, -1)]:
        x, y, side, w, t, sw = d; s.door(x, y, side, w, t, sw)
    for a in [(2, 0, 26, 0), (2, 26, 26, 26), (0, 19, 0, 25)]: s.window(*a)
    s.north(s.w + 2.6, -3.2); s.scale_bar(0, s.h + 2.4)
    s.text(0, s.h + 1.6, 'LEVEL 02 GENERAL ARRANGEMENT', 0.5, 700, INK, 'start', spacing=0.04)
    s.title_block('Northgate General: Ward 7 refurbishment', 'Level 02 GA', 'CB-NGH-A-GA-201', 'D')
    return s

# ======================= Leeds Diagnostic Centre: three floors =======================
def leeds_shell(s, t=0.3):
    for a in [(0, 0, 36, 0), (0, 20, 36, 20), (0, 0, 0, 20), (36, 0, 36, 20)]: s.wall(*a, t=t)

def leeds():
    s = Sheet(48, 30, mb=9)
    s.frame()
    s.grid([0, 8, 16, 22, 28, 36], [0, 10, 20])
    room(s, 0, 0, 16, 20, 'G.01', 'Ground floor MRI suite', '320 m²  ·  shell, RF cage to follow', top=True); mri(s, 8, 11); s.zone('Ground floor MRI suite', 0, 0, 16, 20, 'mri')
    room(s, 16, 0, 12, 20, 'G.02', 'Ground floor CT', top=True); ct(s, 22, 9.5); s.zone('Ground floor CT', 16, 0, 12, 20, 'room')
    room(s, 28, 0, 8, 8, 'G.03', 'Main switch room'); unit(s, 28.6, 0.5, 6.8, 1.0, 'LV SWITCHBOARD'); unit(s, 28.6, 6.0, 2.2, 1.5, 'DB-2'); s.zone('Main switch room', 28, 0, 8, 8, 'plant')
    room(s, 28, 8, 8, 12, 'G.04', 'Stair and riser'); stair(s, 29, 16.4, 6, 2.8)
    leeds_shell(s)
    for a in [(16, 0, 16, 20), (28, 0, 28, 20), (28, 8, 36, 8)]: s.wall(*a, t=0.2)
    for d in [(6, 20, 'h', 1.8, 0.3, -1), (20, 20, 'h', 1.8, 0.3, -1), (16, 16, 'v', 1.2, 0.2, 1), (31, 8, 'h', 1.0, 0.2, 1), (30, 20, 'h', 1.0, 0.3, -1)]:
        x, y, side, w, t, sw = d; s.door(x, y, side, w, t, sw)
    for a in [(18, 0, 26, 0), (0, 3, 0, 16)]: s.window(*a)
    s.rect(38.5, 0, 9.5, 20, 'url(#hatch)', SOFT, 0.03, '0.5 0.2'); s.text(43.25, 10.2, 'MATERIALS LAYDOWN', 0.34, 700, SOFT)
    s.rect(-1.5, 22, 50, 8, 'url(#tarmac)', SOFT, 0.02); s.zone('External works', -1.5, 22, 50, 8, 'external')
    s.line(-1.5, 29.4, 48.5, 29.4, 0.06, '#b45f00', '0.5 0.25'); s.text(48.3, 29.1, 'SITE HOARDING', 0.28, 700, '#b45f00', 'end')
    unit(s, 1, 23.5, 6, 2.6, 'WELFARE'); unit(s, 8, 23.5, 6, 2.6, 'SITE OFFICE'); unit(s, 15, 23.5, 3, 2.6, 'DRYING')
    bays(s, 22, 23, 6, 2.5, 4.5); s.text(30, 28.6, 'CONTRACTOR PARKING', 0.3, 600, SOFT)
    s.rect(39, 23, 8, 5, 'none', '#b45f00', 0.04, '0.4 0.2'); s.text(43, 25.7, 'CRANE PAD', 0.3, 700, '#b45f00')
    s.north(s.w + 2.6, -3.2); s.scale_bar(0, s.h + 2.4)
    s.text(0, s.h + 1.6, 'GROUND FLOOR AND SITE GENERAL ARRANGEMENT', 0.5, 700, INK, 'start', spacing=0.04)
    s.title_block('Leeds Diagnostic Centre', 'Ground floor and site GA', 'CB-LDC-A-GA-100', 'F')
    return s

def leeds_first():
    s = Sheet(36, 20, mb=9)
    s.frame()
    s.grid([0, 8, 16, 22, 28, 36], [0, 10, 20])
    room(s, 0, 0, 14, 20, 'F.01', 'Staff offices', top=True)
    for i in range(3):
        for j in range(2): s.rect(1 + i * 4.2, 6 + j * 6, 3.2, 1.6, PAPER, SOFT, 0.02)
    s.zone('First floor offices', 0, 0, 14, 20, 'room')
    room(s, 14, 0, 14, 12, 'F.02', 'Reporting room')
    for i in range(4): s.rect(15 + i * 3.2, 1, 2.6, 1.2, PAPER, SOFT, 0.02)
    room(s, 14, 12, 14, 8, 'F.03', 'Landing and stair'); stair(s, 15, 16.4, 6, 2.8)
    room(s, 28, 0, 8, 20, 'F.04', 'First floor plant', '160 m²  ·  live services', top=True)
    unit(s, 28.6, 4, 6.8, 3, 'AHU 02'); unit(s, 28.6, 8.5, 3, 3, 'CHILLER'); unit(s, 32.2, 8.5, 3.2, 3, 'MRI CHILLER'); unit(s, 28.6, 13, 6.8, 2, 'RISER')
    s.zone('First floor plant', 28, 0, 8, 20, 'plant')
    leeds_shell(s)
    for a in [(14, 0, 14, 20), (28, 0, 28, 20), (14, 12, 28, 12)]: s.wall(*a, t=0.2)
    for d in [(14, 14, 'v', 1.0, 0.2, -1), (20, 12, 'h', 1.0, 0.2, -1), (28, 17, 'v', 1.2, 0.2, 1)]:
        x, y, side, w, t, sw = d; s.door(x, y, side, w, t, sw)
    for a in [(2, 0, 12, 0), (16, 0, 26, 0), (0, 3, 0, 17)]: s.window(*a)
    s.north(s.w + 2.6, -3.2); s.scale_bar(0, s.h + 2.4)
    s.text(0, s.h + 1.6, 'FIRST FLOOR GENERAL ARRANGEMENT', 0.5, 700, INK, 'start', spacing=0.04)
    s.title_block('Leeds Diagnostic Centre', 'First floor GA', 'CB-LDC-A-GA-101', 'D')
    return s

def leeds_roof():
    s = Sheet(36, 20, mb=9)
    s.frame()
    s.grid([0, 8, 16, 22, 28, 36], [0, 10, 20])
    s.rect(0, 0, 36, 20, '#fafafa', 'none', 0)
    for x in (4, 10): s.rect(x, 7, 3, 6, PAPER, SOFT, 0.025); s.line(x, 7, x + 3, 13, 0.012, FAINT)
    s.text(8.5, 15, 'ROOFLIGHTS', 0.28, 600, SOFT)
    for x in (4, 12, 19):
        s.add(f'<path d="M{s.X(x)} {s.Y(3)} v2.2 l-0.25 -0.4 m0.25 0.4 l0.25 -0.4" fill="none" stroke="{SOFT}" stroke-width="0.03"/>')
    s.text(12, 2.4, 'FALLS TO OUTLETS', 0.26, 600, SOFT)
    s.room_label(0, 0, 22, 20, 'R.01', 'Membrane roof', '440 m²  ·  no access without permit')
    s.rect(22.6, 0.6, 12.8, 18.8, 'url(#hatch)', 'none', 0)
    unit(s, 24, 2, 5, 6, 'AHU 01'); unit(s, 30, 2, 4, 4, 'CHILLER'); unit(s, 30, 7, 4, 2.4, 'CONDENSERS')
    s.room_label(22, 9.6, 14, 8, 'R.02', 'Roof plant deck', '210 m²  ·  edge protection')
    s.zone('Roof plant deck', 22, 0, 14, 20, 'plant')
    s.rect(0.5, 0.5, 35, 19, 'none', '#b45f00', 0.06, '0.6 0.25'); s.text(35.3, 19.0, 'TEMPORARY EDGE PROTECTION', 0.26, 700, '#b45f00', 'end')
    s.rect(36.2, 6, 3.4, 5, 'none', INK, 0.04, '0.3 0.15'); s.text(37.9, 8.7, 'MEWP', 0.28, 700); s.text(37.9, 9.2, 'ACCESS', 0.26, 600, SOFT)
    leeds_shell(s, 0.45)
    s.north(s.w + 2.6, -3.2); s.scale_bar(0, s.h + 2.4)
    s.text(0, s.h + 1.6, 'ROOF PLAN', 0.5, 700, INK, 'start', spacing=0.04)
    s.title_block('Leeds Diagnostic Centre', 'Roof plan', 'CB-LDC-A-GA-102', 'C')
    return s


if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    out = os.path.join(here, '..', 'public', 'plans')
    os.makedirs(out, exist_ok=True)
    # site variable in demo.sql, drawing name, file, generator
    sheets = [
        ('ldc', 'Ground floor', 'leeds', leeds), ('ldc', 'First floor', 'leeds-first', leeds_first), ('ldc', 'Roof', 'leeds-roof', leeds_roof),
        ('ngh', 'Level 02', 'northgate', northgate),
        ('rcc', 'Ground floor', 'riverside', riverside),
    ]
    for site, name, key, fn in sheets:
        s = fn()
        open(os.path.join(out, key + '.svg'), 'w').write(s.svg())
        print(json.dumps({'site': site, 'name': name, 'image': f'/plans/{key}.svg', 'h': round(100 * s.SH / s.SW, 2), 'zones': s.zones}))
