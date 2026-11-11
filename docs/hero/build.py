#!/usr/bin/env python3
"""Build docs/hero-light.svg and docs/hero-dark.svg, the README's hero.

A honeycomb: every cell is a customer's PC with its own AI agent at work, and the
technician sits in the middle. A working cell shows a small monitor, and a line traces
round inside its edge; when the fix lands the cell turns green and the monitor becomes a
tick. Now and then a cell beside the middle asks for an approval the team's rules hold: it
shows a key and turns cobalt, the middle cell turns cobalt with it, and the cell goes
straight on to fixed. The rest of the time the middle cell is quiet. The cells run on
their own clocks, so the work never stops. A faint outer ring stands for the customers
beyond the picture. Colors and fonts are the technician app's Porcelain tokens
(technician-app/src/styles/tokens.css).

Run from the repository root: python3 docs/hero/build.py
It subsets the app's bundled fonts (technician-app/src/fonts, OFL) with fonttools, so it
needs `uvx` (or pyftsubset with brotli on the PATH), and embeds them in the SVG.
"""
import base64, math, pathlib, shutil, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'docs'
FONT_DIR = ROOT / 'technician-app' / 'src' / 'fonts'
TMP = pathlib.Path(tempfile.mkdtemp())
SUBSET = ['pyftsubset'] if shutil.which('pyftsubset') else ['uvx', '-q', '--from', 'fonttools', '--with', 'brotli', 'pyftsubset']


def font(name):
    out = TMP / f'{name}.woff2'
    subprocess.run(SUBSET + [str(FONT_DIR / f'{name}.ttf'), '--unicodes=U+0020-007E,U+00E9,U+2019',
                             '--flavor=woff2', '--layout-features=kern,liga', f'--output-file={out}'], check=True)
    return base64.b64encode(out.read_bytes()).decode()


FONTS = f"""
@font-face {{ font-family: 'Barlow Condensed'; font-weight: 600; src: url(data:font/woff2;base64,{font('BarlowCondensed-SemiBold')}) format('woff2'); }}
@font-face {{ font-family: 'Atkinson Next'; font-weight: 400 700; src: url(data:font/woff2;base64,{font('AtkinsonHyperlegibleNext-wght')}) format('woff2'); }}
"""

LIGHT = dict(surface='#F6F7FA', card='#FFFFFF', ink='#111827', ink2='#4B5565', rule='#C2C9D6', glyph='#6B7280',
             live='#2F5BFF', live_ink='#2346D6', on_live='#FFFFFF', primary='#16213D', on_primary='#FFFFFF',
             online='#0E8457', online_soft='#DCF2E8', ghost='#C9D0DC',
             you_soft='#D6DFFF', ask='#2F5BFF', on_ask='#FFFFFF')
# Dark idle cells sit a step above the app's card color so the honeycomb keeps its shape, and an
# asking cell uses the light theme's deep cobalt so the approval reads as strongly as in light mode.
DARK = dict(surface='#0F141D', card='#1A2231', ink='#E6EAF2', ink2='#9AA4B5', rule='#34405A', glyph='#9AA4B5',
            live='#6B8DFF', live_ink='#9DB3FF', on_live='#07102E', primary='#E6EAF2', on_primary='#0B1220',
            online='#3DD598', online_soft='#0F2D22', ghost='#2A3346',
            you_soft='#1C2A5E', ask='#2F5BFF', on_ask='#FFFFFF')

R = 60                      # center to corner of a cell
GAP = 5                     # space between cells
INSET = 6                   # how far inside its cell the working line runs
CX, CY = 930, 322           # the middle, where the technician sits
SQ3 = math.sqrt(3)

