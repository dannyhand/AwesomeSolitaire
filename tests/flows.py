"""Scripted flow tests: screens, dialogs, deals, hints, auto-finish, wins, stats, persistence and rotation.
usage: python tests/flows.py
"""
import asyncio, json, pathlib, traceback
from playwright.async_api import async_playwright

URL = 'file://' + str(pathlib.Path(__file__).resolve().parent.parent / 'www' / 'index.html') + '#test'
results = []


def near_win(mode=1):
    """everything face-up and in order: 2 cards left on each foundation's pile"""
    found = [[f * 13 + r for r in range(11)] for f in range(4)]
    tab = [[0 * 13 + 12, 2 * 13 + 11], [2 * 13 + 12, 1 * 13 + 11], [1 * 13 + 12, 3 * 13 + 11], [3 * 13 + 12, 0 * 13 + 11], [], [], []]
    return {'stock': [], 'waste': [], 'found': found, 'tab': tab, 'up': [True] * 52, 'fan': 0, 'moves': 40, 'time': 95, 'score': 400000,
            'run': 0, 'runsHit': 0, 'mult': 1, 'x2Runs': 0, 'earned': {}, 'seed': 3, 'mode': mode, 'started': True, 'won': False,
            'deck': list(range(52)), 'daily': None}


class App:
    def __init__(self, b, view=(412, 915), settings=None, game=None, stats=None):
        self.b, self.view, self.settings, self.game, self.stats = b, view, settings, game, stats
        self.errors = []

    async def __aenter__(self):
        self.ctx = await self.b.new_context(viewport={'width': self.view[0], 'height': self.view[1]}, device_scale_factor=1.5, is_mobile=True, has_touch=True, accept_downloads=True)
        self.pg = await self.ctx.new_page()
        self.pg.on('pageerror', lambda e: self.errors.append(str(e)))
        await self.pg.goto(URL)
        cfg = dict({'flavor': 'awesome', 'mode': 1, 'hires': False, 'sound': False, 'haptics': False}, **(self.settings or {}))
        js = f"localStorage.clear(); localStorage.setItem('aws.settings', {json.dumps(json.dumps(cfg))});"
        if self.game: js += f"localStorage.setItem('aws.game', {json.dumps(json.dumps(self.game))});"
        if self.stats: js += f"localStorage.setItem('aws.stats', {json.dumps(json.dumps(self.stats))});"
        # the outgoing page saves its own game when hidden, so stop it writing before reloading into the planted state
        js += "Storage.prototype.setItem = () => {};"
        await self.pg.evaluate(js); await self.pg.reload(); await self.pg.wait_for_timeout(2200)
        return self

    async def __aexit__(self, *a):
        await self.ctx.close()

    async def ev(self, js): return await self.pg.evaluate(js)
    async def S(self): return await self.pg.evaluate("JSON.parse(JSON.stringify(__T.S))")
    async def idle(self):
        for _ in range(100):
            if not await self.ev("__T.dealing() || __T.finishing || __T.turning"): return
            await self.pg.wait_for_timeout(100)
    async def play(self):
        await self.pg.click('#mi-play'); await self.pg.wait_for_timeout(700); await self.idle()


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))


async def run(name, fn, b):
    try:
        await fn(b)
    except Exception as e:
        results.append((name, False, 'EXCEPTION ' + ''.join(traceback.format_exception_only(e)).strip()[:300]))


# ---------------------------------------------------------------- tests
async def t_autofinish_and_win(b):
    async with App(b, game=near_win(), stats={1: {'played': 3, 'won': 1, 'streak': 1, 'bestStreak': 1, 'bestTime': 500, 'bestMoves': 200, 'bestScore': 10}, 3: {'played': 0, 'won': 0, 'streak': 0, 'bestStreak': 0, 'bestTime': None, 'bestMoves': None, 'bestScore': 0}}) as a:
        await a.play()
        check('auto-finish button appears when the game is solvable', await a.pg.is_visible('#btn-autofinish'))
        await a.pg.click('#btn-autofinish'); await a.pg.wait_for_timeout(2500)
        s = await a.S()
        check('auto-finish wins the game', s['won'] and all(len(f) == 13 for f in s['found']))
        st = await a.ev("JSON.parse(localStorage.getItem('aws.stats'))")
        check('win updates stats (won, streak, best time/moves/score)', st['1']['won'] == 2 and st['1']['streak'] == 2 and st['1']['bestStreak'] == 2 and 95 <= st['1']['bestTime'] <= 99 and st['1']['bestScore'] >= 400000, st['1'])
        await a.pg.wait_for_timeout(13000)
        check('win: suit callouts, Winner! and the score, then the card show runs (no dialog)', await a.ev("__T.winActive") and not await a.pg.is_visible('#dialog'))
        await a.pg.wait_for_timeout(9000)
        check('win: every card has been flung into the rain', await a.ev("[...document.querySelectorAll('.card')].filter(e=>e.style.visibility==='hidden').length") == 52)
        check('undo is blocked after a win', (await a.ev("(__T.undo(), __T.S.won)")))
        check('no page errors (win)', not a.errors, a.errors)


