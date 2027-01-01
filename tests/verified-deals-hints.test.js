// Tests for solved deals (Winnable, Baby Mode, daily) and hints. Run with: node --test tests/verified-deals-hints.test.js
// game.js can't be loaded without a page, so these cut the parts they need out of its source (see section) and run them
// with stand-ins for the rest of the game.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const solver = require('../www/solver.js');

const source = fs.readFileSync(path.join(__dirname, '../www/game.js'), 'utf8');
// the part of game.js from one piece of text up to another; fails if either has been renamed
function section(start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Missing source section: ${start}`);
  return source.slice(first, last);
}

// The deal-picking code (backup deals, takeDeal, dailyDeck) with a fake solver that gives these answers in order, then null.
// -> { context.api, math (to control random picks), calls to the solver, warnings }
function recoveryHarness(responses) {
  const calls = [], warnings = [];
  const math = Object.create(Math);
  const cache = new Map();
  const context = {
    Math: math, WIN_BUDGET: 60000, DAILY_BUDGET: 100000,
    window: { KSolver: solver },
    // LS: saved data that only lasts for this test
    LS: { get: (key, fallback) => cache.has(key) ? cache.get(key) : fallback, set: (key, value) => cache.set(key, value) },   // read; write
    Solver: { run: async (...args) => { calls.push(args); return responses.shift() ?? null; } },   // notes what it was asked and gives the next answer
    console: { warn: (...args) => warnings.push(args) },   // keeps the warnings
  };
  vm.runInNewContext(
    section('const recoveryDeals = {', '\nlet dealPending = false;') +
      '\nglobalThis.api = { recoveryDeal, takeDeal, prefetchDeal, dailyDeck };',
    context
  );
  return { context, math, calls, warnings };
}

test('an exhausted search retries and uses the next verified result without an alert', async () => {
  const deck = [1, 2, 3];
  const { context, calls, warnings } = recoveryHarness([{ deck: null }, { deck }]);
  assert.equal(await context.api.takeDeal('winnable', 3), deck);
  assert.equal(calls.length, 3);
  assert.equal(warnings.length, 0);
});

test('exhausted or failed solver requests recover with a verified deal', async () => {
  for (const [kind, responses, expectedCalls] of [
    ['winnable', [{ deck: null }, { deck: null }], 2], ['winnable', [null], 1], ['easy', [null], 1],
  ]) {
    const { context, calls, warnings } = recoveryHarness(responses);
    const deck = await context.api.takeDeal(kind, 3);
    assert.equal(calls.length, expectedCalls);
    assert.equal(warnings.length, 1);
    assert.equal(new Set(deck).size, 52);
    assert.ok(solver.solveDeck(deck, 3, 60000));
    if (kind === 'easy') assert.ok(solver.blindWin(deck, 3));
  }
});

// newGame() with a game already on the table and everything around it faked; every kind of deal it asks for gives `result`.
// -> { context, calls: what it dealt and which dialogs it opened, previous: the game that was on the table }
function dealHarness(settings, result = null) {
  const previous = { deck: [8, 9], mode: 3, started: true };
  const calls = { deals: [], dialogs: [] };
  const context = {
    settings: { mode: 3, winnable: false, baby: false, ...settings },
    S: previous, dealPending: false,
    setTimeout: () => 1, clearTimeout: () => {},   // nothing that waits ever runs
    takeDeal: async () => result, dailyDeck: async () => result, todayStr: () => '2026-12-26',   // every deal is `result`; the date is fixed
    // notes the deal and puts a new game on the table
    deal: (deck, daily, mode, verified) => {
      calls.deals.push({ deck, daily, mode, verified });
      context.S = { mode, started: false };
    },
    dialog: (...args) => calls.dialogs.push(args),   // keeps the dialogs opened
    // these don't matter here, so they do nothing
    closeDialog: () => {}, saveSettings: () => {}, renderSettings: () => {},
    updateDailyTag: () => {}, save: () => {}, callout: () => {},
  };
  vm.runInNewContext(section('async function newGame(kind)', '\nfunction deal(deckIn'), context);
  return { context, calls, previous };
}

test('a solver failure deals a verified recovery hand without showing an error', async () => {
  const game = dealHarness({ winnable: true }), recovery = recoveryHarness([null]);
  game.context.takeDeal = recovery.context.api.takeDeal;
  assert.equal(await game.context.newGame('new'), true);
  assert.equal(game.calls.dialogs.length, 0);
  assert.equal(game.calls.deals[0].verified, true);
  assert.ok(solver.solveDeck(game.calls.deals[0].deck, 3, 60000));
});

test('recovery pauses background prefetch until another deal is requested', async () => {
  const deck = [1, 2, 3], responses = [null, { deck }];
  const { context, calls } = recoveryHarness(responses);
  await context.api.takeDeal('winnable', 3);
  context.api.prefetchDeal('winnable', 3);
  assert.equal(calls.length, 1);
  assert.equal(await context.api.takeDeal('winnable', 3), deck);
  assert.equal(calls.length, 3);
});

test('daily solver errors are retried and a successful daily deal is cached', async () => {
  const deck = [1, 2, 3], { context, calls } = recoveryHarness([null, { result: { deck } }]);
  assert.equal(await context.api.dailyDeck('2026-12-27', 3), deck);
  assert.equal(await context.api.dailyDeck('2026-12-27', 3), deck);
  assert.equal(calls.length, 2);
});

test('an exhausted daily search uses the same verified recovery deal across devices', async () => {
  for (const mode of [1, 3]) {
    const first = recoveryHarness([{ result: null }]), second = recoveryHarness([{ result: null }]);
    const a = await first.context.api.dailyDeck('2026-12-27', mode);
    const b = await second.context.api.dailyDeck('2026-12-27', mode);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.ok(solver.solveDeck(a, mode, 60000));
    assert.equal(first.warnings.length, 1);
  }
});

test('persistent daily solver errors are not mistaken for an exhausted search', async () => {
  const { context, calls } = recoveryHarness([null, null]);
  assert.equal(await context.api.dailyDeck('2026-12-27', 3), null);
  assert.equal(calls.length, 2);
});

test('failed verified, baby and daily deals preserve the current game', async () => {
  for (const [kind, settings] of [
    ['new', { winnable: true }], ['new', { baby: true }], ['daily', {}],
  ]) {
    const { context, calls, previous } = dealHarness(settings);
    assert.equal(await context.newGame(kind), false);
    assert.equal(context.S, previous);
    assert.equal(calls.deals.length, 0);
    assert.equal(calls.dialogs[0][0], 'Unable to deal');
    assert.equal(context.dealPending, false);
  }
});

test('a pending verified deal cannot fall back to random after settings change', async () => {
  const { context, calls, previous } = dealHarness({ winnable: true });
  let resolve;
  context.takeDeal = () => new Promise(r => { resolve = r; });   // answers when resolve() is called
  const pending = context.newGame('new');
  context.settings.winnable = false;
  resolve(null);
  assert.equal(await pending, false);
  assert.equal(context.S, previous);
  assert.equal(calls.deals.length, 0);
});

test('verified and random deals retain their intended behavior', async () => {
  const deck = [1, 2, 3], verified = dealHarness({ winnable: true }, deck);
  assert.equal(await verified.context.newGame('new'), true);
  assert.equal(verified.calls.deals[0].deck, deck);
  assert.equal(verified.calls.deals[0].verified, true);
  const random = dealHarness({});
  assert.equal(await random.context.newGame('new'), true);
  assert.equal(random.calls.deals[0].deck, null);
  assert.equal(random.calls.deals[0].verified, false);
});

test('a worker error resolves every pending request', async () => {
  let worker;
  const errors = [];
  const context = {
    // keeps the worker that was made, so that the test can answer for it
    Worker: function () { worker = this; this.postMessage = () => {}; this.terminate = () => {}; },   // it never does any work
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} }, Blob: function () {},   // a made-up address for the worker's code
    KSolverFactory: function () {}, console: { error: (...args) => errors.push(args) },   // the solver isn't needed; keeps the errors
  };
  vm.runInNewContext(section('const Solver = (() => {', '\nconst WIN_BUDGET') + '\nglobalThis.solver = Solver;', context);
  const first = context.solver.run('winnable', [3, 10]), second = context.solver.run('hint', [{}, 10]);
  const failedWorker = worker;
  worker.onerror({ message: 'worker failed' });
  assert.equal(await first, null);
  assert.equal(await second, null);
  assert.equal(errors.length, 1);
  const retried = context.solver.run('winnable', [3, 10]);
  assert.notEqual(worker, failedWorker);
  worker.onmessage({ data: { id: 3, r: { deck: [1, 2, 3] } } });
  assert.equal((await retried).deck.length, 3);
});

test('startup does not create a random deal when a solved deal is required', () => {
  for (const required of [true, false]) {
    let dealt = 0;
    const context = {
      S: null, LS: { get: () => null }, wantsSolvedDeal: () => required, deal: () => { dealt++; },   // nothing is saved; is a solved deal needed?; counts the deals
      // these don't matter here, so they do nothing
      makeEls: () => {}, wire: () => {}, renderHelp: () => {}, applyTheme: () => {},
      setMult: () => {}, updateHud: () => {}, updateDailyTag: () => {}, sizeUp: () => {},
      startTimer: () => {}, Stars: { start: () => {} }, show: () => {}, setTimeout: () => {},
      prefetchWinnable: () => {}, settings: { mode: 3 },
    };
    vm.runInNewContext(section('// ---------- boot ----------', '// test hook for the automated test suite'), context);
    assert.equal(dealt, required ? 0 : 1);
  }
});

const hintSource = section('// ---------- hint ----------', 'function flashHint(h)');
// an empty table, for tests that only need a few cards
function state() {
  return {
    tab: [[], [], [], [], [], [], []], stock: [], waste: [], found: [[], [], [], []],
    up: Array(52).fill(true), mode: 1, verified: true, won: false,
  };
}
// showHint() on a given table, with a fake solver that gives these answers in order ('error' = it broke). finishPlan is what
// solvePlan() returns. -> { context, calls: solver runs, hints shown, dialogs, notes; set menuOpen to fake an open menu }
function hintHarness(game, responses, finishPlan = null) {
  const calls = { solver: 0, flashes: [], dialogs: [], callouts: [], menuOpen: false };
  const context = {
    S: game, settings: { winningHints: false }, undoStack: ['previous move'], finishing: false, drag: null, current: 'game',
    HINT_BUDGET: 60000, dealing: () => false, top: a => a[a.length - 1],   // no cards are being dealt; the playable card of a pile
    dialogOpen: () => calls.menuOpen, callout: t => calls.callouts.push(t),   // is a menu open?; keeps the notes shown
    // the pile card c is in, like the one in game.js
    locate: c => {
      for (let i = 0; i < game.tab.length; i++) {
        const j = game.tab[i].indexOf(c);
        if (j >= 0) return { pile: 'tab', i, j };
      }
      for (let i = 0; i < game.found.length; i++) {
        if (game.found[i].includes(c)) return { pile: 'found', i };
      }
      return { pile: 'waste', i: 0 };
    },
    // gives the next answer, and counts how often it's asked. The quick extra searches, which have a time limit, get nothing
    Solver: { run: async (_op, _args, timeoutMs) => {
      if (timeoutMs) return null;
      const result = responses[calls.solver++];
      return result === 'error' ? null : { path: result ?? null, wins: !!result };
    } },
    solvePlan: () => finishPlan, flashHint: h => calls.flashes.push(h),   // the auto-finish moves, or null; keeps the hints shown
    dialog: (...args) => calls.dialogs.push(args), closeDialog: () => {}, buzz: () => {},   // keeps the dialogs opened
    save: () => {}, setTimeout, clearTimeout, console,   // doesn't matter here
  };
  vm.runInNewContext(hintSource, context);
  return { context, calls };
}

test('with nothing useful left, the message only suggests what the player can do', async () => {
  for (const [verified, started, undo, tries] of [
    [false, true, true, 'Try Undo or New Game.'], [false, false, false, 'Try New Game.'],
    [true, true, true, 'Try Undo or Restart Deal.'], [true, true, false, 'Try Restart Deal.'], [true, false, false, 'Try New Game.'],
  ]) {
    const game = state();
    Object.assign(game, { verified, started }); game.tab[0] = [32, 5]; game.tab[1] = [45];
    const before = JSON.stringify(game), { context, calls } = hintHarness(game, [null]);
    context.undoStack = undo ? ['previous move'] : [];
    await context.showHint();
    assert.equal(calls.flashes.length, 0);
    assert.equal(calls.dialogs[0][0], 'No useful moves');
    assert.ok(calls.dialogs[0][1].endsWith(tries), calls.dialogs[0][1]);
    assert.equal(/The original deal was winnable/.test(calls.dialogs[0][1]), verified);
    assert.equal(JSON.stringify(game), before);
  }
});

test('a late hint leaves a menu the player has opened alone', async () => {
  for (const response of [null, [['tf', 0, 0]]]) {
    const game = state();
    game.tab[0] = [0];
    const { context, calls } = hintHarness(game, [response]), pending = context.showHint();
    calls.menuOpen = true;
    await pending;
    assert.equal(calls.dialogs.length + calls.flashes.length + calls.callouts.length, 0);
  }
});

test('solver errors are distinct from an unproved position', async () => {
  const { context, calls } = hintHarness(state(), ['error']);
  await context.showHint();
  assert.equal(calls.dialogs[0][0], 'Hint unavailable');
});

test('following a verified hint keeps its winning path, including stock draws', async () => {
  const game = state();
  game.mode = 3; game.stock = [0]; game.up[0] = false;
  const { context, calls } = hintHarness(game, [[['wf', 1, 0, 0]]]);
  await context.showHint();
  assert.equal(calls.flashes[0].stock, true);
  const card = game.stock.pop(); game.up[card] = true; game.waste.push(card);
  await context.showHint();
  assert.equal(calls.solver, 1);
  assert.equal(JSON.stringify(calls.flashes[1]), JSON.stringify({ cards: [0], found: 0 }));
});

test('following a foundation recovery hint keeps the verified path', async () => {
  const game = state();
  game.tab[1] = [18];
  game.found[3] = [39, 40, 41, 42, 43];
  const { context, calls } = hintHarness(game, [[['ft', 3, 43, 1], ['tf', 1, 43, false]]]);
  context.settings.winningHints = true;
  await context.showHint();
  assert.equal(JSON.stringify(calls.flashes[0]), JSON.stringify({ cards: [43], col: 1 }));
  game.tab[1].push(game.found[3].pop());
  await context.showHint();
  assert.equal(calls.solver, 1);
  assert.equal(JSON.stringify(calls.flashes[1]), JSON.stringify({ cards: [43], found: 3 }));
});

test('a changed position discards the old solver path', async () => {
  const game = state();
  game.tab[0] = [5]; game.tab[1] = [32];
  const { context, calls } = hintHarness(game, [[['tt', 0, 1, 1, false]], null]);
  await context.showHint();
  game.stock.push(10);
  await context.showHint();
  assert.equal(calls.solver, 2);
  assert.equal(calls.dialogs[0][0], 'No useful moves');
});

test('a complete auto-finish plan supplies a hint when the solver returns an empty path', async () => {
  const game = state();
  game.tab[0] = [0];
  const { context, calls } = hintHarness(game, [[]], [['tab', 0, 0]]);
  await context.showHint();
  assert.equal(JSON.stringify(calls.flashes[0]), JSON.stringify({ cards: [0], found: 0 }));
});

test('winning-path-only mode suppresses uncertain hints without claiming the position is unwinnable', async () => {
  const game = state();
  game.tab[0] = [0]; game.started = true;
  const { context, calls } = hintHarness(game, []);
  context.settings.winningHints = true;
  context.Solver.run = async () => ({ path: [['tf', 0, 0]], wins: false });   // a useful move, but no known win
  await context.showHint();
  assert.equal(calls.flashes.length, 0);
  assert.equal(calls.dialogs[0][0], 'No winning path found');
  assert.match(calls.dialogs[0][1], /Could not verify.*Undo or Restart Deal/);
  assert.equal(calls.callouts.length, 0);
});

test('winning-path-only mode offers only available recovery choices when no path is found', async () => {
  const game = state();
  game.verified = false; game.started = false;
  const { context, calls } = hintHarness(game, [null]);
  context.settings.winningHints = true; context.undoStack = [];
  await context.showHint();
  assert.equal(calls.dialogs[0][0], 'No winning path found');
  assert.match(calls.dialogs[0][1], /Try New Game/);
  assert.doesNotMatch(calls.dialogs[0][1], /Undo|Restart Deal|unwinnable/);
});

test('winning-path-only mode searches again instead of reusing a cached uncertain hint', async () => {
  const game = state();
  game.tab[0] = [0];
  const { context, calls } = hintHarness(game, []);
  // a win is only found the second time
  context.Solver.run = async () => {
    calls.solver++;
    return { path: [['tf', 0, 0]], wins: calls.solver > 1 };
  };
  await context.showHint();
  context.settings.winningHints = true;
  await context.showHint();
  assert.equal(calls.solver, 2);
  assert.equal(calls.flashes.length, 2);
  assert.equal(calls.dialogs.length, 0);
});

test('turning on winning-path-only mode while a hint is pending suppresses an uncertain result', async () => {
  const game = state();
  game.tab[0] = [0];
  const { context, calls } = hintHarness(game, []);
  let resolve;
  context.Solver.run = () => new Promise(r => { resolve = r; });   // answers when resolve() is called
  const pending = context.showHint();
  context.settings.winningHints = true;
  resolve({ path: [['tf', 0, 0]], wins: false });
  await pending;
  assert.equal(calls.flashes.length, 0);
  assert.equal(calls.dialogs[0][0], 'No winning path found');
});

test('winning-path-only mode preserves solver errors and complete auto-finish hints', async () => {
  const game = state();
  game.tab[0] = [0];
  const failed = hintHarness(game, ['error']);
  failed.context.settings.winningHints = true;
  await failed.context.showHint();
  assert.equal(failed.calls.dialogs[0][0], 'Hint unavailable');
  const finish = hintHarness(game, [[]], [['tab', 0, 0]]);
  finish.context.settings.winningHints = true;
  await finish.context.showHint();
  assert.equal(JSON.stringify(finish.calls.flashes[0]), JSON.stringify({ cards: [0], found: 0 }));
});

// the hint job from game.js's solver worker
const hintSearch = vm.runInNewContext(section('const ops = K => ({', '  function get() {') + 'ops', {})(solver).hint;
// Deals a game that can be played by following game.js's own hints through its own rules, checking each move on the way.
// -> { context, notes: callouts shown, follow: play one hint, finish: play them all, undo }
function hintPlayer(deck, mode, { verified = true, daily = null, budget = 60000, winningHints = false } = {}) {
  const layout = solver.layout(deck), game = state(), notes = [];
  Object.assign(game, { mode, verified, daily, deck, tab: layout.tab, stock: layout.stock, started: false, seed: 1, fan: 0, moves: 0 });
  game.up.fill(false); game.tab.forEach(t => { game.up[t[t.length - 1]] = true; });
  const context = {
    S: game, settings: { winningHints }, undoStack: [], finishing: false, drag: null, current: 'game',
    HINT_BUDGET: budget, DAILY_BUDGET: 100000, dealing: () => false, dialogOpen: () => false,   // nothing is in the way
    Solver: { run: async (_op, args) => hintSearch(args) },   // the real hint job
    flashHint: h => { context.hint = h; },   // keeps the hint shown
    dialog: (title, message) => { context.message = `${title}: ${message}`; },   // keeps what a dialog said, for the error message
    // these don't matter here, so they do nothing
    save: () => {}, updateHud: () => {}, render: () => {}, scoreMove: () => {}, setMult: () => {},
    // markStarted: notes the first move. The rest doesn't matter here
    markStarted: () => { context.S.started = true; }, sfx: () => {}, buzz: () => {}, afterMove: () => {}, checkAutoFinish: () => {},   // (the rest)
    callout: t => { if (!/complete!$/.test(t)) notes.push(t); }, flipGlint: () => {},   // keeps the notes, except when a suit is complete
    // these don't matter here, so they do nothing
    setTimeout, clearTimeout, console, closeDialog: () => {},
  };
  context.snap = () => JSON.stringify(context.S);   // a copy of the game, as game.js makes them
  vm.runInNewContext(
    section('const SUITS =', '// flavors:') + section('// ---------- rules ----------', 'function autoTarget(') +
      section('function undo()', 'function afterMove()') + section('function solvePlan()', 'let plan = null') +
      section('function locate(c)', 'let drag = null') + hintSource + '\nglobalThis.api = { legal, doMove, tapStock, locate, showHint, undo };', context
  );
  const { api } = context, won = () => context.S.found.every(f => f.length === 13);   // is every card on a foundation?
  // asks for a hint and plays it; false when there's none to play
  async function follow() {
    context.hint = null;
    await api.showHint();
    if (!context.hint) return false;
    if (context.hint.stock) { api.tapStock(); return true; }
    const src = api.locate(context.hint.cards[0]);
    const dst = context.hint.found != null ? { pile: 'found', i: context.hint.found } : { pile: 'tab', i: context.hint.col };
    assert.ok(api.legal(src, dst), 'Hint suggested an illegal move');
    api.doMove(src, dst);
    return true;
  }
  // follows hints to the end; true if that won. Fails if a board ever comes back, since that would be going in circles
  async function finish() {
    const seen = new Set();
    for (let steps = 0; !won(); steps++) {
      assert.ok(steps < 3000, 'Hints never ended');
      const g = context.S, key = JSON.stringify([g.tab, g.stock, g.waste, g.found, g.up]);
      assert.ok(!seen.has(key), 'Hints returned to an earlier board');
      seen.add(key);
      if (!await follow()) return false;
    }
    return true;
  }
  return { context, notes, follow, finish, undo: api.undo };
}
// the first `count` shuffles that pass a test, always the same ones
const seeds = (count, want) => { const out = []; for (let s = 1; out.length < count; s++) if (want(solver.seededDeck(s))) out.push(solver.seededDeck(s)); return out; };

test('verified hints recover the affected position and lead to a win', async () => {
  const position = {
    tab: [[25,37,23,35,8,46,19,31,4,29,15],[36,22,34,7,45,18],[32,5,30,3],[50],[33],[20,38,9,14,51],[24,10,2,44,16]],
    down: [0,0,0,0,0,4,4], stock: [], waste: [21,6,49,48,12,47,11,17],
    found: [2,1,3,5], mode: 3,
  };
  const result = hintSearch([position, 60000]);
  assert.equal(result.wins, true);
  assert.deepEqual(Array.from(result.path[0]), ['ft', 3, 43, 1]);
  const player = hintPlayer(solver.seededDeck(1), 3, { winningHints: true });
  const game = player.context.S;
  game.tab = position.tab;
  game.stock = position.stock;
  game.waste = position.waste;
  game.found = position.found.map((count, suit) => Array.from({ length: count }, (_, rank) => suit * 13 + rank));
  game.up.fill(true);
  game.tab.forEach((column, i) => column.slice(0, position.down[i]).forEach(card => { game.up[card] = false; }));
  game.fan = 1;
  game.moves = 54;
  assert.ok(await player.follow());
  assert.equal(game.found[3].length, 4);
  assert.equal(game.tab[1][game.tab[1].length - 1], 43);
  assert.ok(await player.finish(), player.context.message);
});

for (const mode of [1, 3]) {
  test(`hints lead a winnable Draw ${mode} deal to a win without repeating a board`, async () => {
    const player = hintPlayer(seeds(1, d => solver.solveDeck(d, mode, 60000))[0], mode);
    assert.ok(await player.finish(), player.context.message);
    assert.equal(player.notes.length, 0);
  });

  test(`winning-path-only hints lead a Draw ${mode} deal to a win`, async () => {
    const player = hintPlayer(seeds(1, d => solver.solveDeck(d, mode, 60000))[0], mode, { winningHints: true });
    assert.ok(await player.finish(), player.context.message);
    assert.equal(player.notes.length, 0);
  });

  // a tiny search budget makes "no known win" common, so the fallback moves do most of the work
  test(`hints on Draw ${mode} deals with no known win keep going without looping`, async () => {
    let wins = 0, moved = 0;
    const decks = seeds(40, d => !solver.solveDeck(d, mode, 300));
    for (const deck of decks) {
      const player = hintPlayer(deck, mode, { verified: false, budget: 300 });
      if (await player.finish()) wins++; else assert.match(player.context.message, /^No useful moves: It looks like/);
      if (player.context.S.moves) moved++;
      assert.ok(player.notes.every(t => t === 'No sure win from here'));
    }
    assert.ok(moved >= 38, `only ${moved}/40 deals got a first hint`);
    assert.ok(wins >= 4, `only ${wins}/40 ended in a win`);
  });

  test(`hints always win a Draw ${mode} Baby Mode deal, even one the solver can't prove`, async () => {
    for (const deck of seeds(8, d => solver.blindWin(d, mode) && !solver.solveDeck(d, mode, 3000))) {
      const player = hintPlayer(deck, mode, { budget: 3000 });
      assert.ok(await player.finish(), player.context.message);
      assert.equal(player.notes.length, 0);
    }
  });
}

