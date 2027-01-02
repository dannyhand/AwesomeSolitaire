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
    """One running copy of the game in a fresh browser profile, with settings, a saved game and stats planted before it starts.
    Use as `async with App(b, ...) as a`."""
    def __init__(self, b, view=(412, 915), settings=None, game=None, stats=None):
        """only remembers what to plant; `async with` starts it"""
        self.b, self.view, self.settings, self.game, self.stats = b, view, settings, game, stats
        self.errors = []

    async def __aenter__(self):
        """opens the page, plants the saved data and reloads into it"""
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
        """closes the profile"""
        await self.ctx.close()

    async def ev(self, js): return await self.pg.evaluate(js)      # runs JavaScript in the page
    async def S(self): return await self.pg.evaluate("JSON.parse(JSON.stringify(__T.S))")   # a copy of the game state
    async def idle(self):
        """waits for dealing, auto-finish and screen turns to end (10 s at most)"""
        for _ in range(100):
            if not await self.ev("__T.dealing() || __T.finishing || __T.turning"): return
            await self.pg.wait_for_timeout(100)
    async def play(self):
        """presses Play on the menu and waits for the deal"""
        await self.pg.click('#mi-play'); await self.pg.wait_for_timeout(700); await self.idle()


def check(name, ok, detail=''):
    """records one result; detail is shown if it failed"""
    results.append((name, bool(ok), detail))


async def run(name, fn, b):
    """runs one test; a crash counts as a failed check instead of stopping the rest"""
    try:
        await fn(b)
    except Exception as e:
        results.append((name, False, 'EXCEPTION ' + ''.join(traceback.format_exception_only(e)).strip()[:300]))


# ---------------------------------------------------------------- tests
async def t_autofinish_and_win(b):
    """Auto-finish on a nearly won game: the win, the stats, the whole win show, and undo afterwards"""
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
    """New Game after a win gives a proven deal when Winnable is on"""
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
    """tapping around during a page-turn never shows two screens or the wrong one"""
    async with App(b) as a:
        await a.ev("__T.show('settings', true)"); await a.pg.wait_for_timeout(60)
        await a.ev("__T.show('menu', true)"); await a.pg.wait_for_timeout(1200)
        cur = await a.ev("__T.current"); vis = await a.ev("[...document.querySelectorAll('.screen.active')].map(s=>s.id)")
        check('a second screen change during a page-turn lands on the right screen', cur == 'menu' and vis == ['menu'], f'current={cur} visible={vis}')
        await a.ev("__T.show('stats', true)"); await a.pg.wait_for_timeout(60); await a.ev("__T.show('help', true)"); await a.pg.wait_for_timeout(1200)
        cur = await a.ev("__T.current"); vis = await a.ev("[...document.querySelectorAll('.screen.active')].map(s=>s.id)")
        check('exactly one screen visible after rapid taps', len(vis) == 1 and vis[0] == cur, f'current={cur} visible={vis}')


async def t_mode_double_switch(b):
    """switching Draw 1/3 quickly, with deals still being worked out, ends in the mode chosen last"""
    async with App(b, settings={'winnable': True}) as a:
        await a.play(); await a.pg.click('#btn-menu'); await a.pg.wait_for_timeout(700)
        await a.pg.click('#mi-settings'); await a.pg.wait_for_timeout(700)
        await a.pg.click('[data-mode="3"]'); await a.pg.wait_for_timeout(30); await a.pg.click('[data-mode="1"]'); await a.pg.wait_for_timeout(30); await a.pg.click('[data-mode="3"]')
        await a.pg.wait_for_timeout(4000)
        s = await a.S(); m = await a.ev("__T.settings.mode")
        check('fast Draw 1/3 switching with winnable deals ends with the game in the chosen mode', s['mode'] == m == 3, f"game mode {s['mode']}, setting {m}")