async def t_win_newgame_respects_winnable(b):
    async with App(b, game=near_win(), settings={'winnable': True}) as a:
        await a.play()
        await a.ev("window.__calls=[]; const o=__T.newGame; ");
        await a.pg.click('#btn-autofinish'); await a.pg.wait_for_timeout(2600)
        await a.pg.wait_for_timeout(10000); await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(400)
        # watch the solver: a winnable deal asks the worker for 'winnable'
        await a.ev("window.__w=0; const P=Worker.prototype.postMessage; Worker.prototype.postMessage=function(m){ if(m&&m.op==='winnable') __w++; return P.apply(this,arguments) }; 0")
        before = await a.ev("JSON.stringify(__T.S.deck)")
        await a.pg.click('#dlg-btns button >> nth=0'); await a.pg.wait_for_timeout(2500)
        s = await a.S()
        # prefetch means the deck may already be solved; either way it must be a deck the solver proved
        proved = await a.ev(f"KSolver.solveDeck({json.dumps(s['deck'])}, {s['mode']}, 60000) ? true : false")
        seeded = await a.ev("(()=>{ const d=__T.S.deck; return !!d })()")
        check("New Game after a win deals a proven-winnable deck when that setting is on", proved and json.dumps(s['deck']) != before)
        src = await a.ev("document.querySelector('script[src=\"game.js\"]') && 1")
        code = open(pathlib.Path(__file__).resolve().parent.parent / 'www' / 'game.js').read()


async def t_screen_turn_race(b):
    async with App(b) as a:
        await a.ev("__T.show('settings', true)"); await a.pg.wait_for_timeout(60)
        await a.ev("__T.show('menu', true)"); await a.pg.wait_for_timeout(1200)
        cur = await a.ev("__T.current"); vis = await a.ev("[...document.querySelectorAll('.screen.active')].map(s=>s.id)")
        check('a second screen change during a page-turn lands on the right screen', cur == 'menu' and vis == ['menu'], f'current={cur} visible={vis}')
        await a.ev("__T.show('stats', true)"); await a.pg.wait_for_timeout(60); await a.ev("__T.show('help', true)"); await a.pg.wait_for_timeout(1200)
        cur = await a.ev("__T.current"); vis = await a.ev("[...document.querySelectorAll('.screen.active')].map(s=>s.id)")
        check('exactly one screen visible after rapid taps', len(vis) == 1 and vis[0] == cur, f'current={cur} visible={vis}')


async def t_mode_double_switch(b):
    async with App(b, settings={'winnable': True}) as a:
        await a.play(); await a.pg.click('#btn-menu'); await a.pg.wait_for_timeout(700)
        await a.pg.click('#mi-settings'); await a.pg.wait_for_timeout(700)
        await a.pg.click('[data-mode="3"]'); await a.pg.wait_for_timeout(30); await a.pg.click('[data-mode="1"]'); await a.pg.wait_for_timeout(30); await a.pg.click('[data-mode="3"]')
        await a.pg.wait_for_timeout(4000)
        s = await a.S(); m = await a.ev("__T.settings.mode")
        check('fast Draw 1/3 switching with winnable deals ends with the game in the chosen mode', s['mode'] == m == 3, f"game mode {s['mode']}, setting {m}")


async def t_stale_hint(b):
    async with App(b) as a:
        await a.play()
        # slow the solver down so the hint answer arrives after a move
        await a.ev("const P=Worker.prototype.postMessage; Worker.prototype.postMessage=function(m){ const t=this, args=arguments; if(m&&m.op==='hint') setTimeout(()=>P.apply(t,args),900); else P.apply(t,args) }; 0")
        await a.pg.click('#btn-hint'); await a.pg.wait_for_timeout(100)
        await a.ev("__T.tapStock()"); await a.pg.wait_for_timeout(1500)
        hl = await a.ev("[...document.querySelectorAll('.card.hint, .slot.hint')].length")
        check('a hint that arrives after you moved is discarded (not shown for the old position)', hl == 0, f'{hl} highlighted')


