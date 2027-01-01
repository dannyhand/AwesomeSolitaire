// Tests for hints, saved winning routes and Return to verified position. Run with: node --test tests/hints.test.js
// game.js can't be loaded without a page, so these cut the parts they need out of its source and run them with stand-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const solver = require('../www/solver.js');

const source = fs.readFileSync(path.join(__dirname, '../www/game.js'), 'utf8');
const start = source.indexOf('// ---------- hint ----------');
const end = source.indexOf('function flashHint(h)', start);
assert.ok(start >= 0 && end > start);
const hintSource = source.slice(start, end);

// an empty table, for tests that only need a few cards
function state() {
  return {
    tab: [[], [], [], [], [], [], []], stock: [], waste: [], found: [[], [], [], []],
    up: Array(52).fill(true), mode: 1, verified: true, won: false,
  };
}

// The hint code on a given table, with a fake solver that gives these answers in order ('error' = it broke). finishPlan is
// what solvePlan() returns. -> { context, calls: solver runs, hints shown, dialogs, notes; set menuOpen to fake an open menu }
function harness(game, responses, finishPlan = null) {
  const calls = { solver: 0, flashes: [], dialogs: [], callouts: [], menuOpen: false };
  const context = {
    S: game, settings: { winningHints: false }, undoStack: ['previous move'], finishing: false, drag: null, current: 'game', HINT_BUDGET: 40000,
    dealing: () => false, dialogOpen: () => calls.menuOpen,   // no cards are being dealt; is a menu open?
    callout: message => calls.callouts.push(message),   // keeps the notes shown
    top: a => a[a.length - 1],   // the playable card of a pile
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
    // gives the next answer, and counts how often it's asked
    Solver: { run: async () => {
      const result = responses[calls.solver++];
      return result === 'error' ? null : { path: result ?? null, wins: !!result };
    } },
    solvePlan: () => finishPlan,   // the auto-finish moves, or null
    flashHint: h => calls.flashes.push(h),   // keeps the hints shown
    dialog: (...args) => calls.dialogs.push(args),   // keeps the dialogs opened
    // these don't matter here, so they do nothing
    closeDialog: () => {}, save: () => {}, setTimeout, clearTimeout, console,
    buzz: () => {},
  };
  vm.runInNewContext(hintSource, context);
  return { context, calls };
}

test('a position with no useful move offers available recovery options', async () => {
  const game = state();
  game.started = true;
  game.tab[0] = [32, 5];
  game.tab[1] = [45];
  const before = JSON.stringify(game);
  const { context, calls } = harness(game, [null]);

  await context.showHint();

  assert.equal(calls.flashes.length, 0);
  assert.equal(calls.dialogs[0][0], 'No useful moves');
  assert.match(calls.dialogs[0][1], /original deal was winnable/);
  assert.match(calls.dialogs[0][1], /Undo or Restart Deal/);
  assert.equal(JSON.stringify(game), before);
});

test('an unverified deal is not described as a verified win', async () => {
  const game = state();
  game.verified = false;
  const { context, calls } = harness(game, [null]);

  await context.showHint();

  assert.doesNotMatch(calls.dialogs[0][1], /original deal was winnable/);
  assert.match(calls.dialogs[0][1], /looks like/);
});

test('a saved game without undo history offers restarting instead', async () => {
  const game = state();
  game.started = true;
  const { context, calls } = harness(game, [null]);
  context.undoStack = [];

  await context.showHint();

  assert.match(calls.dialogs[0][1], /Try Restart Deal/);
  assert.doesNotMatch(calls.dialogs[0][1], /Undo/);
});

test('a solver failure is reported separately from an unproved position', async () => {
  const { context, calls } = harness(state(), ['error']);

  await context.showHint();

  assert.equal(calls.dialogs[0][0], 'Hint unavailable');
  assert.match(calls.dialogs[0][1], /solver could not run/);
});

test('a result for a changed position is ignored', async () => {
  const game = state(), { context, calls } = harness(game, []);
  let resolve;
  context.Solver.run = () => new Promise(r => { resolve = r; });   // answers when resolve() is called
  const pending = context.showHint();
  game.tab[0].push(0);
  resolve({ path: [['tf', 0, 0, false]] });
  await pending;

  assert.equal(calls.flashes.length, 0);
  assert.equal(calls.dialogs.length, 0);
});

