#!/usr/bin/env python3
"""Build docs/hero-light.svg and docs/hero-dark.svg, the README's hero.

A honeycomb: every cell is a customer's PC with its own AI agent at work, and the technician
sits in the middle. A cell's edge traces round while its agent works and turns green when
the fix lands. Now and then a cell turns blue and the middle lights up with it: the
technician is asked to approve an action the team's rules hold. The cells run on their own clocks, so the work never stops. A faint outer ring stands
for the customers beyond the picture. Colors and fonts are the technician app's Porcelain
tokens (technician-app/src/styles/tokens.css).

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

LIGHT = dict(surface='#F6F7FA', card='#FFFFFF', ink='#111827', ink2='#4B5565', rule='#D8DDE6',
             live='#2F5BFF', live_ink='#2346D6', on_live='#FFFFFF', primary='#16213D', on_primary='#FFFFFF',
             online='#0E8457', online_soft='#DCF2E8', ghost='#C9D0DC')
DARK = dict(surface='#0F141D', card='#151B26', ink='#E6EAF2', ink2='#9AA4B5', rule='#263046',
            live='#6B8DFF', live_ink='#9DB3FF', on_live='#07102E', primary='#E6EAF2', on_primary='#0B1220',
            online='#3DD598', online_soft='#0F2D22', ghost='#2A3346')

R = 60                      # center to corner of a cell
GAP = 5                     # space between cells
CX, CY = 900, 322           # the middle, where the technician sits
SQ3 = math.sqrt(3)

# The two rings around the technician, as (q, r) axial coordinates, each with a customer,
# its cycle in seconds, how far into the cycle it starts, whether it asks for an approval,
# and what the still frame (no motion) shows: 'fixed', 'ask' or a share of the edge traced.
CELLS = [
    ((1, -1), 'Bakery', 11, 2.0, False, 'fixed'),
    ((1, 0), 'Clinic', 13, 7.5, False, .45),
    ((0, 1), 'Café', 10, 4.0, False, .55),
    ((-1, 1), 'Pharmacy', 14, 10.5, False, 'fixed'),
    ((-1, 0), 'Salon', 12, 1.0, False, .3),
    ((0, -1), 'Garage', 15, 12.0, False, 'fixed'),
    ((2, -2), 'Hotel', 12, 5.5, False, .75),
    ((2, -1), 'Florist', 12, 7.0, True, 'ask'),
    ((2, 0), 'Gym', 14, 3.0, False, .4),
    ((1, 1), 'Dental', 11, 9.5, False, 'fixed'),
    ((0, 2), 'Bistro', 13, 0.5, False, .65),
    ((-1, 2), 'Optician', 15, 6.0, True, 'fixed'),
    ((-2, 2), 'Kiosk', 12, 11.0, False, .2),
    ((-2, 1), 'Market', 10, 2.5, False, 'fixed'),
    ((-2, 0), 'Studio', 14, 7.0, False, .5),
    ((-1, -1), 'Bookshop', 11, 0.5, True, 'fixed'),
    ((0, -2), 'Pizzeria', 13, 9.0, False, .85),
    ((1, -2), 'Hostel', 12, 1.5, False, 'fixed'),
]


def center(q, r):
    return CX + R * SQ3 * (q + r / 2), CY + R * 1.5 * r


def hexagon(x, y, rad):
    # Pointy top; the path starts at the top corner so a traced edge runs clockwise from there.
    pts = [(x + rad * math.cos(math.radians(-90 + 60 * k)), y + rad * math.sin(math.radians(-90 + 60 * k))) for k in range(6)]
    return 'M' + ' L'.join(f'{a:.1f} {b:.1f}' for a, b in pts) + ' Z'


def svg(t):
    # Layers, bottom to top: the cells, then ticks, names and asking cells, then the middle cell and its rings.
    css, cells, rings, tops, ghosts = [], [], [], [], []
    rad = R - GAP / 2
    per = 6 * rad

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

        trace_still = 0 if still in ('fixed', 'ask') else round(per * (1 - still))
        trace_on = 0 if still == 'fixed' else 1
        css.append(f'.t{i} {{ stroke-dasharray: {per:.0f}; stroke-dashoffset: {trace_still}; opacity: {trace_on}; animation-name: trace; {timing} }}')
        css.append(f'.f{i} {{ opacity: {1 if still == "fixed" else 0}; animation-name: fixed; {timing} }}')
        cells.append(f'<path d="{hx}" class="cell"/>')
        cells.append(f'<path d="{hx}" class="done f{i} a"/>')
        cells.append(f'<path d="{hx}" class="edge t{i} a"/>')
        tops.append(f'<path d="M{x - 8:.1f} {y - 20:.1f}l6 6 11-12" class="tick f{i} a"/>')
        tops.append(f'<text x="{x:.1f}" y="{y + 15:.1f}" class="disp name" text-anchor="middle">{name}</text>')
        if asks:
            css.append(f'.q{i} {{ opacity: {1 if still == "ask" else 0}; animation-name: ask; {timing} }}')
            css.append(f'.s{i} {{ opacity: {1 if still == "ask" else 0}; animation-name: ask; {timing} }}')
            tops.append(f'<g class="q{i} a"><path d="{hx}" class="asking"/>'
                         f'<text x="{x:.1f}" y="{y + 15:.1f}" class="disp name onlive" text-anchor="middle">{name}</text></g>')
            # While a cell asks, the middle cell lights up with it.
            rings.append(f'<path d="{hexagon(CX, CY, rad - 3)}" class="youring s{i} a"/>')

    nl = '\n'
    you = hexagon(CX, CY, rad)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640" role="img" aria-labelledby="t d">
<title id="t">Support-MCP: every customer's PC gets its own AI agent, and one technician looks after all of them</title>
<desc id="d">Cells of customer PCs, a bakery, a clinic, a cafe, a pharmacy and fourteen more, each with its own AI agent at work. A cell's edge traces round while its agent works and the cell turns green when the fix lands. In the middle cell sits the one technician. Now and then a cell turns blue and the middle cell lights up with it: the technician is asked to approve an action the team's rules hold. A faint outer ring of empty cells stands for more customers.</desc>
<defs>
<clipPath id="frame"><rect width="1280" height="640" rx="22"/></clipPath>
<style>
{FONTS}
.disp {{ font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; font-weight: 600; }}
.body {{ font-family: 'Atkinson Next', 'Segoe UI', system-ui, sans-serif; }}
.word {{ font-size: 68px; fill: {t['ink']}; letter-spacing: .5px; }}
.lede {{ font-size: 31px; fill: {t['ink2']}; }}
.strong {{ font-weight: 700; fill: {t['live_ink']}; }}
.ghost {{ fill: none; stroke: {t['ghost']}; stroke-width: 1.5; stroke-dasharray: 4 6; }}
.cell {{ fill: {t['card']}; stroke: {t['rule']}; stroke-width: 1.5; }}
.done {{ fill: {t['online_soft']}; stroke: {t['online']}; stroke-width: 3; }}
.edge {{ fill: none; stroke: {t['live']}; stroke-width: 4; stroke-linejoin: round; }}
.tick {{ fill: none; stroke: {t['online']}; stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round; }}
.asking {{ fill: {t['live']}; stroke: {t['live']}; stroke-width: 3; }}
.name {{ font-size: 22px; fill: {t['ink']}; }}
.onlive {{ fill: {t['on_live']}; }}
.youring {{ fill: none; stroke: {t['live']}; stroke-width: 7; stroke-linejoin: round; }}
.you {{ fill: {t['primary']}; }}
.youglyph {{ fill: none; stroke: {t['on_primary']}; stroke-width: 3.5; stroke-linecap: round; }}
.youname {{ font-size: 22px; fill: {t['on_primary']}; }}
.a {{ animation-iteration-count: infinite; animation-timing-function: linear; animation-fill-mode: both; }}
@keyframes trace {{ 0% {{ stroke-dashoffset: {per:.0f}; opacity: 1; }} 72% {{ stroke-dashoffset: 0; opacity: 1; }} 73%, 100% {{ stroke-dashoffset: 0; opacity: 0; }} }}
@keyframes fixed {{ 0%, 72% {{ opacity: 0; }} 73%, 94% {{ opacity: 1; }} 100% {{ opacity: 0; }} }}
@keyframes ask {{ 0%, 38% {{ opacity: 0; }} 39%, 54% {{ opacity: 1; }} 55%, 100% {{ opacity: 0; }} }}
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
{nl.join(rings)}
<circle cx="{CX}" cy="{CY - 17}" r="9" class="youglyph"/>
<path d="M{CX - 15} {CY + 8}a15 13 0 0 1 30 0" class="youglyph"/>
<text x="{CX}" y="{CY + 32}" class="disp youname" text-anchor="middle">You</text>
</g>
<rect x=".75" y=".75" width="1278.5" height="638.5" rx="21.5" fill="none" stroke="{t['rule']}" stroke-width="1.5"/>

<g transform="translate(72 70)" fill="none" stroke="{t['live']}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
  <rect x="2" y="2" width="52" height="38" rx="7"/><path d="M18 52h20M28 40v12"/>
</g>
<text x="142" y="115" class="disp word">Support-MCP</text>
<text x="72" y="226" class="body lede">Every customer's PC gets</text>
<text x="72" y="266" class="body lede">its own AI agent.</text>
<text x="72" y="330" class="body lede strong">One technician looks after</text>
<text x="72" y="370" class="body lede strong">all of them.</text>
</svg>
'''


for mode, tokens in (('light', LIGHT), ('dark', DARK)):
    (OUT / f'hero-{mode}.svg').write_text(svg(tokens))
    print(mode, (OUT / f'hero-{mode}.svg').stat().st_size)