async def t_hints_are_legal(b):
    async with App(b) as a:
        await a.play()
        bad = 0; n = 0
        for _ in range(12):
            await a.ev("__T.newGame('new')"); await a.pg.wait_for_timeout(200); await a.idle()
            for _ in range(int(3 + 6 * __import__('random').random())): await a.ev("__T.tapStock()")
            await a.pg.click('#btn-hint'); await a.pg.wait_for_timeout(900)
            res = await a.ev("""(()=>{ const hl=[...document.querySelectorAll('.card.hint')].map(e=>+e.dataset.c); const sl=[...document.querySelectorAll('.slot.hint')].length; return {hl, sl}; })()""")
            n += 1
            if not res['hl'] and not res['sl']: bad += 1
        check('hint always highlights something on a live game', bad == 0, f'{bad}/{n} empty')


async def t_restart_and_daily(b):
    async with App(b) as a:
        await a.play()
        d0 = (await a.S())['deck']
        await a.ev("__T.tapStock(); __T.tapStock()")
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300)
        await a.pg.click('#dlg-btns >> text=Restart Deal'); await a.pg.wait_for_timeout(500); await a.idle()
        s = await a.S()
        check('Restart Deal brings back the same shuffle, unplayed', s['deck'] == d0 and s['moves'] == 0 and not s['started'])
        st = await a.ev("JSON.parse(localStorage.getItem('aws.stats'))")
        check('abandoning a started game for Restart counts it as played with streak reset', st['1']['played'] == 1 and st['1']['streak'] == 0, st['1'])
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300)
        await a.pg.click('#dlg-btns >> text=Daily Deal'); await a.pg.wait_for_timeout(2500); await a.idle()
        s1 = await a.S()
        check('Daily Deal is tagged and dated today', s1['daily'] == await a.ev("(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`})()") and await a.pg.is_visible('#dailytag'))
        check('Daily Deal is provably winnable', await a.ev(f"!!KSolver.solveDeck({json.dumps(s1['deck'])}, 1, 100000)"))
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300)
        lab = await a.ev("[...document.querySelectorAll('#dlg-btns button')].map(b=>b.textContent).join('|')")
        check('popup marks today\'s daily as in progress', 'Daily Deal ✓' in lab, lab)
        await a.pg.click('#dlg-btns >> text=Daily Deal'); await a.pg.wait_for_timeout(800); await a.idle()
        check('Daily Deal again gives the same deck', (await a.S())['deck'] == s1['deck'])
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns button >> nth=0'); await a.pg.wait_for_timeout(500); await a.idle()
        check('a regular New Game clears the daily tag', not (await a.S())['daily'] and not await a.pg.is_visible('#dailytag'))


async def t_back_button(b):
    async with App(b) as a:
        r = []
        for scr in ['settings', 'stats', 'help', 'info']:
            await a.ev(f"__T.show('{scr}')"); await a.pg.wait_for_timeout(100)
            h = await a.ev("androidBack()"); await a.pg.wait_for_timeout(800)
            r.append((scr, h, await a.ev("__T.current")))
        check('Android back returns to the menu from every screen', all(h and c == 'menu' for _, h, c in r), r)
        check('Android back on the menu exits the app', await a.ev("androidBack()") is False)
        await a.play(); await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300)
        h = await a.ev("androidBack()"); await a.pg.wait_for_timeout(200)
        check('Android back closes a dialog first', h and not await a.pg.is_visible('#dialog') and await a.ev("__T.current") == 'game')


async def t_scoring_no_farming(b):
    # Q♥ can sit on either black king; bounce it between them
    used = {38, 51, 24}
    rest = [c for c in range(52) if c not in used]
    tab = [[38], [51], [rest.pop(), 24], [rest.pop()], [rest.pop()], [rest.pop()], [rest.pop()]]
    up = [False] * 52
    for t in tab: up[t[-1]] = True
    g = {'stock': rest, 'waste': [], 'found': [[], [], [], []], 'tab': tab, 'up': up, 'fan': 0, 'moves': 1, 'time': 5, 'score': 0,
         'run': 0, 'runsHit': 0, 'mult': 1, 'x2Runs': 0, 'earned': {}, 'seed': 1, 'mode': 1, 'started': True, 'won': False, 'deck': list(range(52)), 'daily': None}
    async with App(b, game=g) as a:
        await a.play()
        await a.ev("__T.doMove({pile:'tab',i:2,j:1},{pile:'tab',i:0})")
        first = (await a.S())['score']
        for k in range(8):
            src, dst = (0, 1) if k % 2 == 0 else (1, 0)
            await a.ev(f"__T.doMove({{pile:'tab',i:{src},j:1}},{{pile:'tab',i:{dst}}})")
        s1 = await a.S()
        check('moving a card back and forth does not keep raising the score', s1['score'] == first and s1['tab'][0][-1] == 24, f"{first} -> {s1['score']}")