test('a late hint does not replace an open menu', async () => {
  const game = state(), { context, calls } = harness(game, [[['tf', 0, 0]]]);
  game.tab[0] = [0];
  const pending = context.showHint();
  calls.menuOpen = true;
  await pending;
  assert.equal(calls.flashes.length + calls.dialogs.length + calls.callouts.length, 0);
});

test('a useful move without a known win is labeled uncertain once', async () => {
  const game = state();
  game.seed = 123;
  game.tab[0] = [0];
  const { context, calls } = harness(game, []);
  context.Solver.run = async () => ({ path: [['tf', 0, 0]], wins: false });   // a useful move, but no known win
  await context.showHint();
  await context.showHint();
  assert.equal(calls.flashes.length, 2);
  assert.deepEqual(calls.callouts, ['No sure win from here']);
  assert.equal(calls.dialogs.length, 0);
});

test('following an uncertain hint searches again for the next move', async () => {
  const game = state();
  game.tab[0] = [0]; game.tab[1] = [13];
  const { context, calls } = harness(game, []);
  // a different move each time, never a known win
  context.Solver.run = async () => ({
    path: [calls.solver++ === 0 ? ['tf', 0, 0] : ['tf', 1, 13]], wins: false,
  });

  await context.showHint();
  game.found[0].push(game.tab[0].pop());
  await context.showHint();

  assert.equal(calls.solver, 2);
  assert.equal(JSON.stringify(calls.flashes[1]), JSON.stringify({ cards: [13], found: 1 }));
  assert.equal(calls.dialogs.length, 0);
});

test('following a verified hint continues the same winning path', async () => {
  const game = state();
  game.tab[0] = [5];
  game.tab[1] = [32];
  game.found[0] = [0, 1, 2, 3, 4];
  const { context, calls } = harness(game, [
    [['tt', 0, 1, 1, false], ['tf', 1, 5, false]],
    [['tt', 1, 0, 1, false]],
  ]);

  await context.showHint();
  assert.equal(JSON.stringify(calls.flashes[0]), JSON.stringify({ cards: [5], col: 1 }));
  game.tab[1].push(game.tab[0].pop());
  await context.showHint();

  assert.equal(calls.solver, 1);
  assert.equal(JSON.stringify(calls.flashes[1]), JSON.stringify({ cards: [5], found: 0 }));
});

test('a solver path remains valid across draws before its waste move', async () => {
  const game = state();
  game.mode = 3;
  game.stock = [0];
  game.up[0] = false;
  const { context, calls } = harness(game, [[['wf', 1, 0, 0]]]);

  await context.showHint();
  assert.equal(calls.flashes[0].stock, true);
  const searches = calls.solver;
  const card = game.stock.pop();
  game.up[card] = true;
  game.waste.push(card);
  await context.showHint();

  assert.equal(calls.solver, searches);
  assert.equal(JSON.stringify(calls.flashes[1]), JSON.stringify({ cards: [0], found: 0 }));
});

test('a cached winning path checks the newly visible waste before drawing again', async () => {
  const game = state();
  game.waste = [6];
  game.stock = [1, 2];
  const original = [['wf', 3, 0, 1]];
  const { context, calls } = harness(game, []);
  // asked about the new waste card (args[2] is the known route): play it; otherwise the route itself
  context.Solver.run = async (_op, args) => {
    calls.solver++;
    return { path: args[2] ? [['wt', 2, null, 4]] : original, wins: true };
  };
  await context.showHint();
  assert.equal(calls.flashes[0].stock, true);
  game.waste.push(game.stock.pop());
  await context.showHint();
  assert.equal(calls.solver, 2);
  assert.equal(JSON.stringify(calls.flashes[1]), JSON.stringify({ cards: [2], col: 4 }));
});

