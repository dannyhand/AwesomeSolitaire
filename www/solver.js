// Klondike solver: proves a deal winnable (draw 1 or draw 3, unlimited passes through the deck).
// Deterministic (fixed node budget, no randomness), so the same deal gives the same answer on every device,
// which the daily deal relies on. Runs in a Web Worker in the game, and under node for testing.
//
// Card encoding matches game.js: c = suit * 13 + (rank - 1), suits d h s c (d and h are red).
// KSolverFactory's source is also used to start a Web Worker (game.js), so it must stay self-contained.
function KSolverFactory(root) {
  'use strict';
  const suit = c => (c / 13) | 0, rank = c => (c % 13) + 1, red = c => suit(c) < 2;

  // deal(deck) -> the layout game.js makes: tableau column j gets deck.pop() for rows 0..j, rest is the stock
  function layout(deck) {
    const d = deck.slice(), tab = [[], [], [], [], [], [], []];
    for (let i = 0; i < 7; i++) for (let j = i; j < 7; j++) tab[j].push(d.pop());
    return { tab, stock: d };
  }

  // solve({tab, down, stock, waste, found, mode}, budget) -> true (proved winnable) / false (not proved)
  //   tab: 7 arrays bottom->top; down: face-down count per column; stock: array, top = last; waste: bottom->top
  function solve(g, budget, wantPath) {
    const mode = g.mode === 3 ? 3 : 1;
    const found = (g.found || [0, 0, 0, 0]).slice();
    const cols = g.tab.map(t => t.slice()), down = g.down.slice();
    // talon: everything in draw order; waste is T[0..i-1] (top T[i-1]), stock is T[i..]
    const T = (g.waste || []).concat(g.stock.slice().reverse());
    let i = (g.waste || []).length;
    const seen = new Set();
    let nodes = 0;

    const canFound = c => found[suit(c)] === rank(c) - 1;
    const canOn = (c, t) => red(c) !== red(t) && rank(t) === rank(c) + 1;
    // safe to auto-play: aces/twos, or both opposite-colour foundations are high enough that nothing needs it
    const safe = c => {
      const r = rank(c); if (r <= 2) return true;
      const o = red(c) ? [2, 3] : [0, 1];
      return found[o[0]] >= r - 1 && found[o[1]] >= r - 1;
    };
    const key = () => {
      const cs = cols.map((t, k) => down[k] + ':' + t.join(',')).sort().join('|');
      return found.join(',') + '#' + cs + '#' + T.join(',') + '@' + i;
    };
    // talon positions reachable by drawing (with recycling): position p means waste top = T[p-1]
    const reach = () => {
      const out = new Set(), n = T.length; if (!n) return [];
      if (i > 0) out.add(i);
      for (let p = i; p < n;) { p = Math.min(p + mode, n); out.add(p); }
      for (let p = 0; p < n;) { p = Math.min(p + mode, n); out.add(p); }
      return [...out];
    };

    // apply / undo primitives (the search mutates one state in place)
    const undoLog = [];
    function autoplay() {
      let moved = 0, again = true;
      while (again) {
        again = false;
        for (let k = 0; k < 7; k++) {
          const t = cols[k];
          if (t.length > down[k] && canFound(t[t.length - 1]) && safe(t[t.length - 1])) {
            const c = t.pop(); found[suit(c)]++;
            let flip = false; if (t.length && down[k] === t.length) { down[k]--; flip = true; }
            undoLog.push(['tf', k, c, flip]); moved++; again = true;
          }
        }
      }
      return moved;
    }
    function undoTo(n) {
      while (undoLog.length > n) {
        const u = undoLog.pop();
        if (u[0] === 'tf') { const [, k, c, flip] = u; if (flip) down[k]++; cols[k].push(c); found[suit(c)]--; }
        else if (u[0] === 'tt') { const [, a, b, n2, flip] = u; if (flip) down[a]++; cols[a].push(...cols[b].splice(cols[b].length - n2)); }
        else if (u[0] === 'wf') { const [, p, oldI, c] = u; T.splice(p - 1, 0, c); i = oldI; found[suit(c)]--; }
        else if (u[0] === 'wt') { const [, p, oldI, b] = u; T.splice(p - 1, 0, cols[b].pop()); i = oldI; }
      }
    }
    const won = () => found[0] + found[1] + found[2] + found[3] === 52 || (down.every(d => d === 0) && T.length === 0);

    function moves() {
      const m = [];
      // 1. tableau -> foundation
      for (let k = 0; k < 7; k++) { const t = cols[k]; if (t.length > down[k] && canFound(t[t.length - 1])) m.push([0, 'tf', k]); }
      // 2. talon -> foundation
      for (const p of reach()) if (canFound(T[p - 1])) m.push([1, 'wf', p]);
      // 3. tableau -> tableau: whole face-up runs (reveals a card / empties a column), or partial runs that free a foundation card
      for (let a = 0; a < 7; a++) {
        const t = cols[a]; if (t.length === down[a]) continue;
        for (let j = down[a]; j < t.length; j++) {
          const c = t[j], whole = j === down[a];
          if (!whole && !canFound(t[j - 1])) continue;
          for (let b = 0; b < 7; b++) {
            if (b === a) continue;
            const u = cols[b];
            if (u.length ? canOn(c, u[u.length - 1]) : (rank(c) === 13 && !(whole && down[a] === 0))) {
              m.push([whole ? (down[a] ? 2 : 4) : 3, 'tt', a, b, t.length - j]);
              if (!u.length) break;                 // all empty columns are equivalent
            }
          }
        }
      }
      // 4. talon -> tableau
      for (const p of reach()) {
        const c = T[p - 1];
        for (let b = 0; b < 7; b++) {
          const u = cols[b];
          if (u.length ? canOn(c, u[u.length - 1]) : rank(c) === 13) { m.push([u.length ? 3 : 4, 'wt', p, b]); if (!u.length) break; }
        }
      }
      m.sort((x, y) => x[0] - y[0]);
      return m;
    }
    function apply(mv) {
      const t = mv[1];
      if (t === 'tf') {
        const k = mv[2], col = cols[k], c = col.pop(); found[suit(c)]++;
        let flip = false; if (col.length && down[k] === col.length) { down[k]--; flip = true; }
        undoLog.push(['tf', k, c, flip]);
      } else if (t === 'tt') {
        const [, , a, b, n] = mv; cols[b].push(...cols[a].splice(cols[a].length - n));
        let flip = false; if (cols[a].length && down[a] === cols[a].length) { down[a]--; flip = true; }
        undoLog.push(['tt', a, b, n, flip]);
      } else if (t === 'wf') {
        const p = mv[2], c = T[p - 1], oldI = i; T.splice(p - 1, 1); i = p - 1; found[suit(c)]++;
        undoLog.push(['wf', p, oldI, c]);
      } else if (t === 'wt') {
        const [, , p, b] = mv, c = T[p - 1], oldI = i; T.splice(p - 1, 1); i = p - 1; cols[b].push(c);
        undoLog.push(['wt', p, oldI, b]);
      }
    }

    // iterative DFS
    autoplay();
    if (won()) return wantPath ? undoLog.slice() : true;
    seen.add(key());
    const stack = [{ mark: undoLog.length, list: moves(), idx: 0 }];
    while (stack.length) {
      if (++nodes > budget) return false;
      const fr = stack[stack.length - 1];
      if (fr.idx >= fr.list.length) { stack.pop(); if (stack.length) undoTo(stack[stack.length - 1].child); continue; }
      const mv = fr.list[fr.idx++];
      fr.child = undoLog.length;
      apply(mv); autoplay();
      if (won()) return wantPath ? undoLog.slice() : true;
      const k = key();
      if (seen.has(k)) { undoTo(fr.child); continue; }
      seen.add(k);
      stack.push({ mark: undoLog.length, list: moves(), idx: 0 });
    }
    return false;
  }

  function solveDeck(deck, mode, budget, wantPath) {
    const { tab, stock } = layout(deck);
    return solve({ tab, down: tab.map(t => t.length - 1), stock, waste: [], found: [0, 0, 0, 0], mode }, budget, wantPath);
  }

  // small deterministic PRNG for seeded (daily) shuffles
  function mulberry32(a) {
    return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function seededDeck(seed) {
    const r = mulberry32(seed), d = Array.from({ length: 52 }, (_, k) => k);
    for (let k = 51; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [d[k], d[j]] = [d[j], d[k]]; }
    return d;
  }
  function hashStr(s) { let h = 2166136261; for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); } return h >>> 0; }
  // the daily deal: the first winnable seeded deck for this date and mode (same on every device)
  function dailyDeck(dateStr, mode, budget) {
    for (let n = 0; n < 500; n++) {
      const d = seededDeck(hashStr(`awesome-${dateStr}-d${mode}-${n}`));
      if (solveDeck(d, mode, budget)) return { deck: d, attempt: n };
    }
    return null;
  }

  // Baby Mode: can a simple player who never peeks at face-down cards win this deal? The player plays to the
  // foundations whenever it can, prefers moves that uncover a hidden card, puts kings into empty columns only
  // to free a hidden card, plays the waste onto the board, and otherwise draws (recycling the deck until a
  // whole pass changes nothing).
  function blindWin(deck, mode, log) {
    const L = log ? (...m) => log.push(m) : () => {};
    const { tab, stock } = layout(deck);
    const cols = tab.map(t => t.slice()), down = tab.map(t => t.length - 1), found = [0, 0, 0, 0];
    let st = stock.slice(), wa = [];
    const top = a => a[a.length - 1];
    const toF = c => found[suit(c)] === rank(c) - 1;
    const onto = (c, b) => { const u = cols[b]; return u.length ? (red(c) !== red(top(u)) && rank(top(u)) === rank(c) + 1) : rank(c) === 13; };
    const flip = k => { if (cols[k].length && down[k] >= cols[k].length) down[k] = cols[k].length - 1; };
    let idle = 0;
    for (let guard = 0; guard < 4000; guard++) {
      if (found.every(f => f === 13)) return true;
      if (down.every(d => d <= 0) && !st.length && !wa.length) return true;           // everything face-up: just finish
      let moved = false;
      // 1. anything to a foundation
      for (let k = 0; k < 7 && !moved; k++) if (cols[k].length > down[k] && toF(top(cols[k]))) { L('tf', k); found[suit(cols[k].pop())]++; flip(k); moved = true; }
      if (!moved && wa.length && toF(top(wa))) { L('wf'); found[suit(wa.pop())]++; moved = true; }
      // 2. move a whole face-up run off hidden cards (onto the column with the most hidden cards first)
      if (!moved) {
        const order = [0, 1, 2, 3, 4, 5, 6].filter(k => down[k] > 0 && cols[k].length > down[k]).sort((x, y) => down[y] - down[x]);
        for (const a of order) {
          const c = cols[a][down[a]];
          const b = [0, 1, 2, 3, 4, 5, 6].find(x => x !== a && cols[x].length && onto(c, x)) ?? (rank(c) === 13 ? [0, 1, 2, 3, 4, 5, 6].find(x => !cols[x].length) : undefined);
          if (b !== undefined) { L('tt', a, b, cols[a].length - down[a]); cols[b].push(...cols[a].splice(down[a])); flip(a); moved = true; break; }
        }
      }
      // 3. the waste card onto the board
      if (!moved && wa.length) {
        const c = top(wa), b = [0, 1, 2, 3, 4, 5, 6].find(x => cols[x].length && onto(c, x)) ?? (rank(c) === 13 ? [0, 1, 2, 3, 4, 5, 6].find(x => !cols[x].length) : undefined);
        if (b !== undefined) { L('wt', b); cols[b].push(wa.pop()); moved = true; }
      }
      if (moved) { idle = 0; continue; }
      // 4. draw / recycle; give up after a full pass with nothing to do
      if (st.length) { L('draw'); for (let k = 0; k < mode && st.length; k++) wa.push(st.pop()); }
      else if (wa.length) { if (++idle > 1) return false; L('recycle'); while (wa.length) st.push(wa.pop()); }
      else return false;
    }
    return false;
  }
  function easyDeck(mode, tries) {
    for (let n = 0; n < (tries || 3000); n++) {
      const d = seededDeck((Math.random() * 4294967296) >>> 0);
      if (blindWin(d, mode)) return d;
    }
    return null;
  }

  const api = { solve, solveDeck, layout, seededDeck, dailyDeck, hashStr, blindWin, easyDeck };
  root.KSolver = api;
  return api;
}
if (typeof module !== 'undefined') module.exports = KSolverFactory({}); else KSolverFactory(self);