# The two rings around the technician, as (q, r) axial coordinates, each with a customer,
# its cycle in seconds, how far into the cycle it starts, whether it asks for an approval,
# and what the still frame (no motion) shows: 'fixed', 'ask' or a share of the edge traced.
# The two askers touch the middle cell, share one cycle length and run half a cycle apart,
# so they never ask at the same time and the middle is quiet most of the time.
CELLS = [
    ((1, -1), 'Bakery', 11, 2.0, False, 'fixed'),
    ((1, 0), 'Clinic', 12, 4.0, True, 'ask'),
    ((0, 1), 'Café', 10, 4.0, False, .55),
    ((-1, 1), 'Pharmacy', 14, 10.5, False, 'fixed'),
    ((-1, 0), 'Salon', 12, 10.0, True, .3),
    ((0, -1), 'Garage', 15, 12.0, False, 'fixed'),
    ((2, -2), 'Hotel', 12, 5.5, False, .75),
    ((2, -1), 'Florist', 12, 7.4, False, 'fixed'),
    ((2, 0), 'Gym', 14, 3.0, False, .4),
    ((1, 1), 'Dental', 11, 9.5, False, 'fixed'),
    ((0, 2), 'Bistro', 13, 0.5, False, .65),
    ((-1, 2), 'Optician', 15, 2.0, False, 'fixed'),
    ((-2, 2), 'Kiosk', 12, 11.0, False, .2),
    ((-2, 1), 'Market', 10, 2.5, False, 'fixed'),
    ((-2, 0), 'Studio', 14, 7.0, False, .5),
    ((-1, -1), 'Bookshop', 11, 9.0, False, .6),
    ((0, -2), 'Pizzeria', 13, 9.0, False, .85),
    ((1, -2), 'Hostel', 12, 1.5, False, 'fixed'),
]


def center(q, r):
    return CX + R * SQ3 * (q + r / 2), CY + R * 1.5 * r


def hexagon(x, y, rad):
    # Pointy top; the path starts at the top corner so a traced edge runs clockwise from there.
    pts = [(x + rad * math.cos(math.radians(-90 + 60 * k)), y + rad * math.sin(math.radians(-90 + 60 * k))) for k in range(6)]
    return 'M' + ' L'.join(f'{a:.1f} {b:.1f}' for a, b in pts) + ' Z'


def monitor(x, y, cls):
    return (f'<g class="{cls}"><rect x="{x - 11:.1f}" y="{y - 30:.1f}" width="22" height="15" rx="3" class="mon"/>'
            f'<path d="M{x - 5:.1f} {y - 10:.1f}h10" class="mon"/></g>')


def key(x, y, cls):
    return (f'<g class="{cls}"><circle cx="{x - 7:.1f}" cy="{y - 22:.1f}" r="6"/>'
            f'<path d="M{x - 1:.1f} {y - 22:.1f}h13M{x + 8:.1f} {y - 22:.1f}v5M{x + 12:.1f} {y - 22:.1f}v4"/></g>')


def person(x, y, cls):
    return (f'<g class="{cls}"><circle cx="{x}" cy="{y - 17}" r="9"/>'
            f'<path d="M{x - 15} {y + 8}a15 13 0 0 1 30 0"/></g>')