test('a stalled optional waste search does not block the saved winning path', async () => {
  const game = state();
  game.waste = [6];
  game.stock = [1, 2];
  const { context, calls } = harness(game, []);
  context.Solver.run = async () => ({ path: [['wf', 3, 0, 1]], wins: true });   // a winning route
  await context.showHint();
  game.waste.push(game.stock.pop());
  context.Solver.run = () => new Promise(() => {});   // never answers
  context.setTimeout = callback => { callback(); return 1; };   // the time limit is up right away
  context.console = { warn: () => {} };   // keeps the warning about it out of the output
  await context.showHint();
  assert.equal(calls.flashes[1].stock, true);
});

test('a foundation recovery move keeps the remaining verified hint path', async () => {
  const game = state();
  game.tab[1] = [18];
  game.found[3] = [39, 40, 41, 42, 43];
  const { context, calls } = harness(game, [
    [['ft', 3, 43, 1], ['tf', 1, 43, false]],
  ]);
  context.settings.winningHints = true;

  await context.showHint();
  assert.equal(JSON.stringify(calls.flashes[0]), JSON.stringify({ cards: [43], col: 1 }));
  game.tab[1].push(game.found[3].pop());
  await context.showHint();

  assert.equal(calls.solver, 1);
  assert.equal(JSON.stringify(calls.flashes[1]), JSON.stringify({ cards: [43], found: 3 }));
});

test('a different move discards the old solver path', async () => {
  const game = state();
  game.tab[0] = [5];
  game.tab[1] = [32];
  const { context, calls } = harness(game, [
    [['tt', 0, 1, 1, false]],
    null,
  ]);

  await context.showHint();
  game.stock.push(10);
  await context.showHint();

  assert.equal(calls.solver, 2);
  assert.equal(calls.dialogs[0][0], 'No useful moves');
});

test('a tapped hinted card uses the highlighted destination only while the board matches', () => {
  const game = state();
  game.tab[0] = [6]; game.tab[1] = [33]; game.tab[2] = [46];
  const context = { S: game };
  vm.runInNewContext(
    sourceSection('const SUITS =', '// flavors:') +
    sourceSection('// ---------- rules ----------', 'function undo()') +
    'const hintLayoutKey = g => JSON.stringify([g.tab, g.waste, g.stock, g.found, g.up, g.mode]);' +
    '\nglobalThis.api = { autoTarget, hintLayoutKey };',
    context
  );
  const src = { pile: 'tab', i: 0, j: 0 };
  game.hintPlan = { key: context.api.hintLayoutKey(game), hint: { cards: [6], col: 2 } };
  assert.equal(context.api.autoTarget(src).i, 2);
  game.stock.push(10);
  assert.equal(context.api.autoTarget(src).i, 1);
});

test('a verified checkpoint survives reload and can be restored beyond the undo limit', async () => {
  const game = state(); game.tab[0] = [0];
  const { context } = harness(game, [[['tf', 0, 0]]]);
  await context.showHint();
  game.tab[0].pop(); game.found[0].push(0); game.started = true;
  const reloaded = JSON.parse(JSON.stringify(game));
  const restored = harness(reloaded, []).context;
  Object.assign(restored, {
    undoStack: Array(300).fill('earlier'),
    snap: () => JSON.stringify(restored.S),   // a copy of the game, as game.js makes them
    // these don't matter here, so they do nothing
    setMult: () => {}, sfx: () => {}, updateHud: () => {}, render: () => {},
    updateDailyTag: () => {}, checkAutoFinish: () => {},
  });
  assert.equal(restored.canReturnToVerified(), true);
  restored.returnToVerified();
  assert.deepEqual(Array.from(restored.S.tab[0]), [0]);
  assert.equal(restored.S.found[0].length, 0);
  assert.equal(restored.S.started, true);
  assert.equal(restored.undoStack.length, 300);
  assert.equal(restored.canReturnToVerified(), false);
  assert.ok(restored.S.hintPlan.path.length);
});