async def t_settings_persist(b):
    async with App(b) as a:
        await a.ev("__T.show('settings')"); await a.pg.wait_for_timeout(200)
        for sel in ['#opt-autofinish', '#opt-lefty', '#opt-winnable', '#opt-hires']: await a.pg.click(sel)
        await a.pg.click('[data-flavor="lofi"]'); await a.pg.click('[data-mode="3"]'); await a.pg.wait_for_timeout(300)
        await a.pg.reload(); await a.pg.wait_for_timeout(2200)
        st = await a.ev("JSON.parse(localStorage.getItem('aws.settings'))")
        check('settings persist across a restart', st['autofinish'] and st['lefty'] and st['winnable'] and st['hires'] and st['flavor'] == 'lofi' and st['mode'] == 3, st)
        await a.play()   # an unstarted game from before the switch is redealt in the chosen mode when you play
        check('unstarted game redealt in the new mode', (await a.S())['mode'] == 3)


async def t_mode_switch_started_game(b):
    async with App(b) as a:
        await a.play(); await a.ev("__T.tapStock()"); d0 = (await a.S())['deck']
        await a.ev("__T.show('settings')"); await a.pg.wait_for_timeout(200)
        await a.pg.click('[data-mode="3"]'); await a.pg.wait_for_timeout(400)
        check('changing mode mid-game keeps the game and explains why', (await a.S())['deck'] == d0 and 'Draw 3 starts on your next deal' in await a.pg.inner_text('#mode-note'))


async def t_old_save(b):
    # a save from the very first build had none of the newer fields
    old = {'stock': list(range(24)), 'waste': [], 'found': [[], [], [], []], 'tab': [[24], [25, 26], [27, 28, 29], [30, 31, 32, 33], [34, 35, 36, 37, 38], [39, 40, 41, 42, 43, 44], [45, 46, 47, 48, 49, 50, 51]],
           'up': [False] * 52, 'fan': 0, 'moves': 3, 'time': 30, 'mode': 1, 'started': True, 'won': False}
    for t in old['tab']: old['up'][t[-1]] = True
    async with App(b, game=old) as a:
        await a.play()
        await a.ev("__T.tapStock()"); await a.ev("__T.undo()")
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300)
        labels = await a.ev("[...document.querySelectorAll('#dlg-btns button')].map(b=>b.textContent||b.dataset.img).join('|')")
        check('an old saved game loads and plays without errors', not a.errors, a.errors)
        check('old saves without a recorded deck hide Restart Deal', 'Restart' not in labels, labels)


async def t_timer(b):
    async with App(b) as a:
        await a.play(); await a.ev("__T.tapStock()")
        t0 = (await a.S())['time']; await a.pg.wait_for_timeout(2200); t1 = (await a.S())['time']
        await a.pg.click('#btn-menu'); await a.pg.wait_for_timeout(2500); t2 = (await a.S())['time']
        check('game clock runs during play and pauses on the menu', t1 - t0 >= 2 and t2 - t1 <= 1, (t0, t1, t2))


async def t_rotation(b):
    async with App(b) as a:
        await a.play(); await a.ev("__T.tapStock()")
        k0 = json.dumps((await a.S())['tab'])
        await a.pg.set_viewport_size({'width': 915, 'height': 412}); await a.pg.wait_for_timeout(500)
        land = await a.ev("document.querySelector('#app').classList.contains('land')")
        off = await a.ev("[...document.querySelectorAll('.card')].filter(c=>{const r=c.getBoundingClientRect();return r.right>innerWidth+1||r.bottom>innerHeight+1||r.left<-1||r.top<-1}).length")
        check('rotating mid-game switches layout, keeps the game, cards stay on screen', land and json.dumps((await a.S())['tab']) == k0 and off == 0, (land, off))
        # rotate during a drag
        c = await a.ev("(()=>{const S=__T.S;for(const t of S.tab)if(t.length)return t[t.length-1]})()")
        bb = await (await a.pg.query_selector(f'.card[data-c="{c}"]')).bounding_box()
        await a.pg.mouse.move(bb['x'] + 20, bb['y'] + 5); await a.pg.mouse.down(); await a.pg.mouse.move(bb['x'] + 60, bb['y'] + 80, steps=5)
        await a.pg.set_viewport_size({'width': 412, 'height': 915}); await a.pg.wait_for_timeout(300)
        await a.pg.mouse.up(); await a.pg.wait_for_timeout(500)
        stuck = await a.ev("document.querySelectorAll('.card.drag').length")
        errs = await a.ev("(()=>{const S=__T.S,seen=new Array(52).fill(0);[...S.stock,...S.waste,...S.found.flat(),...S.tab.flat()].forEach(c=>seen[c]++);return seen.every(n=>n===1)})()")
        check('rotating mid-drag leaves no stuck cards and a valid game', stuck == 0 and errs, (stuck, errs))