def svg(t):
    # Layers, bottom to top: the cells, then their marks, names and asking cells, then the middle cell.
    css, cells, tops, middles, ghosts = [], [], [], [], []
    rad = R - GAP / 2
    per = 6 * (rad - INSET)

    # A faint outer ring: more customers than the picture holds.
    for q in range(-3, 4):
        for r in range(-3, 4):
            if max(abs(q), abs(r), abs(q + r)) == 3:
                x, y = center(q, r)
                ghosts.append(f'<path d="{hexagon(x, y, rad)}" class="ghost"/>')

    for i, ((q, r), name, cyc, off, asks, still) in enumerate(CELLS):
        x, y = center(q, r)
        hx = hexagon(x, y, rad)
        timing = f'animation-duration: {cyc}s; animation-delay: -{off}s;'
        trace = 'traceask' if asks else 'trace'

        trace_still = 0 if still in ('fixed', 'ask') else round(per * (1 - still))
        trace_on = 0 if still == 'fixed' else 1
        css.append(f'.t{i} {{ stroke-dasharray: {per:.0f}; stroke-dashoffset: {trace_still}; opacity: {trace_on}; animation-name: {trace}; {timing} }}')
        css.append(f'.f{i} {{ opacity: {1 if still == "fixed" else 0}; animation-name: fixed; {timing} }}')
        css.append(f'.m{i} {{ opacity: {0 if still == "fixed" else 1}; animation-name: working; {timing} }}')
        cells.append(f'<path d="{hx}" class="cell"/>')
        cells.append(f'<path d="{hx}" class="done f{i} a"/>')
        cells.append(f'<path d="{hexagon(x, y, rad - INSET)}" class="track m{i} a"/>')
        cells.append(f'<path d="{hexagon(x, y, rad - INSET)}" class="edge t{i} a"/>')
        tops.append(monitor(x, y, f'm{i} a'))
        tops.append(f'<path d="M{x - 8:.1f} {y - 22:.1f}l6 6 11-12" class="tick f{i} a"/>')
        tops.append(f'<text x="{x:.1f}" y="{y + 17:.1f}" class="disp name" text-anchor="middle">{name}</text>')
        if asks:
            on = 1 if still == 'ask' else 0
            css.append(f'.q{i} {{ opacity: {on}; animation-name: ask; {timing} }}')
            tops.append(f'<g class="q{i} a"><path d="{hx}" class="asking"/>{key(x, y, "onlive")}'
                        f'<text x="{x:.1f}" y="{y + 17:.1f}" class="disp name onlivet" text-anchor="middle">{name}</text></g>')
            # The middle cell answers: it turns cobalt for exactly as long as this cell asks.
            middles.append(f'<g class="q{i} a"><path d="{hexagon(CX, CY, rad)}" class="asking"/>'
                           f'{person(CX, CY - 4, "onlive")}'
                           f'<text x="{CX}" y="{CY + 32}" class="disp name onlivet" text-anchor="middle">You</text></g>')

    nl = '\n'
    you = hexagon(CX, CY, rad)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640" role="img" aria-labelledby="t d">