test('returning to the verified deal keeps it marked as a Debug Win or restarted game', () => {
  for (const flag of ['debug', 'restarted']) {
    const game = state(); game.tab[0] = [0];
    const { context } = harness(game, []);
    Object.assign(context, { snap: () => JSON.stringify(context.S), setMult: () => {}, sfx: () => {}, updateHud: () => {},   // snap copies the game
      render: () => {}, updateDailyTag: () => {}, checkAutoFinish: () => {} });   // the rest does nothing
    context.rememberVerified();                   // deal() saves the position first...
    game[flag] = true;                            // ...and newGame() sets these afterwards
    game.found[0].push(game.tab[0].pop());
    context.returnToVerified();
    assert.deepEqual(Array.from(context.S.tab[0]), [0]);
    assert.equal(context.S[flag], true);
    assert.equal(context.S[flag === 'debug' ? 'restarted' : 'debug'], undefined);
  }
});

test('a corrupt verified checkpoint reports failure without changing the game', () => {
  const game = state(); game.verifiedCheckpoint = { key: 'other', game: '{' };
  const { context, calls } = harness(game, []);
  context.console = { error: () => {} };   // keeps the error it logs out of the output
  const before = JSON.stringify(game);
  context.returnToVerified();
  assert.equal(JSON.stringify(game), before);
  assert.equal(calls.dialogs[0][0], 'Recovery unavailable');
});

test('a complete auto-finish plan supplies a hint when the solver returns an empty path', async () => {
  const game = state();
  game.tab[0] = [0];
  const { context, calls } = harness(game, [[]], [['tab', 0, 0]]);

  await context.showHint();

  assert.equal(JSON.stringify(calls.flashes[0]), JSON.stringify({ cards: [0], found: 0 }));
  assert.equal(calls.dialogs.length, 0);
});

test('winning-path-only mode suppresses uncertain hints without claiming the position is unwinnable', async () => {
  const game = state();
  game.tab[0] = [0]; game.started = true;
  const { context, calls } = harness(game, []);
  context.settings.winningHints = true;
  context.Solver.run = async () => ({ path: [['tf', 0, 0]], wins: false });   // a useful move, but no known win
  await context.showHint();
  assert.equal(calls.flashes.length, 0);
  assert.equal(calls.dialogs[0][0], 'No winning path found');
  assert.match(calls.dialogs[0][1], /Could not verify.*Undo or Restart Deal/);
  assert.equal(calls.callouts.length, 0);
});

test('winning-path-only mode offers available recovery choices when no path is found', async () => {
  const game = state();
  game.verified = false; game.started = false;
  const { context, calls } = harness(game, [null]);
  context.settings.winningHints = true; context.undoStack = [];
  await context.showHint();
  assert.equal(calls.dialogs[0][0], 'No winning path found');
  assert.match(calls.dialogs[0][1], /Try New Game/);
  assert.doesNotMatch(calls.dialogs[0][1], /Undo|Restart Deal|unwinnable/);
});

test('winning-path-only mode searches again instead of reusing a cached uncertain hint', async () => {
  const game = state();
  game.tab[0] = [0];
  const { context, calls } = harness(game, []);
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
  const { context, calls } = harness(game, []);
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
  const failed = harness(game, ['error']);
  failed.context.settings.winningHints = true;
  await failed.context.showHint();
  assert.equal(failed.calls.dialogs[0][0], 'Hint unavailable');
  const finish = harness(game, [[]], [['tab', 0, 0]]);
  finish.context.settings.winningHints = true;
  await finish.context.showHint();
  assert.equal(JSON.stringify(finish.calls.flashes[0]), JSON.stringify({ cards: [0], found: 0 }));
});

// the part of game.js from one piece of text up to another; fails if either has been renamed
function sourceSection(start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}

test('a game storage failure is logged and warns the player without repeated callouts', () => {
  const notes = [], errors = [];
  let blocked = true;
  const context = {
    S: state(), callout: note => notes.push(note), console: { error: (...args) => errors.push(args) },   // both are kept
    localStorage: { setItem: () => { if (blocked) throw new Error('Storage blocked'); } },   // fails while `blocked` is set
  };
  vm.runInNewContext(
    sourceSection('const LS = {', '// saved settings') +
    sourceSection('let saveWarning = false;', '// the first move') +
    '\nglobalThis.saveGame = save;',
    context
  );
  context.saveGame();
  context.saveGame();
  assert.deepEqual(notes, ['Could not save your game']);
  assert.equal(errors.length, 2);
  blocked = false;
  context.saveGame();
  blocked = true;
  context.saveGame();
  assert.equal(notes.length, 2);
});

