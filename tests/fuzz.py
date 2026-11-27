"""UI fuzz test: plays random taps, drags, draws, undos and reloads through real mouse events, and after every
action checks the game against an independent rules model.

usage: python tests/fuzz.py [actions=400] [seed=1] [portrait|landscape] [draw=1|3] [lefty=0|1]
"""
import asyncio, json, random, sys, pathlib
from playwright.async_api import async_playwright

N = int(sys.argv[1]) if len(sys.argv) > 1 else 400
SEED = int(sys.argv[2]) if len(sys.argv) > 2 else 1
ORIENT = sys.argv[3] if len(sys.argv) > 3 else 'portrait'
MODE = int(sys.argv[4]) if len(sys.argv) > 4 else 1
LEFTY = (sys.argv[5] == '1') if len(sys.argv) > 5 else False
URL = 'file://' + str(pathlib.Path(__file__).resolve().parent.parent / 'www' / 'index.html') + '#test'
VIEW = {'width': 412, 'height': 915} if ORIENT == 'portrait' else {'width': 915, 'height': 412}

# independent rules model + checks, installed in the page
JS = r"""
window.__M = (() => {
  const suit = c => (c / 13) | 0, rank = c => c % 13 + 1, red = c => suit(c) < 2;
  const RANKS = ['a','2','3','4','5','6','7','8','9','10','j','q','k'], SUITS = ['d','h','s','c'];
  const name = c => RANKS[c % 13] + SUITS[suit(c)];
  const clone = S => ({ stock: S.stock.slice(), waste: S.waste.slice(), found: S.found.map(f => f.slice()), tab: S.tab.map(t => t.slice()), up: S.up.slice() });
  const top = a => a[a.length - 1];
  function invariants(S) {
    const errs = [], seen = new Array(52).fill(0);
    [...S.stock, ...S.waste, ...S.found.flat(), ...S.tab.flat()].forEach(c => seen[c]++);
    seen.forEach((n, c) => { if (n !== 1) errs.push(`card ${name(c)} appears ${n}x`); });
    S.found.forEach((f, i) => f.forEach((c, k) => { if (suit(c) !== i || rank(c) !== k + 1) errs.push(`foundation ${i} has ${name(c)} at ${k}`); }));
    S.tab.forEach((t, i) => {
      if (t.length && !S.up[top(t)]) errs.push(`column ${i} top card face-down`);
      let seenUp = false;
      t.forEach((c, k) => {
        if (S.up[c]) { if (seenUp) { const p = t[k - 1]; if (!(red(p) !== red(c) && rank(p) === rank(c) + 1)) errs.push(`column ${i}: ${name(c)} on ${name(p)}`); } seenUp = true; }
        else if (seenUp) errs.push(`column ${i}: face-down ${name(c)} above face-up`);
      });
    });
    S.stock.forEach(c => { if (S.up[c]) errs.push(`stock card ${name(c)} face-up`); });
    S.waste.forEach(c => { if (!S.up[c]) errs.push(`waste card ${name(c)} face-down`); });
    if (S.score < 0 || !Number.isFinite(S.score)) errs.push('bad score ' + S.score);
    return errs;
  }
  function legal(S, src, dst) {
    const cards = src.pile === 'tab' ? S.tab[src.i].slice(src.j) : src.pile === 'waste' ? [top(S.waste)] : [top(S.found[src.i])];
    if (!cards.length || cards[0] == null) return false;
    if (src.pile === 'tab' && !S.up[cards[0]]) return false;
    const c = cards[0];
    if (dst.pile === 'found') return cards.length === 1 && suit(c) === dst.i && rank(c) === S.found[dst.i].length + 1 && !(src.pile === 'found');
    if (dst.pile === 'tab') {
      if (src.pile === 'tab' && src.i === dst.i) return false;
      const t = S.tab[dst.i]; if (!t.length) return rank(c) === 13;
      const u = top(t); return S.up[u] && red(u) !== red(c) && rank(u) === rank(c) + 1;
    }
    return false;
  }
  function apply(S0, src, dst, mode) {
    const S = clone(S0);
    if (src === 'stock') {
      if (S.stock.length) { const n = Math.min(mode, S.stock.length); for (let k = 0; k < n; k++) { const c = S.stock.pop(); S.up[c] = true; S.waste.push(c); } }
      else { while (S.waste.length) { const c = S.waste.pop(); S.up[c] = false; S.stock.push(c); } }
      return S;
    }
    let cards = src.pile === 'tab' ? S.tab[src.i].splice(src.j) : src.pile === 'waste' ? [S.waste.pop()] : [S.found[src.i].pop()];
    (dst.pile === 'found' ? S.found[dst.i] : S.tab[dst.i]).push(...cards);
    S.tab.forEach(t => { if (t.length && !S.up[top(t)]) S.up[top(t)] = true; });
    return S;
  }
  const key = S => JSON.stringify([S.stock, S.waste, S.found, S.tab, S.up]);
  // where to touch a card so the touch lands on it (its uncovered top strip)
  function touchPoint(c) {
    const p = __T.positions[c]; if (!p) return null;
    const r = document.querySelector('#board').getBoundingClientRect(), U = __T.U;
    const x = r.left + (p.x + 22) * U, y = r.top + (p.y + 4) * U;
    const el = document.elementFromPoint(x, y); const hit = el && el.closest('.card');
    return hit && +hit.dataset.c === c ? [x, y] : null;
  }
  function pileTarget(dst) {
    const S = __T.S, g = __T.layoutGeo(), r = document.querySelector('#board').getBoundingClientRect(), U = __T.U;
    let x, y;
    if (dst.pile === 'found') { x = g.foundP[dst.i].x; y = g.foundP[dst.i].y; }
    else { const t = S.tab[dst.i]; x = g.tabX(dst.i); y = t.length ? __T.positions[top(t)].y : g.tabY; }
    return [r.left + (x + 22) * U, r.top + (y + 32) * U];
  }
  // DOM matches state: every card where render put it and showing the right face
  function domCheck() {
    const S = __T.S, errs = [], U = __T.U;
    document.querySelectorAll('.card').forEach(el => {
      const c = +el.dataset.c, p = __T.positions[c];
      if (!p) { errs.push('no position for ' + name(c)); return; }
      const m = el.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
      if (!m || Math.abs(+m[1] - p.x * U) > 1 || Math.abs(+m[2] - p.y * U) > 1) errs.push(`${name(c)} drawn at ${m && m.slice(1, 3)} not ${p.x * U},${p.y * U}`);
      const want = S.up[c] ? name(c) : 'back';
      if (el.dataset.face !== want) errs.push(`${name(c)} shows ${el.dataset.face} want ${want}`);
      if (el.style.visibility === 'hidden') errs.push(name(c) + ' hidden');
      if (el.classList.contains('drag')) errs.push(name(c) + ' stuck in drag state');
    });
    return errs;
  }
  return { invariants, legal, apply, key, touchPoint, pileTarget, domCheck, name, clone };
})();
"""