async def t_stale_hint(b):
    """a slow hint is dropped if the player has moved in the meantime"""
    async with App(b) as a:
        await a.play()
        # slow the solver down so the hint answer arrives after a move
        await a.ev("const P=Worker.prototype.postMessage; Worker.prototype.postMessage=function(m){ const t=this, args=arguments; if(m&&m.op==='hint') setTimeout(()=>P.apply(t,args),900); else P.apply(t,args) }; 0")
        await a.pg.click('#btn-hint'); await a.pg.wait_for_timeout(100)
        await a.ev("__T.tapStock()"); await a.pg.wait_for_timeout(1500)
        hl = await a.ev("[...document.querySelectorAll('.card.hint, .slot.hint')].length")
        check('a hint that arrives after you moved is discarded (not shown for the old position)', hl == 0, f'{hl} highlighted')


async def t_hints_are_legal(b):
    """Hint always answers with a highlight, or a message saying why not"""
    async with App(b) as a:
        await a.play()
        bad = 0; n = 0
        for _ in range(12):
            await a.ev("__T.newGame('new')"); await a.pg.wait_for_timeout(200); await a.idle()
            for _ in range(int(3 + 6 * __import__('random').random())): await a.ev("__T.tapStock()")
            await a.pg.click('#btn-hint'); await a.pg.wait_for_timeout(900)
            res = await a.ev("""(()=>{ const hl=[...document.querySelectorAll('.card.hint')].map(e=>+e.dataset.c); const sl=[...document.querySelectorAll('.slot.hint')].length; return {hl, sl}; })()""")
            n += 1
            if not res['hl'] and not res['sl']:
                title = await a.pg.locator('#dlg-title').text_content()
                if await a.pg.is_visible('#dialog') and title in ['No useful moves', 'Hint unavailable']:
                    await a.pg.click('#dlg-btns button >> nth=0')
                else:
                    bad += 1
        check('hint highlights a move or explains why one is unavailable', bad == 0, f'{bad}/{n} empty')


async def press_hint(a):
    """press Hint and wait for the answer: True if it pointed at a move, False if a dialog came up instead"""
    await a.pg.click('#btn-hint')
    for _ in range(100):
        if await a.ev("!!document.querySelector('.card.hint, .slot.hint')"): return True
        if await a.pg.is_visible('#dialog'): return False
        await a.pg.wait_for_timeout(50)
    return False


async def t_hints_without_a_win(b):
    """on deals the solver finds no win for, hints still suggest a move and say a win isn't certain"""
    for mode, seeds in [(1, [6, 7, 10, 11, 14]), (3, [5, 6, 10, 11, 14])]:
        async with App(b, settings={'mode': mode}) as a:
            await a.play(); moves = notes = 0
            for seed in seeds:
                await a.ev(f"__T.deal(KSolver.seededDeck({seed}), null, {mode})"); await a.idle()
                moves += await press_hint(a); await a.pg.wait_for_timeout(300)
                notes += await a.ev("document.querySelector('#callout .ctext').textContent === 'No sure win from here'")
            check(f'hints (Draw {mode}): deals with no known win still get a move, with a note', moves == notes == len(seeds), (moves, notes))
            check(f'no page errors (hints, Draw {mode})', not a.errors, a.errors)
    # a Draw 3 deal with nothing useful to do from the start
    async with App(b, settings={'mode': 3}) as a:
        await a.play(); await a.ev("__T.deal(KSolver.seededDeck(206), null, 3)"); await a.idle()
        hinted = await press_hint(a); text = await a.pg.inner_text('#dlg-text'); await a.pg.click('#dlg-btns button >> nth=0')
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); labels = await a.pg.inner_text('#dlg-btns')
        check('no useful moves: the message only names options the menu has', not hinted and text.endswith('Try New Game.') and 'Restart' not in labels, (text, labels))