const hintOps = vm.runInNewContext(sourceSection('const ops = K => ({', '  function get() {') + 'ops', {});
const hintSearch = hintOps(solver).hint;

test('preferred visible waste candidates include every non-equivalent tableau destination', () => {
  const position = { tab: [[33], [46], [], [], [], [], []], down: [0, 0, 0, 0, 0, 0, 0],
    waste: [6], stock: [], found: [0, 0, 0, 0], mode: 1 };
  const wasteMoves = solver.preferredMoves(position).filter(move => move[0] === 'wt');
  assert.deepEqual(wasteMoves.map(move => move[3]), [0, 1]);
});

test('a later visible waste destination is used when the first has no verified continuation', () => {
  const game = { tab: [[33], [46], [], [], [], [], []], down: [0, 0, 0, 0, 0, 0, 0],
    waste: [6], stock: [0], found: [0, 0, 0, 0], mode: 1 };
  const fake = {
    preferredMoves: solver.preferredMoves, blindPath: () => null,   // the real moves to consider; no easy win
    solve: after => after.tab[1].includes(6) ? [['tf', 1, 6]] : null,   // only the second column wins
    recoveryPath: () => null, nextMove: () => null,   // no other way to win
  };
  const result = hintOps(fake).hint([game, 60000, [['wf', 2, 0, 0]]]);
  assert.deepEqual(Array.from(result.path[0]), ['wt', 1, null, 1]);
});

test('a partial run is only preferred when its continuation moves the freed card to foundation', () => {
  const game = { tab: [[0, 32], [7], [], [], [], [], []], down: [0, 0, 0, 0, 0, 0, 0],
    waste: [], stock: [1], found: [0, 0, 0, 0], mode: 1 };
  const original = [['wf', 1, 0, 1]], candidate = ['tt', 0, 1, 1];
  const fake = {
    preferredMoves: () => [candidate], blindPath: () => null,   // the one move to consider; no easy win
    solve: () => [['tt', 1, 0, 1]], recoveryPath: () => null, nextMove: () => null,   // wins, but not with the freed card's move
  };
  assert.equal(hintOps(fake).hint([game, 60000, original]).path, original);
  // now the freed card goes up first. Also checks that no hidden card was counted as uncovered
  fake.solve = after => {
    assert.equal(after.down[0], 0);
    return [['tf', 0, 0]];
  };
  assert.equal(hintOps(fake).hint([game, 60000, original]).path[0], candidate);
});

test('a visible waste move does not replace a proven path without a proven continuation', () => {
  const original = [['wf', 2, 1, 0]];
  const fake = {
    blindPath: () => null,   // no easy win
    solve: () => false,   // no win found
    recoveryPath: () => null,   // nor by taking a card back
    preferredMoves: () => [['wt', 1, null, 0]],   // the waste card could be played
    nextMove: () => ['wt', 1, null, 0],   // (the same move)
  };
  const game = { tab: [[46], [], [], [], [], [], []], down: [0, 0, 0, 0, 0, 0, 0],
    waste: [6], stock: [0], found: [0, 0, 0, 0], mode: 1 };
  const result = hintOps(fake).hint([game, 60000, original]);
  assert.equal(result.path, original);
  assert.equal(result.wins, true);
  assert.deepEqual(game.waste, [6]);
});

test('a later uncovering move is preferred if the first cannot be verified', () => {
  const original = [['wf', 3, 0, 14]];
  const fake = {
    blindPath: () => null,   // no easy win
    solve: position => position.tab[0].includes(50) ? [['tf', 0, 0]] : false,   // only wins once card 50 is on column 0
    recoveryPath: () => { throw new Error('Preferred moves must not rely on undoing the move'); },   // mustn't be used
    preferredMoves: () => [['tt', 5, 4, 1], ['tt', 2, 0, 1]],   // the second one leads to that win
    nextMove: () => ['tt', 5, 4, 1],   // (the first one)
  };
  const game = {
    tab: [[12], [35], [45, 50], [9], [11], [39, 36], [30]],
    down: [0, 0, 1, 0, 0, 1, 0], waste: [], stock: [14], found: [0, 1, 0, 0], mode: 1,
  };
  const before = JSON.stringify(game);
  const result = hintOps(fake).hint([game, 60000, original]);
  assert.equal(JSON.stringify(result.path[0]), JSON.stringify(['tt', 2, 0, 1]));
  assert.equal(result.wins, true);
  assert.equal(JSON.stringify(game), before);
});

