#!/usr/bin/env python3
"""Build docs/hero-light.svg and docs/hero-dark.svg, the README's hero.

One held action, drawn as the technician app's activity timeline: the agent asks for
restart_pc, the team's rules hold it, a technician approves with a fresh code, the PC
restarts and the session comes back. The customer's corner window, top right, never changes.
Colors and fonts are the technician app's Porcelain tokens (technician-app/src/styles/tokens.css).

Run from the repository root: python3 docs/hero/build.py
It subsets the app's bundled fonts (technician-app/src/fonts, OFL) with fonttools, so it needs
`uvx` (or pyftsubset with brotli on the PATH), and embeds them in the SVG.
"""
import base64, pathlib, shutil, subprocess, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'docs'
FONT_DIR = ROOT / 'technician-app' / 'src' / 'fonts'
TMP = pathlib.Path(tempfile.mkdtemp())
SUBSET = ['pyftsubset'] if shutil.which('pyftsubset') else ['uvx', '-q', '--from', 'fonttools', '--with', 'brotli', 'pyftsubset']

def font(name):
    out = TMP / f'{name}.woff2'
    subprocess.run(SUBSET + [str(FONT_DIR / f'{name}.ttf'), '--unicodes=U+0020-007E,U+00B7,U+2026,U+2192,U+2713',
                             '--flavor=woff2', '--layout-features=kern,liga,tnum', f'--output-file={out}'], check=True)
    return base64.b64encode(out.read_bytes()).decode()

FONTS = f"""
@font-face {{ font-family: 'Barlow Condensed'; font-weight: 600; src: url(data:font/woff2;base64,{font('BarlowCondensed-SemiBold')}) format('woff2'); }}
@font-face {{ font-family: 'Atkinson Next'; font-weight: 400 700; src: url(data:font/woff2;base64,{font('AtkinsonHyperlegibleNext-wght')}) format('woff2'); }}
@font-face {{ font-family: 'Atkinson Mono'; font-weight: 400 500; src: url(data:font/woff2;base64,{font('AtkinsonHyperlegibleMono-wght')}) format('woff2'); }}
"""

LIGHT = dict(desk='#DCE1EA', surface='#F6F7FA', card='#FFFFFF', ink='#111827', ink2='#4B5565', rule='#D8DDE6',
             live='#2F5BFF', live_ink='#2346D6', live_soft='#E8EDFF', live_line='#B9C7FF',
             online='#0E8457', online_soft='#DCF2E8', end_ink='#B0242F', end_soft='#FBE4E6', track='#C9D0DC')
DARK = dict(desk='#070A10', surface='#0F141D', card='#151B26', ink='#E6EAF2', ink2='#9AA4B5', rule='#263046',
            live='#6B8DFF', live_ink='#9DB3FF', live_soft='#18224A', live_line='#2E4080',
            online='#3DD598', online_soft='#0F2D22', end_ink='#FFB0B6', end_soft='#3A1A1F', track='#2A3346')

# The loop is 11 s. Each step's keyframes name the share of the loop where it appears.
LOOP = 11

def svg(t, mode):
    stops = [172, 482, 792, 1092]
    y = 400
    digits = '481207'
    box_w, gap = 36, 8
    box_x0 = stops[2] - (6 * box_w + 5 * gap) / 2

    boxes = []
    for i, d in enumerate(digits):
        x = box_x0 + i * (box_w + gap)
        boxes.append(
            f'<g class="dg d{i}"><rect x="{x:.0f}" y="298" width="{box_w}" height="48" rx="8" class="box"/>'
            f'<text x="{x + box_w / 2:.0f}" y="331" class="mono code" text-anchor="middle">{d}</text></g>')

    # Per-digit keyframes: digit i appears at 30% + 4% * i and stays until the loop fades.
    digit_css = '\n'.join(
        f'.d{i} {{ animation-name: dig{i}; }} @keyframes dig{i} {{ 0%, {30 + 4 * i}% {{ opacity: .0; }} {31 + 4 * i}%, 94% {{ opacity: 1; }} 100% {{ opacity: 0; }} }}'
        for i in range(6))

    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="560" viewBox="0 0 1280 560" role="img" aria-labelledby="t d">