async def main():
    rnd = random.Random(SEED)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        ctx = await b.new_context(viewport=VIEW, device_scale_factor=2, is_mobile=True, has_touch=True)
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append('PAGE ERROR: ' + str(e)))
        CFG = json.dumps({'flavor': 'awesome', 'mode': MODE, 'lefty': LEFTY, 'hires': False, 'sound': False, 'haptics': False})
        await pg.add_init_script(JS)

        booted = [False]
        async def boot():
            if booted[0]:
                await pg.reload()
            else:
                await pg.goto(URL)    # one-time setup: clean storage with this run's settings, then start fresh
                await pg.evaluate(f"localStorage.clear(); localStorage.setItem('aws.settings', {json.dumps(CFG)})")
                await pg.reload(); booted[0] = True
            await pg.wait_for_timeout(2200)
            await pg.click('#mi-play'); await pg.wait_for_timeout(700)
            await wait_idle()

        async def wait_idle():
            for _ in range(80):
                busy = await pg.evaluate("__T.dealing() || __T.finishing || __T.turning")
                if not busy: return
                await pg.wait_for_timeout(100)

        S = lambda: pg.evaluate("JSON.parse(JSON.stringify(__T.S))")
        await boot()
        if (await S())['mode'] != MODE:   # first deal may predate the settings; deal again
            await pg.evaluate("__T.newGame('new')"); await pg.wait_for_timeout(300); await wait_idle()
        history = []         # model snapshots for undo checking
        stats = {'tap': 0, 'tap-move': 0, 'stock': 0, 'drag-ok': 0, 'drag-bad': 0, 'undo': 0, 'reload': 0, 'dom': 0, 'won': 0, 'autofinish': 0, 'newgame': 0}

        def fail(msg):
            errors.append(msg)

        for step in range(N):
            st = await S()
            if st['won']:
                stats['won'] += 1
                await pg.evaluate("document.querySelector('#fx').click()"); await pg.wait_for_timeout(300)
                if await pg.is_visible('#dialog'): await pg.click('#dlg-btns button >> nth=1')
                await pg.evaluate("__T.newGame('new')"); await pg.wait_for_timeout(300); await wait_idle(); history.clear(); stats['newgame'] += 1
                continue
            if await pg.is_visible('#btn-autofinish') and rnd.random() < .5:
                await pg.click('#btn-autofinish'); stats['autofinish'] += 1
                for _ in range(100):
                    await pg.wait_for_timeout(100)
                    if not await pg.evaluate("__T.finishing"): break
                st2 = await S()
                errs = await pg.evaluate("__M.invariants(__T.S)")
                if errs: fail(f'step {step} after auto-finish: {errs[:3]}')
                if not st2['won']: fail(f'step {step}: auto-finish did not win')
                continue

            r = rnd.random()
            before = st
            if r < .22:      # tap a random touchable card
                cands = [c for t in st['tab'] for c in t if st['up'][c]] + st['waste'][-1:] + [f[-1] for f in st['found'] if f]
                rnd.shuffle(cands); pt = None
                for c in cands[:6]:
                    pt = await pg.evaluate(f"__M.touchPoint({c})")
                    if pt: break
                if not pt: continue
                src = await pg.evaluate(f"(()=>{{const c={c},S=__T.S;for(let i=0;i<7;i++){{const j=S.tab[i].indexOf(c);if(j>=0)return{{pile:'tab',i,j}}}}if(S.waste.length&&S.waste[S.waste.length-1]===c)return{{pile:'waste',i:0}};for(let f=0;f<4;f++)if(S.found[f].length&&S.found[f][S.found[f].length-1]===c)return{{pile:'found',i:f}};return null}})()")
                tgt = await pg.evaluate(f"__T.autoTarget({json.dumps(src)})")
                await pg.mouse.click(*pt); stats['tap'] += 1
                after = await S()
                if tgt:
                    if not await pg.evaluate(f"__M.legal({json.dumps(before)}, {json.dumps(src)}, {json.dumps(tgt)})"): fail(f'step {step}: tap chose illegal move {src}->{tgt}')
                    want = await pg.evaluate(f"__M.key(__M.apply({json.dumps(before)}, {json.dumps(src)}, {json.dumps(tgt)}, {MODE}))")
                    got = await pg.evaluate(f"__M.key({json.dumps(after)})")
                    if want != got: fail(f'step {step}: tap {src}->{tgt} produced the wrong state')
                    if after['moves'] != before['moves'] + 1: fail(f'step {step}: moves {before["moves"]}->{after["moves"]}')
                    history.append(before); stats['tap-move'] += 1
                elif await pg.evaluate(f"__M.key({json.dumps(after)})") != await pg.evaluate(f"__M.key({json.dumps(before)})"):
                    fail(f'step {step}: tap with no target changed the state')
            elif r < .38:     # tap the deck
                if not st['stock'] and not st['waste']: continue
                g = await pg.evaluate("(()=>{const g=__T.layoutGeo(),r=document.querySelector('#board').getBoundingClientRect(),U=__T.U;return [r.left+(g.stockP.x+22)*U, r.top+(g.stockP.y+32)*U]})()")
                await pg.mouse.click(*g); stats['stock'] += 1
                after = await S()
                want = await pg.evaluate(f"__M.key(__M.apply({json.dumps(before)}, 'stock', null, {MODE}))")
                if want != await pg.evaluate(f"__M.key({json.dumps(after)})"): fail(f'step {step}: deck tap produced the wrong state')
                history.append(before)
            elif r < .86:     # drag a face-up run / waste / foundation card to a random pile
                srcs = []
                for i, t in enumerate(st['tab']):
                    for j, c in enumerate(t):
                        if st['up'][c]: srcs.append(({'pile': 'tab', 'i': i, 'j': j}, c))
                if st['waste']: srcs.append(({'pile': 'waste', 'i': 0}, st['waste'][-1]))
                for f in range(4):
                    if st['found'][f]: srcs.append(({'pile': 'found', 'i': f}, st['found'][f][-1]))
                dsts = [{'pile': 'tab', 'i': i} for i in range(7)] + [{'pile': 'found', 'i': f} for f in range(4)]
                # all legal (source, destination) pairs per the independent model; mostly play one of those
                pairs = await pg.evaluate(f"(()=>{{const S={json.dumps(st)},out=[];for(const [src,c] of {json.dumps(srcs)})for(const d of {json.dumps(dsts)})if(__M.legal(S,src,d))out.push([src,c,d]);return out}})()")
                # skip pointless king shuffles between empty columns so games make progress
                pairs = [q for q in pairs if not (q[0]['pile'] == 'tab' and q[0]['j'] == 0 and q[2]['pile'] == 'tab')] or pairs
                if pairs and rnd.random() < .8: src, c, dst = rnd.choice(pairs)
                else: (src, c), dst = rnd.choice(srcs), rnd.choice(dsts)
                pt = await pg.evaluate(f"__M.touchPoint({c})")
                if not pt: continue
                ok = await pg.evaluate(f"__M.legal({json.dumps(st)}, {json.dumps(src)}, {json.dumps(dst)})")
                tp = await pg.evaluate(f"__M.pileTarget({json.dumps(dst)})")
                await pg.mouse.move(*pt); await pg.mouse.down()
                for k in range(1, 9):
                    await pg.mouse.move(pt[0] + (tp[0] - pt[0]) * k / 8, pt[1] + (tp[1] - pt[1]) * k / 8)
                await pg.mouse.up()
                after = await S()
                if ok:
                    want = await pg.evaluate(f"__M.key(__M.apply({json.dumps(before)}, {json.dumps(src)}, {json.dumps(dst)}, {MODE}))")
                    if want != await pg.evaluate(f"__M.key({json.dumps(after)})"): fail(f'step {step}: legal drag {src}->{dst} not applied correctly')
                    history.append(before); stats['drag-ok'] += 1
                else:
                    if await pg.evaluate(f"__M.key({json.dumps(after)})") != await pg.evaluate(f"__M.key({json.dumps(before)})"):
                        fail(f'step {step}: illegal drag {src}->{dst} changed the state')
                    stats['drag-bad'] += 1
            elif r < .95:    # undo
                await pg.click('#btn-undo'); stats['undo'] += 1
                after = await S()
                if history:
                    prev = history.pop()
                    if await pg.evaluate(f"__M.key({json.dumps(prev)})") != await pg.evaluate(f"__M.key({json.dumps(after)})") or prev['score'] != after['score'] or prev['moves'] != after['moves']:
                        fail(f'step {step}: undo did not restore the previous state exactly')
                elif await pg.evaluate(f"__M.key({json.dumps(after)})") != await pg.evaluate(f"__M.key({json.dumps(before)})"):
                    fail(f'step {step}: undo with nothing to undo changed the state')
            else:            # reload the app: the saved game must come back exactly
                saved = await pg.evaluate("localStorage.getItem('aws.game')")
                cur = await pg.evaluate("JSON.stringify(__T.S)")
                sv, cu = json.loads(saved), json.loads(cur)
                diff = [k for k in set(sv) | set(cu) if sv.get(k) != cu.get(k) and k != 'time']   # time is saved every 5s
                if diff: fail(f'step {step}: saved game differs from the live game in {diff}' + (f' (time {sv.get("time")} vs {cu.get("time")})' if 'time' in diff else ''))
                await boot(); stats['reload'] += 1
                after = await S()
                diff = [k for k in set(after) | set(before) if after.get(k) != before.get(k)]
                if await pg.evaluate(f"__M.key({json.dumps(after)})") != await pg.evaluate(f"__M.key({json.dumps(before)})") or after['score'] != before['score']:
                    fail(f'step {step}: game changed across reload: {diff} moves {before["moves"]}->{after["moves"]} started {before["started"]}->{after["started"]}')
                history.clear()
            errs = await pg.evaluate("__M.invariants(__T.S)")
            if errs: fail(f'step {step}: invariants: {errs[:4]}')
            if step % 15 == 0:
                await pg.wait_for_timeout(450); await wait_idle()
                derrs = await pg.evaluate("__M.domCheck()")
                stats['dom'] += 1
                if derrs: fail(f'step {step}: display: {derrs[:3]}')
            await pg.wait_for_timeout(rnd.choice([0, 0, 30, 120, 260]))
        print(f'{ORIENT} draw{MODE} lefty={int(LEFTY)} seed={SEED}:', stats)
        print('ERRORS' if errors else 'no errors', *errors[:25], sep='\n  ')
        await b.close()

asyncio.run(main())