// a real position that can only be won by taking a card back off a foundation
function foundationRecoveryPosition() {
  return {
    tab: [[25,37,23,35,8,46,19,31,4,29,15],[36,22,34,7,45,18],[32,5,30,3],[50],[33],[20,38,9,14,51],[24,10,2,44,16]],
    down: [0,0,0,0,0,4,4], stock: [], waste: [21,6,49,48,12,47,11,17],
    found: [2,1,3,5], mode: 3,
  };
}

test('a winnable position can require moving a foundation card back', () => {
  const result = hintSearch([foundationRecoveryPosition(), 60000]);
  assert.equal(result.wins, true);
  assert.deepEqual(Array.from(result.path[0]), ['ft', 3, 43, 1]);
});

for (const mode of [1, 3]) {
  test(`Draw ${mode} can suggest a useful move without claiming a known win`, () => {
    let result;
    for (let seed = 1; seed <= 100 && !result; seed++) {
      const position = solver.start(solver.seededDeck(seed), mode);
      const candidate = hintSearch([position, 300]);
      if (!candidate.wins && candidate.path) result = candidate;
    }
    assert.ok(result, 'No uncertain position with a useful move was found');
    assert.equal(result.wins, false);
    assert.equal(result.path.length, 1);
  });
}

// Plays game.js's own hints through its own rules until the game is won. Fails on an illegal move, a missing hint, or a board
// that comes back. firstHint: what the first hint has to be.
async function followVerifiedHints(game, firstHint) {
  const context = {
    S: game, settings: { winningHints: true }, undoStack: [], finishing: false, drag: null, current: 'game',
    HINT_BUDGET: 60000, dealing: () => false, dialogOpen: () => false,   // nothing is in the way
    Solver: { run: async (_op, args) => hintSearch(args) },   // the real hint job
    flashHint: h => { context.hint = h; },   // keeps the hint shown
    dialog: (title, message) => { context.failure = `${title}: ${message}`; },   // keeps what a dialog said, for the error message
    // these don't matter here, so they do nothing
    save: () => {}, updateHud: () => {}, render: () => {}, scoreMove: () => {},
    markStarted: () => {}, sfx: () => {}, buzz: () => {}, afterMove: () => {},
    callout: () => {}, flipGlint: () => {}, setTimeout: () => {}, clearTimeout: () => {}, closeDialog: () => {}, console,
  };
  context.snap = () => JSON.stringify(context.S);   // a copy of the game, as game.js makes them
  vm.runInNewContext(
    sourceSection('const SUITS =', '// flavors:') +
    sourceSection('// ---------- rules ----------', 'function autoTarget(') +
    sourceSection('function solvePlan()', 'let plan = null') +
    sourceSection('function locate(c)', 'let drag = null') +
    hintSource + '\nglobalThis.api = { legal, doMove, tapStock, locate, showHint };',
    context
  );
  const seen = new Set();
  for (let steps = 0; game.found.reduce((n, f) => n + f.length, 0) < 52; steps++) {
    assert.ok(steps < 3000, 'Hints did not lead to a win');
    const key = JSON.stringify([game.tab, game.stock, game.waste, game.found, game.up]);
    assert.ok(!seen.has(key), 'Hints returned to an earlier board');
    seen.add(key);
    context.hint = null;
    await context.api.showHint();
    assert.ok(context.hint, context.failure || 'No hint');
    if (steps === 0 && firstHint) {
      assert.equal(JSON.stringify(context.hint), JSON.stringify(firstHint));
    }
    if (context.hint.stock) {
      context.api.tapStock();
    } else {
      const src = context.api.locate(context.hint.cards[0]);
      const dst = context.hint.found != null
        ? { pile: 'found', i: context.hint.found }
        : { pile: 'tab', i: context.hint.col };
      assert.ok(context.api.legal(src, dst), 'Hint suggested an illegal move');
      context.api.doMove(src, dst);
    }
  }
}