async def t_winning_path_hint_setting(b):
    """The optional hint mode persists and only rejects unverified suggestions."""
    async with App(b, settings={'mode': 3}) as a:
        await a.play()
        await a.ev("__T.show('settings')")
        check('winning-path hints: off by default', not await a.pg.is_checked('#opt-winning-hints'))
        await a.pg.click('#opt-winning-hints')
        await a.pg.reload(); await a.pg.wait_for_timeout(2200)
        check('winning-path hints: setting persists on reload', await a.ev("__T.settings.winningHints === true"))
        await a.play()
        await a.ev("__T.deal(KSolver.seededDeck(5), null, 3)"); await a.idle()
        hinted = await press_hint(a)
        title = await a.pg.inner_text('#dlg-title')
        text = await a.pg.inner_text('#dlg-text')
        check('winning-path hints: uncertain move is replaced by an honest message',
              not hinted and title == 'No winning path found' and 'Could not verify' in text, [title, text])
        await a.pg.click('#dlg-btns button >> nth=0')
        await a.ev("__T.show('settings')")
        await a.pg.click('#opt-winning-hints')
        await a.ev("__T.show('game')")
        hinted = await press_hint(a)
        check('winning-path hints: disabling the option restores the useful fallback', hinted)
        check('no page errors (winning-path hints)', not a.errors, a.errors)


async def t_hint_leaves_menu_open(b):
    """a slow hint is dropped if a menu has been opened in the meantime"""
    async with App(b) as a:
        await a.play()
        # slow the solver down so the hint answer arrives after the menu is open
        await a.ev("const P=Worker.prototype.postMessage; Worker.prototype.postMessage=function(m){ const t=this, args=arguments; if(m&&m.op==='hint') setTimeout(()=>P.apply(t,args),900); else P.apply(t,args) }; 0")
        await a.ev("__T.deal(KSolver.seededDeck(206), null, 3)"); await a.idle()      # this one answers with a message
        await a.pg.click('#btn-hint'); await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(2500)
        check('a hint that arrives after you opened the New Game menu leaves it alone', await a.pg.inner_text('#dlg-title') == 'New game?')


async def t_play_keeps_chosen_deals(b):
    """with Winnable on, Play swaps an untouched random deal but keeps one the player restarted"""
    async def menu_and_back(a):
        """to the menu, then Play"""
        await a.pg.click('#btn-menu'); await a.pg.wait_for_timeout(800); await a.play(); await a.pg.wait_for_timeout(300); await a.idle()
    async with App(b, settings={'mode': 3}) as a:
        await a.play(); await a.ev("__T.deal(KSolver.seededDeck(5), null, 3)"); await a.idle(); d0 = (await a.S())['deck']
        await a.ev("__T.settings.winnable = true"); await menu_and_back(a); d1 = (await a.S())['deck']
        check('turning on Winnable swaps an untouched random deal for a proven one', d1 != d0 and await a.ev(f"!!KSolver.solveDeck({json.dumps(d1)}, 3, 60000)"))
        await a.ev("__T.deal(KSolver.seededDeck(5), null, 3)"); await a.idle(); await a.ev("__T.tapStock()")
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns >> text=Restart Deal'); await a.pg.wait_for_timeout(300); await a.idle()
        await menu_and_back(a); s = await a.S()
        check('a restarted deal is still there after a trip to the menu, even with Winnable on', s['deck'] == d0 and not s['started'])


async def t_restart_and_daily(b):
    """Restart Deal and Daily Deal: same cards again, the date tag, and what they do to the stats"""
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
    """the Android back button on every screen, on dialogs and on the menu"""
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
    """moving a card back and forth between two places doesn't keep earning points"""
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
    """settings survive a restart, and changing the mode redeals a game nobody has started"""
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
    """changing the mode during a game keeps the game and says when the change takes effect"""
    async with App(b) as a:
        await a.play(); await a.ev("__T.tapStock()"); d0 = (await a.S())['deck']
        await a.ev("__T.show('settings')"); await a.pg.wait_for_timeout(200)
        await a.pg.click('[data-mode="3"]'); await a.pg.wait_for_timeout(400)
        check('changing mode mid-game keeps the game and explains why', (await a.S())['deck'] == d0 and 'Draw 3 starts on your next deal' in await a.pg.inner_text('#mode-note'))