<title id="t">Support-MCP: every customer's PC gets its own AI agent, and one technician looks after all of them</title>
<desc id="d">Cells of customer PCs, a bakery, a clinic, a cafe, a pharmacy and fourteen more, each with its own AI agent at work. A working cell shows a small monitor and a line tracing round inside its edge; when the fix lands the cell turns green and shows a tick. The technician sits in the middle cell. Now and then a cell beside the middle shows a key and turns blue to ask for an approval the team's rules hold, the middle cell turns blue with it, and the cell goes straight on to fixed. A faint outer ring of empty cells stands for more customers.</desc>
<defs>
<clipPath id="frame"><rect width="1280" height="640" rx="22"/></clipPath>
<style>
{FONTS}
.disp {{ font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; font-weight: 600; }}
.body {{ font-family: 'Atkinson Next', 'Segoe UI', system-ui, sans-serif; }}
.word {{ font-size: 68px; fill: {t['ink']}; letter-spacing: .5px; }}
.lede {{ font-size: 36px; fill: {t['ink2']}; }}
.strong {{ font-weight: 700; fill: {t['live_ink']}; }}
.ghost {{ fill: none; stroke: {t['ghost']}; stroke-width: 1.5; stroke-dasharray: 4 6; }}
.cell {{ fill: {t['card']}; stroke: {t['rule']}; stroke-width: 1.5; }}
.done {{ fill: {t['online_soft']}; stroke: {t['online']}; stroke-width: 3; }}
.edge {{ fill: none; stroke: {t['live']}; stroke-width: 2.75; stroke-linejoin: round; stroke-linecap: round; }}
.edge.a {{ animation-timing-function: linear; }}
.track {{ fill: none; stroke: {t['live']}; stroke-opacity: .18; stroke-width: 2.75; }}
.mon {{ fill: none; stroke: {t['glyph']}; stroke-width: 2.2; stroke-linecap: round; }}
.onlive .mon, .onlive {{ fill: none; stroke: {t['on_ask']}; stroke-width: 2.2; stroke-linecap: round; }}
g.onlive circle, g.onlive path {{ stroke-width: 3.5; }}
.tick {{ fill: none; stroke: {t['online']}; stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round; }}
.asking {{ fill: {t['ask']}; stroke: {t['ask']}; stroke-width: 3; }}
.name {{ font-size: 23px; fill: {t['ink']}; }}
.onlivet {{ fill: {t['on_ask']}; stroke: none; }}
.you {{ fill: {t['you_soft']}; stroke: {t['live']}; stroke-width: 3.5; }}
.youglyph {{ fill: none; stroke: {t['live']}; stroke-width: 3.5; stroke-linecap: round; }}
.youname {{ font-size: 24px; font-weight: 700; fill: {t['live_ink']}; }}
.a {{ animation-iteration-count: infinite; animation-timing-function: ease-in-out; animation-fill-mode: both; }}
@keyframes trace {{ 0% {{ stroke-dashoffset: {per:.0f}; opacity: 0; }} 3% {{ opacity: 1; }} 66% {{ stroke-dashoffset: 0; opacity: 1; }} 69%, 100% {{ stroke-dashoffset: 0; opacity: 0; }} }}
@keyframes traceask {{ 0% {{ stroke-dashoffset: {per:.0f}; opacity: 0; }} 3% {{ opacity: 1; }} 52% {{ stroke-dashoffset: {per * .3:.0f}; opacity: 1; }} 53%, 100% {{ stroke-dashoffset: {per * .3:.0f}; opacity: 0; }} }}
@keyframes working {{ 0%, 69% {{ opacity: 1; }} 70.5%, 93% {{ opacity: 0; }} 95.5%, 100% {{ opacity: 1; }} }}
@keyframes fixed {{ 0%, 70.5% {{ opacity: 0; }} 73%, 93% {{ opacity: 1; }} 95.5%, 100% {{ opacity: 0; }} }}
@keyframes ask {{ 0%, 52% {{ opacity: 0; }} 54%, 70% {{ opacity: 1; }} 72.5%, 100% {{ opacity: 0; }} }}
{nl.join(css)}
@media (prefers-reduced-motion: reduce) {{ .a {{ animation: none; }} }}
</style>
</defs>

<rect width="1280" height="640" rx="22" fill="{t['surface']}"/>
<g clip-path="url(#frame)">
{nl.join(ghosts)}
{nl.join(cells)}
{nl.join(tops)}
<path d="{you}" class="you"/>
<g class="youglyph"><circle cx="{CX}" cy="{CY - 19}" r="11"/><path d="M{CX - 18} {CY + 10}a18 15 0 0 1 36 0"/></g>
<text x="{CX}" y="{CY + 32}" class="disp youname" text-anchor="middle">You</text>
{nl.join(middles)}
</g>
<rect x=".75" y=".75" width="1278.5" height="638.5" rx="21.5" fill="none" stroke="{t['rule']}" stroke-width="1.5"/>

<g transform="translate(72 136)" fill="none" stroke="{t['live']}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
  <rect x="2" y="2" width="52" height="38" rx="7"/><path d="M18 52h20M28 40v12"/>
</g>
<text x="142" y="181" class="disp word">Support-MCP</text>
<text x="72" y="282" class="body lede">Every customer's PC gets</text>
<text x="72" y="328" class="body lede">its own AI agent.</text>
<text x="72" y="410" class="body lede strong">One technician looks</text>
<text x="72" y="456" class="body lede strong">after all of them.</text>
</svg>
'''


for mode, tokens in (('light', LIGHT), ('dark', DARK)):
    (OUT / f'hero-{mode}.svg').write_text(svg(tokens))
    print(mode, (OUT / f'hero-{mode}.svg').stat().st_size)