for (const mode of [1, 3]) {
  test(`verified hints lead a Draw ${mode} deal to a win without repeating a board`, async () => {
    let deck;
    for (let seed = 1; seed <= 50 && !deck; seed++) {
      const candidate = solver.seededDeck(seed);
      if (solver.solveDeck(candidate, mode, 60000)) deck = candidate;
    }
    assert.ok(deck, 'No verified test deal found');
    const layout = solver.layout(deck), game = state();
    game.mode = mode;
    game.tab = layout.tab;
    game.stock = layout.stock;
    game.up.fill(false);
    game.tab.forEach(t => { game.up[t[t.length - 1]] = true; });
    game.fan = 0;
    game.moves = 0;
    await followVerifiedHints(game);
  });
}

for (const mode of [1, 3]) {
  test(`preferred hints complete several verified Draw ${mode} deals without cycling`, async () => {
    let tested = 0;
    for (let seed = 1; seed <= 80 && tested < 6; seed++) {
      const deck = solver.seededDeck(seed);
      const path = solver.blindPath(solver.start(deck, mode)) || solver.solveDeck(deck, mode, 60000, true);
      if (!path || !path.length) continue;
      const layout = solver.layout(deck), game = state();
      game.mode = mode; game.tab = layout.tab; game.stock = layout.stock;
      game.up.fill(false);
      game.tab.forEach(column => { game.up[column[column.length - 1]] = true; });
      game.fan = 0; game.moves = 0;
      game.hintPlan = { key: JSON.stringify([game.tab, game.waste, game.stock, game.found, game.up, game.mode]),
        next: null, path, stock: false, unsure: false };
      await followVerifiedHints(game);
      tested++;
    }
    assert.equal(tested, 6);
  });
}

test('verified hints finish the affected game after a foundation recovery', async () => {
  const position = foundationRecoveryPosition(), game = state();
  game.tab = position.tab;
  game.stock = position.stock;
  game.waste = position.waste;
  game.found = position.found.map((count, suit) => Array.from({ length: count }, (_, rank) => suit * 13 + rank));
  game.mode = position.mode;
  game.tab.forEach((column, i) => column.slice(0, position.down[i]).forEach(card => { game.up[card] = false; }));
  game.fan = game.waste.length ? 1 : 0;
  game.moves = 54;
  await followVerifiedHints(game, { cards: [43], col: 1 });
});

test('verified hints play the visible 7 on the 8 and finish the reported deal', async () => {
  const game = state();
  game.tab = [[29], [8, 11], [45, 43, 23], [50, 49, 22, 9], [4, 25, 33, 2, 46],
    [28, 5, 38, 7, 39, 31], [1, 13, 48, 24, 41, 19, 18]];
  game.stock = [32, 14, 44, 0, 20, 12, 3, 16, 51, 26, 35, 34, 15, 21, 42, 37, 27, 30, 40, 10];
  game.waste = [47, 17, 36, 6];
  game.up.fill(false);
  game.tab.forEach(column => { game.up[column[column.length - 1]] = true; });
  game.waste.forEach(card => { game.up[card] = true; });
  game.fan = 1;
  game.moves = 4;
  await followVerifiedHints(game, { cards: [6], col: 4 });
});

test('a saved winning path prefers the reported jack move that uncovers a card', async () => {
  const game = state();
  game.tab = [[12], [21, 35], [26, 45, 50], [37, 15, 2, 9], [33, 27, 22, 11],
    [31, 32, 20, 46, 39, 36], [29, 24, 44, 25, 43, 3, 30]];
  game.stock = [42, 5, 51, 6, 7, 19, 1, 28, 18, 40, 10, 4, 17, 23, 48, 47, 49, 34, 0, 38, 41, 14, 16, 8];
  game.found[1] = [13];
  game.up.fill(false);
  game.up[13] = true;
  game.tab.forEach(column => { game.up[column[column.length - 1]] = true; });
  game.fan = 0;
  game.moves = 1;
  const position = {
    tab: game.tab.map(column => column.slice()), down: game.tab.map(column => column.length - 1),
    stock: game.stock.slice(), waste: [], found: [0, 1, 0, 0], mode: 1,
  };
  const path = solver.solve(position, 60000, true);
  assert.equal(path[0][0], 'wf');
  game.hintPlan = { key: JSON.stringify([game.tab, game.waste, game.stock, game.found, game.up, game.mode]),
    next: null, path, stock: false, unsure: false };
  await followVerifiedHints(game, { cards: [36], col: 4 });
});