async def t_old_save(b):
    """a game saved by an old version still loads, without Restart Deal"""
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
    """the clock runs during play and stops on the menu"""
    async with App(b) as a:
        await a.play(); await a.ev("__T.tapStock()")
        t0 = (await a.S())['time']; await a.pg.wait_for_timeout(2200); t1 = (await a.S())['time']
        await a.pg.click('#btn-menu'); await a.pg.wait_for_timeout(2500); t2 = (await a.S())['time']
        check('game clock runs during play and pauses on the menu', t1 - t0 >= 2 and t2 - t1 <= 1, (t0, t1, t2))


async def t_rotation(b):
    """turning the phone mid-game and mid-drag"""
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
    """restoring something that isn't a backup is refused"""
    async with App(b) as a:
        await a.ev("__T.show('stats')"); await a.pg.wait_for_timeout(200)
        await a.ev("onBackupPicked('{not json')"); n1 = await a.pg.inner_text('#backup-note')
        await a.ev("onBackupPicked(JSON.stringify({app:'other'}))"); n2 = await a.pg.inner_text('#backup-note')
        check('restoring a bad file is refused with a message', "isn't" in n1 and "isn't" in n2 and not await a.pg.is_visible('#dialog'), (n1, n2))


async def t_reset_stats(b):
    """no button on any panel is squashed out of sight, and Reset zeroes the stats"""
    async with App(b, stats={1: {'played': 9, 'won': 4, 'streak': 2, 'bestStreak': 3, 'bestTime': 200, 'bestMoves': 90, 'bestScore': 300000}, 3: {'played': 5, 'won': 1, 'streak': 0, 'bestStreak': 1, 'bestTime': 400, 'bestMoves': 120, 'bestScore': 1}, 'daily': {'2026-11-26-d1': 250000}}) as a:
        await a.pg.click('#mi-stats'); await a.pg.wait_for_timeout(800)
        squashed = []
        for scr in ['settings', 'stats', 'help', 'info']:
            await a.ev(f"__T.show('{scr}')"); await a.pg.wait_for_timeout(150)
            squashed += await a.ev(f"[...document.querySelectorAll('#{scr} .panel-header > *, #{scr} .stage button, #{scr} .stage .label')].filter(e=>e.getBoundingClientRect().height < 10).map(e=>e.id||e.className)")
        check('no buttons or titles squashed on any panel', not squashed, squashed)
        await a.ev("__T.show('stats')"); await a.pg.wait_for_timeout(150)
        await a.pg.locator('#reset-stats').scroll_into_view_if_needed(); await a.pg.click('#reset-stats'); await a.pg.wait_for_timeout(300)
        await a.pg.click('#dlg-btns button >> nth=0'); await a.pg.wait_for_timeout(300)
        st = await a.ev("JSON.parse(localStorage.getItem('aws.stats'))")
        check('Reset zeroes every stat, daily results included', st['1']['played'] == 0 and st['3']['won'] == 0 and st['1']['bestScore'] == 0 and st['daily'] == {}, st)
        check('there is no separate Clear button', await a.ev("!document.querySelector('#clear-stats')"))


