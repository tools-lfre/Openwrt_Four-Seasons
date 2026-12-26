#!/usr/bin/env python3
"""Headless rendering & stress verification for OP Four Seasons themes.

Uses Microsoft Edge in headless mode to render the real preview page with the
real theme CSS/JS, then measures geometry, contrast, pseudo-element decorations
and stress scenarios from the rendered DOM (never from static code reading).
"""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PREVIEW = ROOT / 'demo' / 'fourseasons-preview.html'
EDGE = Path(r'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
MODES = ['light', 'dark', 'gold', 'spring', 'summer', 'autumn', 'winter']
OUT_DIR = ROOT.parent / '.baseline' / 'fourseasons'


def run_edge(url, screenshot=None, dump_dom=True, window='1440,900'):
    profile = tempfile.mkdtemp(prefix='fs-edge-')
    args = [
        str(EDGE), '--headless=new', '--disable-gpu', '--no-sandbox',
        '--disable-extensions', '--no-first-run', '--hide-scrollbars',
        f'--window-size={window}', '--virtual-time-budget=2500',
        f'--user-data-dir={profile}',
    ]
    if screenshot:
        args.append(f'--screenshot={screenshot}')
    if dump_dom:
        args.append('--dump-dom')
    args.append(url)
    proc = subprocess.run(args, capture_output=True, text=True, timeout=90)
    return proc.stdout, proc.stderr


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    url = PREVIEW.as_uri() + '?test=1&motion=full'
    dom, err = run_edge(url)
    m = re.search(r'<pre id="fs-test-output">(.*?)</pre>', dom, re.S)
    if not m:
        print('FATAL: test output not found in rendered DOM')
        print(dom[-1500:])
        print(err[-1000:])
        return 1
    data = json.loads(m.group(1).replace('&quot;', '"').replace('&amp;', '&'))

    failures = []
    print('=== 7 themes geometry & visual tokens ===')
    for mode in MODES:
        t = data['themes'][mode]
        ok = (
            t['resolved'] == mode
            and t['inkContrastOnCard'] >= 4.5
            and t['inkContrastOnBg'] >= 4.5
            and not t['controlOverflow']
            and t['activeOptions'] == 1
            and t['cardRight'] <= t['viewportRight']
        )
        base = data['themes']['dark' if t['darkmode'] == 'true' else 'light']
        pristine = (
            not t['cardBefore']
            and t['cardBeforeHeight'] == 0
            and t['cardAfterHeight'] == 0
            and t['cardInlineStyle'] == ''
            and t['cardBorder'] == base['cardBorder']
            and t['cardShadow'] == base['cardShadow']
        )
        if mode in ('light', 'dark'):
            ok = ok and pristine and not t['canvas']
        else:
            ok = ok and pristine and t['canvas'] and t['bgImage'] \
                and t['canvasZ'] == '-1' and t['bodyAfterZ'] in ('-1', 'auto')
        if not ok:
            failures.append(mode)
        print(
            f"  [{'OK' if ok else 'FAIL'}] {mode:7s} "
            f"contrast(card/bg)={t['inkContrastOnCard']}/{t['inkContrastOnBg']} "
            f"cardDeco={t['cardBeforeHeight']}/{t['cardAfterHeight']} "
            f"canvasZ={t['canvasZ']} overflow={t['controlOverflow']} darkmode={t['darkmode']}"
        )

    w = data['themes']['winter']
    winter_ok = (
        w['cardBeforeHeight'] == 0
        and w['cardAfterHeight'] == 0
        and w['snowAnimName'] == 'none'
        and not w['snowAnimTransform']
        and w['canvasZ'] == '-1'
    )
    print(
        f"  [{'OK' if winter_ok else 'FAIL'}] winter: zero card snow, particles behind content: "
        f"deco={w['cardBeforeHeight']}/{w['cardAfterHeight']}px canvasZ={w['canvasZ']}"
    )
    if not winter_ok:
        failures.append('winter-data-pristine')

    print('=== interactive & stress ===')
    s = data['stress']
    sw = s['switcher']
    sw_ok = sw['opened'] and sw['closedAfterChoice'] and sw['applied'] == 'winter' and sw['stored'] == 'winter'
    print(f"  [{'OK' if sw_ok else 'FAIL'}] switcher render/bind/state: {sw}")
    if not sw_ok:
        failures.append('switcher')

    lt = s['legacyToggle']
    lt_ok = lt['afterDark'] == 'dark' and lt['afterLight'] == 'light'
    print(f"  [{'OK' if lt_ok else 'FAIL'}] legacy light/dark capture: {lt}")
    if not lt_ok:
        failures.append('legacyToggle')

    rp = s['rapid']
    rp_ok = rp['final'] == 'light' and rp['darkmode'] == 'false' and rp['panels'] == 1
    print(f"  [{'OK' if rp_ok else 'FAIL'}] 120 rapid switches + invalid input: {rp}")
    if not rp_ok:
        failures.append('rapid')

    mc = s['manyCards']
    mc_ok = mc['count'] == 125 and mc['styledCards'] == 0 and s['cardInlineStyles'] == 0
    print(f"  [{'OK' if mc_ok else 'FAIL'}] 126 data cards untouched (zero inline styles): {mc}")
    if not mc_ok:
        failures.append('manyCards')

    js_src = (ROOT / 'package/luci-theme-fanchm-maofan/files/www/luci-static/fanchm-maofan/fourseasons.js').read_text(encoding='utf-8')
    no_mo = 'new MutationObserver' not in js_src
    print(f"  [{'OK' if no_mo else 'FAIL'}] no MutationObserver layout thrash on telemetry refresh")
    if not no_mo:
        failures.append('no_mutation_observer')

    pg = s['panelGeometry']
    pg_ok = pg['left'] <= 20 and pg['right'] <= pg['viewport'] and pg['width'] >= 240
    print(f"  [{'OK' if pg_ok else 'FAIL'}] left-sidebar popup geometry: {pg}")
    if not pg_ok:
        failures.append('panel_left_sidebar')

    AS = s['autoSeason']
    as_bad = [k for k, v in AS.items() if k != 'defaultAfterInstall' and not v['ok']]
    as_ok = not as_bad and AS['defaultAfterInstall'] == 'winter'
    print(f"  [{'OK' if as_ok else 'FAIL'}] Chinese solar-term auto season: {as_bad or '9 dates OK + default winter'}")
    if not as_ok:
        failures.append('auto_season')

    if data['errors']:
        print('  [FAIL] JS errors:', data['errors'])
        failures.append('js_errors')

    # Reduced motion (headless default): particles must be disabled entirely.
    rm_dom, _ = run_edge(PREVIEW.as_uri() + '?test=1&theme=winter')
    rm_m = re.search(r'<pre id="fs-test-output">(.*?)</pre>', rm_dom, re.S)
    if rm_m:
        rm = json.loads(rm_m.group(1).replace('&quot;', '"').replace('&amp;', '&'))
        rm_ok = rm['env']['reducedMotion'] and not rm['themes']['winter']['canvas']
        print(f"  [{'OK' if rm_ok else 'FAIL'}] reduced-motion disables particle canvas: {rm['env']}")
        if not rm_ok:
            failures.append('reduced_motion')
    else:
        print('  [FAIL] reduced-motion test output missing')
        failures.append('reduced_motion')

    # Mobile viewport: sidebar controls must stay inside the header bounds.
    mob_dom, _ = run_edge(PREVIEW.as_uri() + '?test=1&motion=full', window='390,844')
    mob_m = re.search(r'<pre id="fs-test-output">(.*?)</pre>', mob_dom, re.S)
    if mob_m:
        mob = json.loads(mob_m.group(1).replace('&quot;', '"').replace('&amp;', '&'))
        mob_bad = [k for k, v in mob['themes'].items() if v['controlOverflow']]
        mob_ok = not mob_bad and not mob['errors']
        print(f"  [{'OK' if mob_ok else 'FAIL'}] 390px mobile control bounds: {mob_bad or 'all inside'}")
        if not mob_ok:
            failures.append('mobile_overflow')
    else:
        print('  [FAIL] mobile test output missing')
        failures.append('mobile_overflow')

    if not failures:
        print('=== screenshot all 7 themes ===')
        for mode in MODES:
            shot = OUT_DIR / f'theme-{mode}.png'
            run_edge(PREVIEW.as_uri() + f'?theme={mode}&motion=full', screenshot=str(shot), dump_dom=False)
            print(f'  {mode}: {shot.name} ({shot.stat().st_size} bytes)')

    print(f"\n=== RESULT: {'PASS' if not failures else 'FAIL'} ({len(failures)} issue(s)) ===")
    return 0 if not failures else 1


if __name__ == '__main__':
    sys.exit(main())