for (const mode of [1, 3]) {
  test(`new Draw ${mode} deals survive reloads and solver failure while following hints to a win`, async () => {
    let tested = 0;
    for (let seed = 1; seed <= 100 && tested < 16; seed++) {
      const deck = solver.seededDeck(seed);
      if (!solver.solveDeck(deck, mode, 60000)) continue;
      tested++;
      let saved = null, pathRequests = 0;
      // a freshly opened game with this saved state, whose solver can only find a new deal's route
      const createContext = savedState => {
        const context = {
          S: savedState, settings: { mode, winnable: true, winningHints: true, baby: false },
          dealPending: false, undoStack: [], finishing: false, drag: null, current: 'game',
          WIN_BUDGET: 60000, HINT_BUDGET: 60000, DAILY_BUDGET: 100000,
          takeDeal: async () => deck, dealing: () => false, dialogOpen: () => false,   // deals this test's cards; nothing is in the way
          // only answers when a new deal asks for its winning route, and counts that; hints get nothing, as if it broke
          Solver: { run: async (op, args) => {
            if (op === 'dealPath') { pathRequests++; return hintOps(solver).dealPath(args); }
            return null;
          } },
          flashHint: hint => { context.hint = hint; },   // keeps the hint shown
          dialog: (title, message) => { context.failure = `${title}: ${message}`; },   // keeps what a dialog said, for the error message
          save: () => { saved = JSON.stringify(context.S); },   // keeps the saved game, to open again
          // these don't matter here, so they do nothing
          stopFx: () => {}, setMult: () => {}, shownScore: 0, calloutQ: [],
          wantsSolvedDeal: () => false, prefetchWinnable: () => {},   // so that no deals are looked for in the background
          // these don't matter here, so they do nothing
          updateDailyTag: () => {}, updateHud: () => {}, render: () => {}, scoreMove: () => {},
          markStarted: () => {}, sfx: () => {}, buzz: () => {}, afterMove: () => {},
          callout: () => {}, flipGlint: () => {}, setTimeout: () => 1, clearTimeout: () => {},   // nothing that waits ever runs
          // these don't matter here, so they do nothing
          closeDialog: () => {}, console: { warn: () => {}, error: () => {} },
        };
        context.snap = () => JSON.stringify(context.S);   // a copy of the game, as game.js makes them
        vm.runInNewContext(
          sourceSection('const SUITS =', '// flavors:') +
          sourceSection('async function newGame(kind)', 'const snap =') +
          sourceSection('// ---------- rules ----------', 'function autoTarget(') +
          sourceSection('function solvePlan()', 'let plan = null') +
          sourceSection('function locate(c)', 'let drag = null') +
          hintSource + '\nglobalThis.api = { newGame, legal, doMove, tapStock, locate, showHint };',
          context
        );
        return context;
      };
      let play = createContext(null);
      assert.equal(await play.api.newGame('new'), true);
      assert.ok(play.S.hintPlan?.path.length, 'New deal must save its winning route');
      const seen = new Set();
      for (let steps = 0; play.S.found.reduce((n, pile) => n + pile.length, 0) < 52; steps++) {
        assert.ok(steps < 3000, 'Hints did not lead to a win');
        const key = JSON.stringify([play.S.tab, play.S.stock, play.S.waste, play.S.found, play.S.up]);
        assert.ok(!seen.has(key), 'Hints returned to an earlier board');
        seen.add(key);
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
        play = createContext(JSON.parse(saved));
      }
      assert.equal(pathRequests, 1, 'The saved route must not need to be rediscovered');
    }
    assert.equal(tested, 16);
  });
}
