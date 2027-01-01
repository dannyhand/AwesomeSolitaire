// Tests for solved deals and the winning routes saved with them. Run with: node --test tests/winnable-deals.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const solver = require('../www/solver.js');

const source = fs.readFileSync(path.join(__dirname, '../www/game.js'), 'utf8');

// the part of game.js from one piece of text up to another; fails if either has been renamed
function section(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Missing source section: ${start}`);
  return source.slice(first, last);
}

// newGame() with a game already on the table and everything around it faked. options: settings, result (the deck every kind
// of deal gets), pathResult (the solver's answer). -> { context, calls: deals and dialogs, previous: the game on the table }
function gameContext(options = {}) {
  const previous = { deck: [8, 9], mode: 3, started: true };
  const calls = { deals: [], dialogs: [] };
  const context = {
    settings: { mode: 3, winnable: true, baby: false, ...options.settings },
    S: previous,
    dealPending: false,
    setTimeout: () => 1,   // nothing that waits ever runs
    clearTimeout: () => {},   // doesn't matter here
    takeDeal: async () => options.result ?? null,   // every new deal is `result`
    dailyDeck: async () => options.result ?? null,   // (the same)
    todayStr: () => '2026-12-26',   // the date is fixed
    // notes the deal and puts a new game on the table
    deal: (deck, daily, mode, verified, winningPath) => {
      calls.deals.push({ deck, daily, mode, verified, winningPath });
      context.S = { mode, started: false };
    },
    WIN_BUDGET: 60000, DAILY_BUDGET: 100000,
    Solver: { run: async () => options.pathResult ?? null },   // answers `pathResult`
    console: { error: () => {} },   // keeps errors out of the output
    dialog: (...args) => calls.dialogs.push(args),   // keeps the dialogs opened
    // these don't matter here, so they do nothing
    closeDialog: () => {},
    saveSettings: () => {},
    renderSettings: () => {},
    updateDailyTag: () => {},
    save: () => {},
    callout: () => {},
  };
  vm.runInNewContext(section('async function newGame(kind)', '\nfunction deal(deckIn'), context);
  return { context, calls, previous };
}

// the deal-picking code with a fake solver that gives these answers in order, then null
// -> { context.api, math (to control random picks), calls to the solver, warnings }
function recoveryContext(responses) {
  const calls = [], warnings = [];
  const math = Object.create(Math);
  const cache = new Map();
  const context = {
    Math: math, WIN_BUDGET: 60000, DAILY_BUDGET: 100000,
    settings: { winnable: true, winningHints: true, baby: false },
    window: { KSolver: solver },
    // LS: saved data that only lasts for this test
    LS: { get: (key, fallback) => cache.has(key) ? cache.get(key) : fallback, set: (key, value) => cache.set(key, value) },   // read; write
    Solver: { run: async (...args) => { calls.push(args); return responses.shift() ?? null; } },   // notes what it was asked and gives the next answer
    console: { warn: (...args) => warnings.push(args) },   // keeps the warnings
  };
  vm.runInNewContext(
    section('const recoveryDeals = {', '\nlet dealPending = false;') +
      '\nglobalThis.api = { recoveryDeal, takeDeal, prefetchDeal, prefetchWinnable, dailyDeck };',
    context
  );
  return { context, math, calls, warnings };
}

test('an exhausted search retries and uses the next verified result without an alert', async () => {
  const deck = [1, 2, 3];
  const { context, calls, warnings } = recoveryContext([{ deck: null }, { deck }]);
  assert.equal(await context.api.takeDeal('winnable', 3), deck);
  assert.equal(calls.length, 3); // includes the next background prefetch
  assert.equal(warnings.length, 0);
});

test('a deal can defer prefetch until its winning path is retained', async () => {
  const deck = [1, 2, 3];
  const { context, calls } = recoveryContext([{ deck }]);
  assert.equal(await context.api.takeDeal('winnable', 3, true), deck);
  assert.equal(calls.length, 1);
});

test('winning-path-only play does not queue background deals ahead of hints', () => {
  const { context, calls } = recoveryContext([{ deck: [1, 2, 3] }]);
  context.api.prefetchWinnable(3);
  assert.equal(calls.length, 0);
  context.settings.winningHints = false;
  context.api.prefetchWinnable(3);
  assert.equal(calls.length, 1);
});

test('exhausted or failed solver requests recover with a verified deal', async () => {
  for (const [kind, responses, expectedCalls] of [
    ['winnable', [{ deck: null }, { deck: null }], 2],
    ['winnable', [null], 1],
    ['easy', [null], 1],
  ]) {
    const { context, calls, warnings } = recoveryContext(responses);
    const deck = await context.api.takeDeal(kind, 3);
    assert.equal(calls.length, expectedCalls);
    assert.equal(warnings.length, 1);
    assert.equal(new Set(deck).size, 52);
    assert.ok(solver.solveDeck(deck, 3, 60000));
    if (kind === 'easy') assert.ok(solver.blindWin(deck, 3));
  }
});

test('a solver failure deals a verified recovery hand without showing an error', async () => {
  const game = gameContext();
  const recovery = recoveryContext([null]);
  game.context.takeDeal = recovery.context.api.takeDeal;
  assert.equal(await game.context.newGame('new'), true);
  assert.equal(game.calls.dialogs.length, 0);
  assert.equal(game.calls.deals[0].verified, true);
  assert.ok(solver.solveDeck(game.calls.deals[0].deck, 3, 60000));
});

test('recovery pauses background prefetch until another deal is requested', async () => {
  const deck = [1, 2, 3], responses = [null, { deck }];
  const { context, calls } = recoveryContext(responses);
  await context.api.takeDeal('winnable', 3);
  context.api.prefetchDeal('winnable', 3);
  assert.equal(calls.length, 1);
  assert.equal(await context.api.takeDeal('winnable', 3), deck);
  assert.equal(calls.length, 3);
});

test('daily solver errors are retried and a successful daily deal is cached', async () => {
  const deck = [1, 2, 3], { context, calls } = recoveryContext([null, { result: { deck } }]);
  assert.equal(await context.api.dailyDeck('2026-12-27', 3), deck);
  assert.equal(await context.api.dailyDeck('2026-12-27', 3), deck);
  assert.equal(calls.length, 2);
});

test('an exhausted daily search uses the same verified recovery deal across devices', async () => {
  for (const mode of [1, 3]) {
    const first = recoveryContext([{ result: null }]), second = recoveryContext([{ result: null }]);
    const a = await first.context.api.dailyDeck('2026-12-27', mode);
    const b = await second.context.api.dailyDeck('2026-12-27', mode);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.ok(solver.solveDeck(a, mode, 60000));
    assert.equal(first.warnings.length, 1);
  }
});

test('persistent daily solver errors are not mistaken for an exhausted search', async () => {
  const { context, calls } = recoveryContext([null, null]);
  assert.equal(await context.api.dailyDeck('2026-12-27', 3), null);
  assert.equal(calls.length, 2);
});

test('every recovery deal and suit variation wins through the game rules in both modes', async () => {
  const { context, math } = recoveryContext([]);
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
          const layout = solver.layout(deck);
          const game = {
            tab: layout.tab, stock: layout.stock, waste: [], found: [[], [], [], []],
            up: Array(52).fill(false), mode, verified: true, won: false, fan: 0, moves: 0,
          };
          game.tab.forEach(t => { game.up[t[t.length - 1]] = true; });
          const play = {
            S: game, settings: { winningHints: true }, undoStack: [], finishing: false, drag: null, current: 'game',
            HINT_BUDGET: 60000, dealing: () => false, dialogOpen: () => false,   // nothing is in the way
            // the real solver, without the hint job's other checks
            Solver: { run: async (_op, [g, budget]) => ({ path: solver.solve(g, budget, true) || null, wins: true }) },
            flashHint: h => { play.hint = h; },   // keeps the hint shown
            dialog: (title, message) => { play.failure = `${title}: ${message}`; },   // keeps what a dialog said, for the error message
            // these don't matter here, so they do nothing
            save: () => {}, updateHud: () => {}, render: () => {}, scoreMove: () => {},
            markStarted: () => {}, sfx: () => {}, buzz: () => {}, afterMove: () => {},
            callout: () => {}, flipGlint: () => {}, setTimeout: () => {}, clearTimeout: () => {}, closeDialog: () => {}, console,
          };
          play.snap = () => JSON.stringify(play.S);   // a copy of the game, as game.js makes them
          vm.runInNewContext(
            section('const SUITS =', '// flavors:') +
              section('// ---------- rules ----------', 'function autoTarget(') +
              section('function solvePlan()', 'let plan = null') +
              section('function locate(c)', 'let drag = null') +
              section('// ---------- hint ----------', 'function flashHint(h)') +
              '\nglobalThis.api = { legal, doMove, tapStock, locate, showHint };',
            play
          );
          const seen = new Set();
          for (let steps = 0; game.found.reduce((n, f) => n + f.length, 0) < 52; steps++) {
            assert.ok(steps < 3000, 'Hints did not lead to a win');
            const key = JSON.stringify([game.tab, game.stock, game.waste, game.found, game.up]);
            assert.ok(!seen.has(key), 'Hints returned to an earlier board');
            seen.add(key); play.hint = null;
            await play.api.showHint();
            assert.ok(play.hint, play.failure || 'No hint');
            if (play.hint.stock) play.api.tapStock();
            else {
              const src = play.api.locate(play.hint.cards[0]);
              const dst = play.hint.found != null
                ? { pile: 'found', i: play.hint.found } : { pile: 'tab', i: play.hint.col };
              assert.ok(play.api.legal(src, dst), 'Hint suggested an illegal move');
              play.api.doMove(src, dst);
            }
          }
        }
      }
    }
  }
});

test('failed winnable deals preserve the current game and show an error', async () => {
  for (const [kind, settings] of [
    ['new', { winnable: true }],
    ['new', { winnable: false, baby: true }],
    ['daily', { winnable: false }],
  ]) {
    const { context, calls, previous } = gameContext({ settings });
    assert.equal(await context.newGame(kind), false);
    assert.equal(context.S, previous);
    assert.equal(calls.deals.length, 0);
    assert.equal(calls.dialogs.length, 1);
    assert.equal(context.dealPending, false);
  }
});

test('changing the setting during a failed request cannot substitute a random deal', async () => {
  const { context, calls, previous } = gameContext();
  let resolve;
  context.takeDeal = () => new Promise(r => { resolve = r; });   // answers when resolve() is called
  const pending = context.newGame('new');
  context.settings.winnable = false;
  resolve(null);
  assert.equal(await pending, false);
  assert.equal(context.S, previous);
  assert.equal(calls.deals.length, 0);
});

test('successful verified deals and ordinary random deals still start', async () => {
  const deck = [1, 2, 3];
  const verified = gameContext({ result: deck });
  assert.equal(await verified.context.newGame('new'), true);
  assert.equal(verified.calls.deals[0].deck, deck);
  assert.equal(verified.calls.deals[0].verified, true);
  assert.equal(verified.calls.dialogs.length, 0);

  const random = gameContext({ settings: { winnable: false } });
  assert.equal(await random.context.newGame('new'), true);
  assert.equal(random.calls.deals[0].deck, null);
  assert.equal(random.calls.deals[0].verified, false);
});

test('a new deal with both settings retains a winning path before replacing the game', async () => {
  const deck = [1, 2, 3], path = [['tf', 0, 0]];
  const { context, calls } = gameContext({ result: deck, pathResult: { path }, settings: { winningHints: true } });
  let request;
  context.Solver.run = async (...args) => { request = args; return { path }; };   // keeps what it's asked and answers with the route
  assert.equal(await context.newGame('new'), true);
  assert.equal(request[0], 'dealPath');
  assert.equal(request[1][0], deck);
  assert.equal(calls.deals[0].winningPath, path);
});

test('a new deal with both settings preserves the current game if its path cannot be retained', async () => {
  const { context, calls, previous } = gameContext({ result: [1, 2, 3], settings: { winningHints: true } });
  assert.equal(await context.newGame('new'), false);
  assert.equal(context.S, previous);
  assert.equal(calls.deals.length, 0);
  assert.equal(calls.dialogs[0][0], 'Unable to deal');
});

test('restarting a verified deal reuses its initial route without a solver request', async () => {
  const { context, calls, previous } = gameContext({ settings: { winningHints: true } });
  const path = [['tf', 0, 0]];
  previous.verified = true;
  previous.initialHintPath = path;
  context.Solver.run = () => { throw new Error('The saved route should be reused'); };   // mustn't be used
  assert.equal(await context.newGame('restart'), true);
  assert.equal(calls.deals[0].winningPath, path);
  assert.deepEqual(Array.from(calls.deals[0].deck), previous.deck);
});

test('restarting an older verified deal preserves the current game if its route cannot be found', async () => {
  const { context, calls, previous } = gameContext({ settings: { winningHints: true } });
  previous.verified = true;
  assert.equal(await context.newGame('restart'), false);
  assert.equal(context.S, previous);
  assert.equal(calls.dialogs[0][0], 'Unable to deal');
});

test('a hard daily deal can be restarted with winning-path hints on', async () => {
  const date = '2027-03-13', deck = solver.dailyDeck(date, 1, 100000).deck;   // the usual budget can't find this one's win
  const { context, calls } = gameContext({ settings: { mode: 1, winningHints: true } });
  Object.assign(context.S, { deck, daily: date, mode: 1, verified: true });
  // finds the route like the real solver's dealPath job
  context.Solver.run = async (op, [cards, mode, budget]) => {
    assert.equal(op, 'dealPath');
    return { path: solver.blindPath(solver.start(cards, mode)) || solver.solveDeck(cards, mode, budget, true) || null };
  };
  assert.equal(await context.newGame('restart'), true);
  assert.equal(calls.dialogs.length, 0);
  assert.equal(calls.deals[0].daily, date);
  assert.ok(calls.deals[0].winningPath.length);
});

test('a solver worker failure resolves all waiting requests', async () => {
  let worker;
  const errors = [];
  const context = {
    // keeps the worker that was made, so that the test can answer for it
    Worker: function () { worker = this; this.postMessage = () => {}; this.terminate = () => {}; },   // it never does any work
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} },   // a made-up address for the worker's code
    // the solver and its code aren't needed
    Blob: function () {},
    KSolverFactory: function () {},
    console: { error: (...args) => errors.push(args) },   // keeps the errors
  };
  vm.runInNewContext(
    section('const Solver = (() => {', '\nconst WIN_BUDGET') + '\nglobalThis.solver = Solver;',
    context
  );
  const first = context.solver.run('winnable', [3, 10]);
  const second = context.solver.run('hint', [{}, 10]);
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

test('an optional preference timeout terminates its worker without disrupting the main solver', async () => {
  const workers = [];
  const context = {
    // keeps every worker that is made, and notes when one is stopped
    Worker: function () {
      workers.push(this); this.postMessage = () => {};   // never does any work
      this.terminate = () => { this.terminated = true; };   // notes that it's stopped
    },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} },   // a made-up address for the worker's code
    // the solver and its code aren't needed
    Blob: function () {}, KSolverFactory: function () {}, console, setTimeout, clearTimeout,
  };
  vm.runInNewContext(section('const Solver = (() => {', '\nconst WIN_BUDGET') + '\nglobalThis.solver = Solver;', context);
  const required = context.solver.run('dealPath', []);
  const optional = context.solver.run('hint', [], 10);
  assert.equal(await optional, null);
  assert.equal(workers[1].terminated, true);
  assert.notEqual(workers[0].terminated, true);
  workers[0].onmessage({ data: { id: 1, r: { path: [['tf', 0, 0]] } } });
  assert.equal((await required).path.length, 1);
});

test('startup does not create a random deal when a verified deal is required', () => {
  for (const required of [true, false]) {
    let dealt = 0;
    const context = {
      S: null,
      LS: { get: () => null },   // nothing is saved
      wantsSolvedDeal: () => required,   // is a solved deal needed?
      deal: () => { dealt++; },   // counts the deals
      // these don't matter here, so they do nothing
      makeEls: () => {}, wire: () => {}, renderHelp: () => {}, applyTheme: () => {},
      setMult: () => {}, updateHud: () => {}, updateDailyTag: () => {}, sizeUp: () => {},
      startTimer: () => {}, Stars: { start: () => {} }, show: () => {}, setTimeout: () => {},
      prefetchWinnable: () => {}, settings: { mode: 3, winnable: required },
    };
    vm.runInNewContext(section('// ---------- boot ----------', '// test hook for the automated test suite'), context);
    assert.equal(dealt, required ? 0 : 1);
  }
});