<title id="t">Support-MCP: your AI agent fixes the customer's Windows PC, and your team decides what it may touch</title>
<desc id="d">One action, step by step. The AI agent asks to restart a PC with restart_pc. The team's rules hold it for approval, with 4 minutes 52 seconds left. A technician approves it with a fresh six-digit code from an authenticator app. The PC restarts and the session comes back. Top right, the customer's corner window says a remote support agent is connected, the whole time: the customer is never asked about the action.</desc>
<defs><style>
{FONTS}
.disp {{ font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; font-weight: 600; }}
.body {{ font-family: 'Atkinson Next', 'Segoe UI', system-ui, sans-serif; }}
.mono {{ font-family: 'Atkinson Mono', Consolas, ui-monospace, monospace; font-variant-numeric: tabular-nums; }}
.word {{ font-size: 68px; fill: {t['ink']}; letter-spacing: .5px; }}
.lede {{ font-size: 30px; fill: {t['ink2']}; }}
.lede b {{ font-weight: 700; fill: {t['live_ink']}; }}
.cap {{ font-size: 23px; fill: {t['ink']}; font-weight: 600; }}
.sub {{ font-size: 19px; fill: {t['ink2']}; }}
.chip {{ fill: {t['card']}; stroke: {t['rule']}; stroke-width: 1.5; }}
.chiptext {{ font-size: 24px; fill: {t['ink']}; }}
.box {{ fill: {t['card']}; stroke: {t['live']}; stroke-width: 2; }}
.code {{ font-size: 28px; fill: {t['ink']}; font-weight: 500; }}
.track {{ stroke: {t['track']}; stroke-width: 4; stroke-linecap: round; }}
.done {{ stroke: {t['live']}; stroke-width: 4; stroke-linecap: round; }}
.wait {{ stroke: {t['live']}; stroke-width: 4; stroke-dasharray: 2 12; stroke-linecap: round; }}
.dot {{ fill: {t['live']}; }}
.ring {{ fill: {t['surface']}; stroke: {t['live']}; stroke-width: 4; }}
.ok {{ fill: {t['online']}; }}
.okt {{ fill: {t['online']}; }}
.win {{ fill: {t['card']}; stroke: {t['rule']}; stroke-width: 1.5; }}
.wt {{ font-size: 15px; fill: {t['ink2']}; }}
.wm {{ font-size: 20px; fill: {t['ink']}; font-weight: 600; }}
.ws {{ font-size: 15px; fill: {t['ink2']}; }}
.end {{ fill: {t['end_soft']}; }}
.endt {{ font-size: 16px; fill: {t['end_ink']}; font-weight: 600; }}
.note {{ font-size: 17px; fill: {t['ink2']}; }}

/* One loop, in order: ask, hold, code, approve, restart, back. Without motion, all of it shows. */
.a {{ animation-duration: {LOOP}s; animation-iteration-count: infinite; animation-timing-function: ease-out; animation-fill-mode: both; }}
.seg1 {{ stroke-dasharray: 340; animation-name: seg1; }}
@keyframes seg1 {{ 0%, 4% {{ stroke-dashoffset: 340; }} 14%, 94% {{ stroke-dashoffset: 0; opacity: 1; }} 100% {{ opacity: 0; }} }}
.s2 {{ animation-name: s2; }}
@keyframes s2 {{ 0%, 13% {{ opacity: 0; }} 16%, 94% {{ opacity: 1; }} 100% {{ opacity: 0; }} }}
.seg2 {{ stroke-dasharray: 340; animation-name: seg2; }}
@keyframes seg2 {{ 0%, 18% {{ stroke-dashoffset: 340; }} 29%, 94% {{ stroke-dashoffset: 0; opacity: 1; }} 100% {{ opacity: 0; }} }}
.s3 {{ animation-name: s3; }}
@keyframes s3 {{ 0%, 27% {{ opacity: 0; }} 30%, 94% {{ opacity: 1; }} 100% {{ opacity: 0; }} }}
.dg {{ animation-duration: {LOOP}s; animation-iteration-count: infinite; animation-fill-mode: both; animation-timing-function: steps(1, end); }}
{digit_css}
.okm {{ animation-name: okm; }}
@keyframes okm {{ 0%, 55% {{ opacity: 0; }} 58%, 94% {{ opacity: 1; }} 100% {{ opacity: 0; }} }}
.seg3 {{ animation-name: seg3; }}
@keyframes seg3 {{ 0%, 58% {{ opacity: 0; stroke-dashoffset: 0; }} 60% {{ opacity: 1; stroke-dashoffset: 0; }} 76% {{ opacity: 1; stroke-dashoffset: -84; }} 94% {{ opacity: 1; stroke-dashoffset: -84; }} 100% {{ opacity: 0; }} }}
.s4 {{ animation-name: s4; }}
@keyframes s4 {{ 0%, 75% {{ opacity: 0; }} 78%, 94% {{ opacity: 1; }} 100% {{ opacity: 0; }} }}
@media (prefers-reduced-motion: reduce) {{ .a, .dg {{ animation: none; }} }}
</style></defs>

<rect width="1280" height="560" rx="22" fill="{t['surface']}"/>
<rect x=".75" y=".75" width="1278.5" height="558.5" rx="21.5" fill="none" stroke="{t['rule']}" stroke-width="1.5"/>

<!-- The product mark: the monitor from the app's title bar. -->
<g transform="translate(72 66)" fill="none" stroke="{t['live']}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
  <rect x="2" y="2" width="52" height="38" rx="7"/><path d="M18 52h20M28 40v12"/>
</g>
<text x="142" y="111" class="disp word">Support-MCP</text>
<text x="72" y="172" class="body lede">Your AI agent fixes the customer's Windows PC.</text>
<text x="72" y="212" class="body lede"><tspan font-weight="700" fill="{t['live_ink']}">Your team decides what it may touch.</tspan></text>