async def t_first_launch_and_panels(b):
    """a brand-new player's defaults, the back buttons in landscape, and the links on the Info screen"""
    ctx = await b.new_context(viewport={'width': 915, 'height': 412})
    # nothing saved, and the page can't save its own game on the way out either
    pg = await ctx.new_page(); await pg.goto(URL); await pg.evaluate("localStorage.clear(); Storage.prototype.setItem = () => {}")
    await pg.reload(); await pg.wait_for_timeout(2200)
    check('a brand-new player starts on Draw 3', await pg.evaluate("__T.settings.mode === 3 && __T.S.mode === 3"))
    check('no Wolter logo on the start menu', await pg.evaluate("!document.querySelector('#menu img[src*=wolter]')"))
    spots = []   # per panel: where its back button is, whether a tap there reaches it, and the gap between it and the title's text
    for scr in ['settings', 'stats', 'help', 'info']:
        await pg.evaluate(f"__T.show('{scr}')"); await pg.wait_for_timeout(150)
        spots.append(await pg.evaluate(f"""(() => {{
          const stage = document.querySelector('#{scr} .stage'); stage.scrollTop = stage.scrollHeight;   // it has to stay put when scrolled
          const back = document.querySelector('#{scr} .back'), r = back.getBoundingClientRect(), text = document.createRange(); text.selectNodeContents(document.querySelector('#{scr} .title'));
          const t = text.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return {{ at: [Math.round(r.x), Math.round(r.y)], tappable: hit === back, gap: Math.round(t.left - r.right), sameRow: t.top < r.bottom && t.bottom > r.top }}; }})()"""))
    check('landscape: every panel has a tappable back button in the same spot, beside its title',
          all(sp['tappable'] and sp['sameRow'] and sp['gap'] >= 0 and sp['at'] == spots[0]['at'] for sp in spots), spots)
    await pg.evaluate("__T.show('info')")
    href = await pg.evaluate("(document.querySelector('#info .credit a')||{}).href")
    check('Info credits dannyhand.us with a link', href == 'https://dannyhand.us/' and 'Coded by' in await pg.inner_text('#info .credit'), href)
    gh = await pg.evaluate("[...document.querySelectorAll('#info .credit a')].map(a=>[a.textContent,a.href])")
    check('Info links to the GitHub repo below the website', gh[-1] == ['View on GitHub', 'https://github.com/dannyhand/AwesomeSolitaire'], gh)
    await ctx.close()


async def t_menu_pan(b):
    """the menu galaxy: speed, pausing and turning around at the edge"""
    async with App(b, view=(320, 480)) as a:
        # where the galaxy picture is, in px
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