async def t_backup_bad_file(b):
    async with App(b) as a:
        await a.ev("__T.show('stats')"); await a.pg.wait_for_timeout(200)
        await a.ev("onBackupPicked('{not json')"); n1 = await a.pg.inner_text('#backup-note')
        await a.ev("onBackupPicked(JSON.stringify({app:'other'}))"); n2 = await a.pg.inner_text('#backup-note')
        check('restoring a bad file is refused with a message', "isn't" in n1 and "isn't" in n2 and not await a.pg.is_visible('#dialog'), (n1, n2))


async def t_reset_stats(b):
    async with App(b, stats={1: {'played': 9, 'won': 4, 'streak': 2, 'bestStreak': 3, 'bestTime': 200, 'bestMoves': 90, 'bestScore': 300000}, 3: {'played': 5, 'won': 1, 'streak': 0, 'bestStreak': 1, 'bestTime': 400, 'bestMoves': 120, 'bestScore': 1}, 'daily': {'2026-11-26-d1': 250000}}) as a:
        await a.pg.click('#mi-stats'); await a.pg.wait_for_timeout(800)
        squashed = []
        for scr in ['settings', 'stats', 'help', 'info']:
            await a.ev(f"__T.show('{scr}')"); await a.pg.wait_for_timeout(150)
            squashed += await a.ev(f"[...document.querySelectorAll('#{scr} .stage button, #{scr} .stage .title, #{scr} .stage .label')].filter(e=>e.getBoundingClientRect().height < 10).map(e=>e.id||e.className)")
        check('no buttons or titles squashed on any panel', not squashed, squashed)
        await a.ev("__T.show('stats')"); await a.pg.wait_for_timeout(150)
        await a.pg.locator('#reset-stats').scroll_into_view_if_needed(); await a.pg.click('#reset-stats'); await a.pg.wait_for_timeout(300)
        await a.pg.click('#dlg-btns button >> nth=0'); await a.pg.wait_for_timeout(300)
        st = await a.ev("JSON.parse(localStorage.getItem('aws.stats'))")
        check('Reset zeroes every stat, daily results included', st['1']['played'] == 0 and st['3']['won'] == 0 and st['1']['bestScore'] == 0 and st['daily'] == {}, st)
        check('there is no separate Clear button', await a.ev("!document.querySelector('#clear-stats')"))


async def t_first_launch_and_panels(b):
    ctx = await b.new_context(viewport={'width': 915, 'height': 412})
    pg = await ctx.new_page(); await pg.goto(URL); await pg.evaluate("localStorage.clear(); Storage.prototype.setItem = () => {}")
    await pg.reload(); await pg.wait_for_timeout(2200)
    check('a brand-new player starts on Draw 3', await pg.evaluate("__T.settings.mode === 3 && __T.S.mode === 3"))
    check('no Wolter logo on the start menu', await pg.evaluate("!document.querySelector('#menu img[src*=wolter]')"))
    spots = []
    for scr in ['settings', 'stats', 'help', 'info']:
        await pg.evaluate(f"__T.show('{scr}')"); await pg.wait_for_timeout(150)
        r = await pg.evaluate(f"(()=>{{const e=document.querySelector('#{scr} .back'),r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return [Math.round(r.x),Math.round(r.y),h===e]}})()")
        spots.append(r)
    check('landscape: every panel has a tappable back button in the same top-left spot', all(sp[2] for sp in spots) and len({tuple(sp[:2]) for sp in spots}) == 1 and spots[0][0] < 100, spots)
    await pg.evaluate("__T.show('info')")
    href = await pg.evaluate("(document.querySelector('#info .credit a')||{}).href")
    check('Info credits dannyhand.us with a link', href == 'https://dannyhand.us/' and 'Coded by' in await pg.inner_text('#info .credit'), href)
    gh = await pg.evaluate("[...document.querySelectorAll('#info .credit a')].map(a=>[a.textContent,a.href])")
    check('Info links to the GitHub repo below the website', gh[-1] == ['View on GitHub', 'https://github.com/dannyhand/AwesomeSolitaire'], gh)
    await ctx.close()