<!-- The customer's corner window. It reads the same from the first step to the last. -->
<g transform="translate(868 52)">
  <rect width="340" height="168" rx="12" class="win"/>
  <path d="M0 12a12 12 0 0 1 12-12h316a12 12 0 0 1 12 12v-7H0z" fill="{t['online']}"/>
  <rect x="0" y="4" width="340" height="2" fill="{t['online']}"/>
  <g fill="none" stroke="{t['ink2']}" stroke-width="1.6"><rect x="18" y="22" width="15" height="11" rx="2"/><path d="M22 37h7"/></g>
  <text x="42" y="33" class="body wt">Remote support</text>
  <rect x="18" y="52" width="44" height="44" rx="10" fill="{t['online_soft']}"/>
  <path d="M30 78v-5a10 10 0 0 1 20 0v5M30 76h4v8h-4zM46 76h4v8h-4z" fill="none" stroke="{t['online']}" stroke-width="2.4" stroke-linejoin="round"/>
  <text x="76" y="68" class="body wm">A remote support agent is</text>
  <text x="76" y="94" class="body wm">connected to your machine.</text>
  <line x1="0" y1="116" x2="340" y2="116" stroke="{t['rule']}" stroke-width="1.5"/>
  <text x="18" y="146" class="body ws">Ends by itself in 24 h</text>
  <rect x="220" y="128" width="104" height="28" rx="6" class="end"/>
  <text x="272" y="147" class="body endt" text-anchor="middle">End session</text>
</g>
<text x="1208" y="250" class="body note" text-anchor="end">What the customer sees, the whole time.</text>

<!-- The action's timeline. -->
<line x1="{stops[0]}" y1="{y}" x2="{stops[3]}" y2="{y}" class="track"/>
<line x1="{stops[0]}" y1="{y}" x2="{stops[1]}" y2="{y}" class="done seg1 a"/>
<line x1="{stops[1]}" y1="{y}" x2="{stops[2]}" y2="{y}" class="done seg2 a"/>
<line x1="{stops[2]}" y1="{y}" x2="{stops[3]}" y2="{y}" class="wait seg3 a"/>

<!-- 1. The agent asks. -->
<g>
  <rect x="{stops[0] - 92}" y="298" width="184" height="48" rx="10" class="chip"/>
  <text x="{stops[0]}" y="330" class="mono chiptext" text-anchor="middle">restart_pc</text>
  <circle cx="{stops[0]}" cy="{y}" r="11" class="dot"/>
  <text x="{stops[0]}" y="450" class="body cap" text-anchor="middle">The agent asks</text>
  <text x="{stops[0]}" y="478" class="body sub" text-anchor="middle">to restart the PC</text>
</g>

<!-- 2. The team's rules hold it. -->
<g class="s2 a">
  <rect x="{stops[1] - 96}" y="298" width="192" height="48" rx="10" class="chip"/>
  <text x="{stops[1]}" y="330" class="mono chiptext" text-anchor="middle">4:52 left</text>
  <circle cx="{stops[1]}" cy="{y}" r="11" class="ring"/>
  <text x="{stops[1]}" y="450" class="body cap" text-anchor="middle">The rules hold it</text>
  <text x="{stops[1]}" y="478" class="body sub" text-anchor="middle">restart needs approval</text>
</g>

<!-- 3. A technician approves with a fresh code. -->
<g class="s3 a">
  {''.join(boxes)}
  <circle cx="{stops[2]}" cy="{y}" r="11" class="ring"/>
  <text x="{stops[2]}" y="450" class="body cap" text-anchor="middle">A technician approves</text>
  <text x="{stops[2]}" y="478" class="body sub" text-anchor="middle">with a fresh authenticator code</text>
</g>
<g class="okm a">
  <circle cx="{stops[2]}" cy="{y}" r="13" class="ok"/>
  <path d="M{stops[2] - 6} {y}l4 4 8-9" fill="none" stroke="{t['surface']}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
</g>

<!-- 4. The PC restarts and the session comes back. -->
<g class="s4 a">
  <rect x="{stops[3] - 84}" y="298" width="168" height="48" rx="10" class="chip"/>
  <text x="{stops[3]}" y="330" class="mono chiptext" text-anchor="middle">attached</text>
  <circle cx="{stops[3]}" cy="{y}" r="11" class="dot"/>
  <text x="{stops[3]}" y="450" class="body cap" text-anchor="middle">The PC restarts</text>
  <text x="{stops[3]}" y="478" class="body sub" text-anchor="middle">and the session comes back</text>
</g>

<text x="72" y="528" class="body note">The relay checks the rules, and the PC checks them again.</text>
</svg>
'''

for mode, tokens in (('light', LIGHT), ('dark', DARK)):
    (OUT / f'hero-{mode}.svg').write_text(svg(tokens, mode))
    print(mode, (OUT / f'hero-{mode}.svg').stat().st_size)