# JavaScript for the page: deals a winnable game and plays the solver's moves with the game's own functions
PLAY = r"""async (mode) => {
  const T = window.__T, K = window.KSolver, log = [];
  let deck = null; for (let n = 0; n < 50 && !deck; n++) { const d = K.seededDeck(1000 + n * 7 + mode); if (K.solveDeck(d, mode, 60000)) deck = d; }
  T.deal(deck, null, mode); await new Promise(r => setTimeout(r, 2500));
  const path = K.solveDeck(deck, mode, 60000, true);
  const S = () => T.S, top = a => a[a.length - 1];   // the game as it is now; the playable card of a pile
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
    """a whole winnable game played move by move through the real game code (the solver picks the moves), so that
    streak/Solid/Cunning callouts happen along the way, like in a real game"""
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
    """Debug Win: an easy board for one game that leaves the stats alone"""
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


async def t_return_in_debug_win(b):
    """Return to verified position in a Debug Win game: the win still stays out of the stats"""
    async with App(b, settings={'mode': 1, 'winnable': True, 'winningHints': True, 'debugWin': True}) as a:
        await a.play(); stats0 = await a.ev("JSON.stringify(__T.stats)")
        await a.ev("__T.tapStock()"); await a.pg.wait_for_timeout(300)
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns button:has-text("Return to verified")'); await a.pg.wait_for_timeout(300)
        s = await a.S(); check('Return to verified position: back to the deal, and still a Debug Win game', s['debug'] and not s['waste'] and s['moves'] == 0, [s.get('debug'), s['waste'], s['moves']])
        for _ in range(250):   # follow hints to the win
            await a.idle()
            if await a.ev("__T.S.won"): break
            await a.ev("""(async () => { await __T.showHint(); const S = __T.S, h = S.hintPlan && S.hintPlan.hint; if (!h) return;
                if (h.stock) return __T.tapStock();
                const c = h.cards[0], i = S.tab.findIndex(t => t.includes(c)), f = S.found.findIndex(p => p.includes(c));
                __T.doMove(i >= 0 ? { pile: 'tab', i, j: S.tab[i].indexOf(c) } : f >= 0 ? { pile: 'found', i: f } : { pile: 'waste', i: 0 },
                  h.found != null ? { pile: 'found', i: h.found } : { pile: 'tab', i: h.col }); })()""")
        await a.pg.wait_for_timeout(300)
        check('Return to verified position: winning that Debug Win game leaves stats alone', await a.ev("__T.S.won") and await a.ev("JSON.stringify(__T.stats)") == stats0, await a.ev("JSON.stringify(__T.stats)"))
        check('no page errors (Return in Debug Win)', not a.errors, a.errors)


async def t_restart_hard_daily(b):
    """a daily deal that takes the bigger search can still be restarted with Winning-path hints only on"""
    async with App(b, settings={'mode': 1, 'winningHints': True}) as a:
        await a.play()
        await a.ev("(() => { __T.deal(KSolver.dailyDeck('2027-03-13', 1, 100000).deck, '2027-03-13', 1, true); })()"); await a.idle()
        tab = (await a.S())['tab']; await a.ev("__T.tapStock()"); await a.pg.wait_for_timeout(300)
        await a.pg.click('#btn-deal'); await a.pg.wait_for_timeout(300); await a.pg.click('#dlg-btns button:has-text("Restart Deal")'); await a.pg.wait_for_timeout(1500); await a.idle()
        s = await a.S()
        check('Restart Deal works on a hard daily deal with Winning-path hints only on', s['tab'] == tab and s['moves'] == 0 and s['daily'] == '2027-03-13' and not await a.pg.is_visible('#dialog'), s['moves'])


async def t_baby_mode(b):
    """Baby Mode: always easy deals, and it stays on until it's turned off"""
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
    """Cancel in the New Game menu, and counting a started game as played"""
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
    srv.RequestHandlerClass.log_message = lambda *a: None   # keep the output clean
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    # a 300x200 solid red PNG to pick
    raw = b''.join(b'\x00' + b'\xff\x00\x00' * 300 for _ in range(200))
    # one chunk of a PNG file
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
    """Settings → Stars in game"""
    async with App(b) as a:
        await a.play()
        on = await a.ev("getComputedStyle(document.querySelector('#game .stars')).display")
        await a.ev("__T.show('settings')"); await a.pg.wait_for_timeout(300)
        checked = await a.ev("document.getElementById('opt-stars').checked")
        await a.pg.click('#opt-stars'); await a.ev("__T.show('game')"); await a.pg.wait_for_timeout(300)
        off = await a.ev("getComputedStyle(document.querySelector('#game .stars')).display")
        menu = await a.ev("(__T.show('menu'), getComputedStyle(document.querySelector('#menu .stars')).display)")
        check('Stars in game: on by default; turning it off hides only the game stars', checked and on != 'none' and off == 'none' and menu != 'none', [checked, on, off, menu])


async def t_stars_background(b):
    """the star animation and the tilt sensor stop the moment the app goes to the background, and start again after it"""
    async with App(b) as a:
        now = "[__stars.running(), __stars.tilt()]"
        async def switch(hidden):
            """pretends that the app is hidden or back -> what's still on, before another frame can run; and a moment later"""
            at_once = await a.ev("(Object.defineProperty(document, 'hidden', { value: %s, configurable: true }), "
                                 "document.dispatchEvent(new Event('visibilitychange')), %s)" % (json.dumps(hidden), now))
            await a.pg.wait_for_timeout(200)
            return at_once, await a.ev(now)
        before = await a.ev(now); hidden = await switch(True); back = await switch(False)
        check('the stars and the tilt sensor stop in the background, and start again after it',
              before == back[1] == [True, True] and hidden == ([False, False], [False, False]) and not a.errors, [before, hidden, back, a.errors])