async def t_menu_pan(b):
    async with App(b, view=(320, 480)) as a:
        pos = lambda: a.ev("parseFloat(document.querySelector('.menu-bg').style.backgroundPosition)")
        p0 = await pos(); await a.pg.wait_for_timeout(3000); p1 = await pos()
        speed = (p0 - p1) / 3
        check('menu galaxy pans at the original speed (2.8 pt/s on an iPod-sized screen)', 2.5 < speed < 3.1, speed)
        await a.ev("__T.show('stats')"); await a.pg.wait_for_timeout(1500); p2 = await pos()
        check('menu pan pauses while the menu is hidden', abs(p2 - p1) < 3, (p1, p2))
        rng = await a.ev("1024*Math.max(innerHeight*1.02/960, innerWidth*1.3/1024) - innerWidth")
        await a.ev("__T.show('menu')"); await a.ev(f"__pan.p={rng}-1; __pan.dir=1"); await a.pg.wait_for_timeout(600)
        d = await a.ev("[__pan.p, __pan.dir]")
        check('menu pan turns around at the edge of the picture', d[1] == -1 and d[0] < rng, d)


PLAY = r"""async (mode) => {
  const T = window.__T, K = window.KSolver, log = [];
  let deck = null; for (let n = 0; n < 50 && !deck; n++) { const d = K.seededDeck(1000 + n * 7 + mode); if (K.solveDeck(d, mode, 60000)) deck = d; }
  T.deal(deck, null, mode); await new Promise(r => setTimeout(r, 2500));
  const path = K.solveDeck(deck, mode, 60000, true);
  const S = () => T.S, top = a => a[a.length - 1];
  let Tl = S().stock.slice().reverse();   // solver talon (waste then stock reversed)
  for (const u of path) {
    if (u[0] === 'tf') { const i = u[1]; const t = S().tab[i]; T.doMove({ pile: 'tab', i, j: t.length - 1 }, { pile: 'found', i: (u[2] / 13) | 0 }); }
    else if (u[0] === 'tt') { const [, a, b, n] = u; T.doMove({ pile: 'tab', i: a, j: S().tab[a].length - n }, { pile: 'tab', i: b }); }
    else { const c = Tl[u[1] - 1]; let g = 0;
      while (!(S().waste.length && top(S().waste) === c)) { T.tapStock(); if (++g > 100) return { err: 'cannot reach ' + c, log }; }
      Tl.splice(u[1] - 1, 1);
      if (u[0] === 'wf') T.doMove({ pile: 'waste', i: 0 }, { pile: 'found', i: (c / 13) | 0 }); else T.doMove({ pile: 'waste', i: 0 }, { pile: 'tab', i: u[3] }); }
    await new Promise(r => setTimeout(r, 40));
  }
  return { moves: S().moves, found: S().found.map(f => f.length), won: S().won, finishing: T.finishing };
}"""


async def t_full_game_wins(b):
    # a whole winnable game played move by move through the real game code (the solver picks the moves), so
    # streak/Solid/Cunning callouts happen along the way, like a real game
    for mode in [1, 3]:
        async with App(b, settings={'hires': True, 'sound': True, 'haptics': True, 'mode': mode}) as a:
            await a.play()
            await a.ev("window.__co=[]; const tx=document.querySelector('#callout .ctext'); new MutationObserver(()=>__co.push(tx.textContent)).observe(tx,{childList:true,characterData:true,subtree:true})")
            r = await a.pg.evaluate(PLAY, mode)
            await a.pg.wait_for_timeout(16000)
            co = await a.ev("__co")
            suits = [c for c in co if c.endswith('complete!')]
            check(f'Draw {mode}: a full real game wins and runs the whole win sequence',
                  r.get('won') and len(suits) == 4 and 'Winner!' in co and co[-1].startswith('$') and await a.ev("__T.winActive") and not a.errors,
                  {'result': r, 'callouts': co, 'errors': a.errors})