test('daily deals get hints from the same search budget that proved them', async () => {
  const { deck } = solver.dailyDeck('2027-03-13', 1, 100000);
  assert.ok(!solver.solveDeck(deck, 1, 60000), 'this date should need more than the normal hint budget');
  const player = hintPlayer(deck, 1, { daily: '2027-03-13' });
  assert.ok(await player.finish(), player.context.message);
  assert.equal(player.notes.length, 0);
});

test('an uncertain hint says so once, and again after an undo', async () => {
  const player = hintPlayer(seeds(1, d => !solver.solveDeck(d, 3, 60000) && solver.nextMove(solver.start(d, 3)))[0], 3, { verified: false, budget: 300 });
  await player.follow(); await player.follow();
  assert.deepEqual(player.notes, ['No sure win from here']);
  player.undo(); await player.follow();
  assert.equal(player.notes.length, 2);
});

test('a restarted deal is marked, so Play keeps it', async () => {
  const { context } = dealHarness({ winnable: true });
  assert.equal(await context.newGame('restart'), true);
  assert.equal(context.S.restarted, true);
});

test('every recovery deal and suit variation wins through the game rules in both modes', async () => {
  const { context, math } = recoveryHarness([]);
  for (const kind of ['winnable', 'easy']) {
    for (let index = 0; index < 4; index++) {
      for (const red of [.1, .9]) for (const black of [.1, .9]) for (const colors of [.1, .9]) {
        const values = [(index + .1) / 4, red, black, colors];
        math.random = () => values.shift();   // gives these values in order
        const deck = context.api.recoveryDeal(kind);
        assert.equal(deck.length, 52);
        assert.equal(new Set(deck).size, 52);
        for (const mode of [1, 3]) {
          assert.ok(solver.solveDeck(deck, mode, 60000), `${kind} deal ${index}, draw ${mode}`);
          if (kind === 'easy') assert.ok(solver.blindWin(deck, mode), `Baby Mode deal ${index}, draw ${mode}`);
          const player = hintPlayer(deck, mode);
          assert.ok(await player.finish(), player.context.message);
        }
      }
    }
  }
});