async def t_panel_scroll_and_margins(b):
    """Scrollable panels keep content below Back and inset from the frame."""
    async with App(b) as a:
        for width, height in [(320, 480), (393, 760), (430, 830), (844, 350)]:
            await a.pg.set_viewport_size({'width': width, 'height': height})
            await a.pg.wait_for_timeout(200)
            for panel in ['settings', 'stats', 'help']:
                await a.ev(f"__T.show('{panel}')")
                geometry = await a.pg.evaluate("""panel => {
                    const root = document.getElementById(panel), stage = root.querySelector('.stage');
                    const back = root.querySelector('.back'), s = stage.getBoundingClientRect(), b = back.getBoundingClientRect();
                    const u = parseFloat(getComputedStyle(document.getElementById('app')).getPropertyValue('--u'));
                    const target = panel === 'settings' ? root.querySelector('.toggle input') :
                        panel === 'stats' ? root.querySelector('.st-row') : root.querySelector('#help-body p');
                    const inset = target.getBoundingClientRect().left - s.left - parseFloat(getComputedStyle(stage).paddingLeft);
                    stage.scrollTop = stage.scrollHeight;
                    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
                    return { gap: s.top - b.bottom, inset: inset / u, back: hit === back,
                             bottom: stage.lastElementChild.getBoundingClientRect().bottom <= s.bottom + 1,
                             overflow: stage.scrollWidth > stage.clientWidth + 1 };
                }""", panel)
                ok = geometry['gap'] >= -1 and geometry['inset'] >= 9.5 and geometry['back'] and geometry['bottom'] and not geometry['overflow']
                check(f'{panel} at {width}x{height}: Back clear, margins inset, bottom reachable', ok, geometry)
                await a.pg.click(f'#{panel} .back')
                await a.pg.wait_for_timeout(700)
                check(f'{panel} at {width}x{height}: Back returns to menu after scrolling', await a.ev("__T.current === 'menu'"))
            await a.ev("__T.show('settings')")
            rows = await a.ev("""(() => {
                const stage = document.querySelector('#settings .stage');
                return [false, true].every(set => [...stage.querySelectorAll('.custom-row')].every(row => {
                    row.classList.toggle('set', set);
                    const bounds = row.getBoundingClientRect();
                    return [...row.children].every(el => {
                        const rect = el.getBoundingClientRect();
                        return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 && el.scrollWidth <= el.clientWidth + 1;
                    });
                }));
            })()""")
            check(f'custom-art rows at {width}x{height}: labels and controls fit with Reset shown or hidden', rows)
        check('no page errors (panel layout)', not a.errors, a.errors)


async def main():
    """runs every test in one browser and prints the results"""
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        tests = [t_panel_scroll_and_margins, t_autofinish_and_win, t_win_newgame_respects_winnable, t_screen_turn_race, t_mode_double_switch, t_stale_hint, t_hints_are_legal,
                 t_hints_without_a_win, t_hint_leaves_menu_open, t_play_keeps_chosen_deals,
                 t_restart_and_daily, t_back_button, t_scoring_no_farming, t_settings_persist, t_mode_switch_started_game, t_old_save, t_timer,
                 t_rotation, t_backup_bad_file, t_reset_stats, t_first_launch_and_panels, t_menu_pan, t_full_game_wins, t_debug_win, t_baby_mode, t_new_game_dialog_counts_loss, t_custom_art, t_stars_toggle]
        tests += [t_winning_path_hint_setting, t_return_in_debug_win, t_restart_hard_daily, t_stars_background]
        for t in tests: await run(t.__name__, t, b)
        await b.close()
    w = max(len(n) for n, _, _ in results)
    for n, ok, d in results: print(('PASS ' if ok else 'FAIL ') + n.ljust(w), '' if ok else d)
    print(f"\n{sum(ok for _, ok, _ in results)}/{len(results)} passed")

asyncio.run(main())