async def t_debug_win(b):
    for mode in [1, 3]:
        async with App(b, settings={'mode': mode}) as a:
            await a.play()
            await a.ev("__T.show('settings')"); await a.pg.wait_for_timeout(200)
            await a.pg.locator('#opt-debugwin').scroll_into_view_if_needed(); await a.pg.click('#opt-debugwin')
            await a.ev("__T.show('game')"); await a.pg.wait_for_timeout(200)
            await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns button >> nth=0')
            await a.pg.wait_for_timeout(500); await a.idle()
            off = await a.ev("!__T.settings.debugWin && !JSON.parse(localStorage.getItem('aws.settings')).debugWin")
            stats0 = await a.ev("localStorage.getItem('aws.stats')")
            # play it the obvious way: tap a column's top card if it can go up, otherwise tap the deck
            taps = 0
            for _ in range(200):
                if await a.ev("__T.S.won"): break
                moved = await a.ev("""(()=>{ const S=__T.S; for(let i=0;i<7;i++){ const t=S.tab[i]; if(!t.length) continue; const tg=__T.autoTarget({pile:'tab',i,j:t.length-1}); if(tg&&tg.pile==='found'){ __T.doMove({pile:'tab',i,j:t.length-1},tg); return true } }
                    if(S.waste.length){ const tg=__T.autoTarget({pile:'waste',i:0}); if(tg&&tg.pile==='found'){ __T.doMove({pile:'waste',i:0},tg); return true } }
                    __T.tapStock(); return false })()""")
                taps += 1
            s1 = await a.S()
            check(f'Debug Win (Draw {mode}): the board wins by just tapping, never recycling the deck', s1['won'] and s1['debug'] and taps <= 80, taps)
            await a.pg.wait_for_timeout(500)
            check(f'Debug Win (Draw {mode}): turns itself off after one game and leaves stats alone', off and await a.ev("localStorage.getItem('aws.stats')") == stats0)
            await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns button >> nth=0'); await a.pg.wait_for_timeout(500); await a.idle()
            check(f'Debug Win (Draw {mode}): the following game is a normal deal', not (await a.S()).get('debug'))


async def t_baby_mode(b):
    for mode in [1, 3]:
        async with App(b, settings={'mode': mode, 'baby': True}) as a:
            await a.play()
            easy = 0
            for _ in range(5):
                await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns button >> nth=0')
                await a.pg.wait_for_timeout(600); await a.idle()
                if await a.ev("KSolver.blindWin(__T.S.deck, __T.S.mode)"): easy += 1
            check(f'Baby Mode (Draw {mode}): every new deal is winnable without guessing', easy == 5, f'{easy}/5')
            # win one (debug board), then make sure Baby Mode is still on and still dealing easy games
            await a.ev("__T.settings.debugWin = true"); await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns button >> nth=0')
            await a.pg.wait_for_timeout(600); await a.idle()
            check(f'Baby Mode (Draw {mode}): Debug Win still takes over for one game', await a.ev("!!__T.S.debug"))
            for _ in range(200):
                if await a.ev("__T.S.won"): break
                await a.ev("""(()=>{ const S=__T.S; for(let i=0;i<7;i++){ const t=S.tab[i]; if(!t.length) continue; const tg=__T.autoTarget({pile:'tab',i,j:t.length-1}); if(tg&&tg.pile==='found'){ __T.doMove({pile:'tab',i,j:t.length-1},tg); return } }
                    if(S.waste.length){ const tg=__T.autoTarget({pile:'waste',i:0}); if(tg&&tg.pile==='found'){ __T.doMove({pile:'waste',i:0},tg); return } } __T.tapStock() })()""")
            await a.pg.wait_for_timeout(500)
            await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns button >> nth=0'); await a.pg.wait_for_timeout(600); await a.idle()
            on = await a.ev("__T.settings.baby && JSON.parse(localStorage.getItem('aws.settings')).baby")
            check(f'Baby Mode (Draw {mode}): stays on after a win and keeps dealing easy games', on and await a.ev("!__T.S.debug && KSolver.blindWin(__T.S.deck, __T.S.mode)"))
            await a.pg.reload(); await a.pg.wait_for_timeout(2200)
            check(f'Baby Mode (Draw {mode}): still on after restarting the app', await a.ev("__T.settings.baby === true"))


async def t_new_game_dialog_counts_loss(b):
    async with App(b) as a:
        await a.play(); await a.ev("__T.tapStock()")
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300)
        await a.pg.click('#dlg-btns >> text=Cancel') if await a.pg.is_visible('#dlg-btns >> text=Cancel') else await a.pg.click('#dlg-btns button >> nth=-1')
        await a.pg.wait_for_timeout(300)
        check('Cancel keeps the current game', (await a.S())['started'])
        st = await a.ev("JSON.parse(localStorage.getItem('aws.stats'))")
        check('a played game counts once', st['1']['played'] == 1, st['1'])


