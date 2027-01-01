// Checks hints on many deals, for changes to www/solver.js or the hint code in www/game.js. Takes a few minutes.
// usage: node tools/claude/hint_check.js [deals per mode, default 60] [another copy of the repo, such as a worktree of main]
//
// It follows the hints on winnable deals to the end (they must win, with no illegal move and no board seen twice), times
// them, and makes sure that every daily deal of the coming year can be restarted with Winning-path hints only on. Given
// another copy, it also checks that both deal the same Baby Mode and daily deals.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '../..'), DEALS = +process.argv[2] || 60, OTHER = process.argv[3];
const K = require(path.join(ROOT, 'www/solver.js')), game = fs.readFileSync(path.join(ROOT, 'www/game.js'), 'utf8');
// the solver's search limits, as set in game.js
const [WIN, DAILY, HINT] = vm.runInNewContext(game.match(/^const WIN_BUDGET = .*$/m)[0] + '\n[WIN_BUDGET, DAILY_BUDGET, HINT_BUDGET]');
// the solver worker's own jobs, cut out of game.js
const first = game.indexOf('const ops = K => ({'), ops = vm.runInNewContext(game.slice(first, game.indexOf('\n  });', first) + 6) + '\nops', {})(K);
const suit = c => (c / 13) | 0, rank = c => c % 13 + 1, red = c => suit(c) < 2, top = t => t[t.length - 1];   // a card's suit, its rank, is it red?, and a pile's top card
// milliseconds, for timing
const now = () => Number(process.hrtime.bigint()) / 1e6;

// plays one move (solver.js lists the formats) on position g, and throws if the rules don't allow it
function play(g, u) {
  const bad = () => { throw Error('illegal hint: ' + JSON.stringify(u)); };   // stops the whole check
  // puts cards on column k, if the first of them fits there
  const toColumn = (cards, k) => { const c = cards[0], t = g.tab[k]; if (t.length ? red(c) === red(top(t)) || rank(top(t)) !== rank(c) + 1 : rank(c) !== 13) bad(); t.push(...cards); };
  // puts card c on its foundation, if it's the next one up
  const toFoundation = c => { if (g.found[suit(c)] !== rank(c) - 1) bad(); g.found[suit(c)]++; };
  // turns up column k's top card if it's hidden
  const flip = k => { if (g.tab[k].length && g.down[k] >= g.tab[k].length) g.down[k] = g.tab[k].length - 1; };
  if (u[0] === 'tf') { toFoundation(g.tab[u[1]].pop()); flip(u[1]); }
  else if (u[0] === 'tt') { if (g.tab[u[1]].length - u[3] < g.down[u[1]]) bad(); toColumn(g.tab[u[1]].splice(-u[3]), u[2]); flip(u[1]); }
  else if (u[0] === 'ft') { toColumn([u[1] * 13 + g.found[u[1]] - 1], u[3]); g.found[u[1]]--; }
  else if (u[0] === 'wf') toFoundation(g.waste.pop());
  else toColumn([g.waste.pop()], u[3]);
}
// draws from the deck, or turns it over
function draw(g) { if (g.stock.length) for (let i = 0; i < g.mode && g.stock.length; i++) g.waste.push(g.stock.pop()); else g.stock = g.waste.splice(0).reverse(); }
// is nothing hidden and the deck used up? The rest then plays itself
const won = g => g.down.every(d => d <= 0) && !g.stock.length && !g.waste.length;

let problems = 0;
for (const mode of [1, 3]) {
  let wins = 0, deals = 0, presses = 0; const times = [];
  for (let seed = 1; deals < DEALS; seed++) {
    const deck = K.seededDeck(seed * 31 + 7); let line = ops.dealPath([deck, mode, WIN]).path; if (!line) continue;
    deals++; const g = K.start(deck, mode), seen = new Set();
    while (!won(g)) {
      const board = JSON.stringify([g.tab, g.down, g.found, g.waste, g.stock]); if (seen.has(board)) { console.log(`seed ${seed}: the same board came back`); break; } seen.add(board); presses++;
      const t = now();   // the same two steps as showHint()
      if (!line.length) { const r = ops.hint([g, HINT, null, true]); if (!r.wins) { console.log(`seed ${seed}: lost the winning line`); break; } line = r.path; }
      if (line[0][0][0] === 'w' && line[0][1] !== g.waste.length) line = ops.hint([g, HINT, line]).path;
      times.push(now() - t);
      if (line[0][0][0] === 'w' && line[0][1] !== g.waste.length) draw(g); else play(g, line.shift());
    }
    if (won(g)) wins++;
  }
  times.sort((a, b) => a - b); problems += deals - wins;
  console.log(`Draw ${mode}: won ${wins} of ${deals} deals in ${presses} hints. Time per hint: 99% under ${times[Math.floor(times.length * .99)].toFixed(0)} ms, slowest ${top(times).toFixed(0)} ms (a phone is several times slower)`);
}
let days = 0, stuck = 0, different = 0; const other = OTHER && require(path.resolve(OTHER, 'www/solver.js'));
for (let n = 0; n < 365; n++) for (const mode of [1, 3]) {
  const date = new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), { deck } = K.dailyDeck(date, mode, DAILY) || {}; days++;
  if (deck && !ops.dealPath([deck, mode, DAILY]).path) stuck++;
  if (other && JSON.stringify((other.dailyDeck(date, mode, DAILY) || {}).deck) !== JSON.stringify(deck)) different++;
}
console.log(`Daily deals for a year: ${days}, can't be restarted: ${stuck}`); problems += stuck;
if (other) {
  for (let seed = 1; seed <= 10000; seed++) for (const mode of [1, 3]) if (K.blindWin(K.seededDeck(seed), mode) !== other.blindWin(other.seededDeck(seed), mode)) different++;
  console.log(`Deals that differ from the other copy: ${different}`); problems += different;
}
console.log(problems ? `${problems} PROBLEMS` : 'all good'); process.exitCode = problems ? 1 : 0;