async def t_custom_art(b):
    """Custom card back / background through the real picker and cropper, served over http (file:// pages can't read canvases back)."""
    import http.server, threading, functools, tempfile, struct, zlib
    www = str(pathlib.Path(__file__).resolve().parent.parent / 'www')
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=www))
    srv.RequestHandlerClass.log_message = lambda *a: None
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    # a 300x200 solid red PNG to pick
    raw = b''.join(b'\x00' + b'\xff\x00\x00' * 300 for _ in range(200))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 300, 200, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
    pic = pathlib.Path(tempfile.mkdtemp()) / 'red.png'; pic.write_bytes(png)
    ctx = await b.new_context(viewport={'width': 412, 'height': 915}, has_touch=True)
    try:
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(f'http://127.0.0.1:{srv.server_port}/index.html#test'); await pg.wait_for_timeout(2400)
        await pg.evaluate("__T.show('settings')"); await pg.wait_for_timeout(300)
        for kind in ['back', 'bg']:
            async with pg.expect_file_chooser() as fc:
                await pg.click(f'.custom-row[data-custom="{kind}"] .pick')
            await (await fc.value).set_files(str(pic)); await pg.wait_for_timeout(400)
            check(f'custom {kind}: picking a picture opens the cropper', await pg.is_visible('#cropper'))
            await pg.click('#crop-ok'); await pg.wait_for_timeout(1200)
        check('custom art: both pictures saved and the cropper closed',
              await pg.evaluate("!!(JSON.parse(localStorage.getItem('aws.customBack')) && JSON.parse(localStorage.getItem('aws.customBg')))") and not await pg.is_visible('#cropper'))
        # the card back's inside is the picture (red) and the flavor's cream border is kept
        px = await pg.evaluate("""new Promise(r => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
            const g = c.getContext('2d'); g.drawImage(i, 0, 0); const k = i.width / 1024; r([Array.from(g.getImageData((801 + 44) * k, 64 * k, 1, 1).data), Array.from(g.getImageData((801 + 2) * k, 64 * k, 1, 1).data)]) };
            i.src = __T.Custom && getComputedStyle(document.getElementById('app')).getPropertyValue('--sheet').trim().slice(4, -1); })""")
        inside, border = px
        check('custom back: card sheet shows the picture inside the original border', inside[0] > 200 and inside[1] < 60 and border[1] > 200, px)
        check('custom background: used on the game screen', 'data:image/jpeg' in await pg.evaluate("document.querySelector('.game-bg').style.backgroundImage"))
        await pg.reload(); await pg.wait_for_timeout(2400)
        check('custom art: still there after restarting', await pg.evaluate("!!(__T.Custom.back && __T.Custom.bg)"))
        await pg.evaluate("__T.show('settings')"); await pg.wait_for_timeout(300)
        await pg.click('.custom-row[data-custom="back"] .clear'); await pg.click('.custom-row[data-custom="bg"] .clear'); await pg.wait_for_timeout(300)
        sheet = await pg.evaluate("getComputedStyle(document.getElementById('app')).getPropertyValue('--sheet')")
        check('custom art: Reset goes back to the flavor art', 'cards-awesome.png' in sheet and 'bg-awesome' in await pg.evaluate("document.querySelector('.game-bg').style.backgroundImage")
              and await pg.evaluate("localStorage.getItem('aws.customBack') === null && localStorage.getItem('aws.customBg') === null"), sheet)
        check('no page errors (custom art)', not errs, errs)
    finally:
        await ctx.close(); srv.shutdown()


async def t_stars_toggle(b):
    async with App(b) as a:
        await a.play()
        on = await a.ev("getComputedStyle(document.querySelector('#game .stars')).display")
        await a.ev("__T.show('settings')"); await a.pg.wait_for_timeout(300)
        checked = await a.ev("document.getElementById('opt-stars').checked")
        await a.pg.click('#opt-stars'); await a.ev("__T.show('game')"); await a.pg.wait_for_timeout(300)
        off = await a.ev("getComputedStyle(document.querySelector('#game .stars')).display")
        menu = await a.ev("(__T.show('menu'), getComputedStyle(document.querySelector('#menu .stars')).display)")
        check('Stars in game: on by default; turning it off hides only the game stars', checked and on != 'none' and off == 'none' and menu != 'none', [checked, on, off, menu])


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        tests = [t_autofinish_and_win, t_win_newgame_respects_winnable, t_screen_turn_race, t_mode_double_switch, t_stale_hint, t_hints_are_legal,
                 t_restart_and_daily, t_back_button, t_scoring_no_farming, t_settings_persist, t_mode_switch_started_game, t_old_save, t_timer,
                 t_rotation, t_backup_bad_file, t_reset_stats, t_first_launch_and_panels, t_menu_pan, t_full_game_wins, t_debug_win, t_baby_mode, t_new_game_dialog_counts_loss, t_custom_art, t_stars_toggle]
        for t in tests: await run(t.__name__, t, b)
        await b.close()
    w = max(len(n) for n, _, _ in results)
    for n, ok, d in results: print(('PASS ' if ok else 'FAIL ') + n.ljust(w), '' if ok else d)
    print(f"\n{sum(ok for _, ok, _ in results)}/{len(results)} passed")

asyncio.run(main())
