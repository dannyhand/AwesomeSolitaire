// Klondike solver (draw 1 or draw 3, unlimited passes through the deck): proves deals winnable, finds hints, and picks
// the daily and Baby Mode deals. Runs in a Web Worker in the game, and under node for testing.
//
// Only easyDeck() is random. Everything else counts steps instead of time and gives the same answer on every device,
// which the daily deal relies on: a change to solve(), seededDeck() or hashStr() can change which deal a date gets.
//
// Cards are numbered as in game.js: suit * 13 + rank - 1, suits d h s c (d and h are red).
// KSolverFactory's source is also copied into a Web Worker (game.js), so it must stay self-contained.
function KSolverFactory(root) {
  'use strict';
  const suit = c => (c / 13) | 0, rank = c => (c % 13) + 1, red = c => suit(c) < 2;   // 0-3, 1-13 (ace to king), diamonds or hearts?

  // the layout deal() in game.js makes: column j gets deck.pop() for rows 0..j, and the rest is the stock
  function layout(deck) {
    const d = deck.slice(), tab = [[], [], [], [], [], [], []];
    for (let i = 0; i < 7; i++) for (let j = i; j < 7; j++) tab[j].push(d.pop());
    return { tab, stock: d };
  }

  // Can this position be won? solve(g, budget) -> true (proved), or false (no win found within `budget` steps, though
  // there may be one). It's a depth-first search that sees every card, tries the most promising moves first and never
  // looks at the same position twice.
  //   g.tab: 7 columns, bottom -> top     g.down: how many cards are face-down in each     g.stock: top = last
  //   g.waste: bottom -> top              g.found: cards on each foundation                g.mode: draw 1 or 3
  // With wantPath, a win gives the list of moves instead of true:
  //   ['tf', column, card, flipped]       the column's top card to its foundation
  //   ['tt', from, to, count, flipped]    the last `count` cards of a column onto another
  //   ['wf', p, was, card]                a deck card to its foundation
  //   ['wt', p, was, column]              a deck card onto a column
  //   ['ft', foundation, card, column]    a foundation's top card back onto a column (only from recoveryPath())
  // p is the card's place among the deck cards still in play, counting in draw order from 1. Getting it to the top of the
  // waste (drawing, and turning the deck over if needed) is up to the player. flipped and was are only for undoing; moves
  // from blindPath() and nextMove() leave them out, along with the card of a 'wf'.
  function solve(g, budget, wantPath) {
    const mode = g.mode === 3 ? 3 : 1;
    const found = (g.found || [0, 0, 0, 0]).slice();
    const cols = g.tab.map(t => t.slice()), down = g.down.slice();
    // talon: everything in draw order; waste is T[0..i-1] (top T[i-1]), stock is T[i..]
    const T = (g.waste || []).concat(g.stock.slice().reverse());
    let i = (g.waste || []).length;
    const seen = new Set();
    let nodes = 0;

    const canFound = c => found[suit(c)] === rank(c) - 1;   // can c go on its foundation now?
    const canOn = (c, t) => red(c) !== red(t) && rank(t) === rank(c) + 1;   // can c go on card t?
    // safe to auto-play: aces/twos, or both opposite-colour foundations are high enough that nothing needs it
    const safe = c => {
      const r = rank(c); if (r <= 2) return true;
      const o = red(c) ? [2, 3] : [0, 1];
      return found[o[0]] >= r - 1 && found[o[1]] >= r - 1;
    };
    // the position as a string; columns are sorted, because swapping two of them changes nothing
    const key = () => {
      const cs = cols.map((t, k) => down[k] + ':' + t.join(',')).sort().join('|');
      return found.join(',') + '#' + cs + '#' + T.join(',') + '@' + i;
    };
    // the deck cards that can be reached by drawing, now or after turning the deck over: p means T[p-1] is on top
    const reach = () => {
      const out = new Set(), n = T.length; if (!n) return [];
      if (i > 0) out.add(i);
      for (let p = i; p < n;) { p = Math.min(p + mode, n); out.add(p); }
      for (let p = 0; p < n;) { p = Math.min(p + mode, n); out.add(p); }
      return [...out];
    };

    // apply / undo primitives (the search mutates one state in place)
    const undoLog = [];
    // plays every safe card to the foundations, until there are none left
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
    // takes moves back until the log is n long
    function undoTo(n) {
      while (undoLog.length > n) {
        const u = undoLog.pop();
        if (u[0] === 'tf') { const [, k, c, flip] = u; if (flip) down[k]++; cols[k].push(c); found[suit(c)]--; }
        else if (u[0] === 'tt') { const [, a, b, n2, flip] = u; if (flip) down[a]++; cols[a].push(...cols[b].splice(cols[b].length - n2)); }
        else if (u[0] === 'wf') { const [, p, oldI, c] = u; T.splice(p - 1, 0, c); i = oldI; found[suit(c)]--; }
        else if (u[0] === 'wt') { const [, p, oldI, b] = u; T.splice(p - 1, 0, cols[b].pop()); i = oldI; }
      }
    }
    // every card is on a foundation, or nothing is hidden and the deck is used up (the rest then plays itself)
    const won = () => found[0] + found[1] + found[2] + found[3] === 52 || (down.every(d => d === 0) && T.length === 0);

    // Every move worth trying from here, best first: [priority, kind, ...]. Moves that achieve nothing are left out.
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
    // plays a move from moves(), and logs how to take it back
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

  // the position at the start of a deal, as solve(), blindPath() and nextMove() take it
  function start(deck, mode) {
    const { tab, stock } = layout(deck);
    return { tab, down: tab.map(t => t.length - 1), stock, waste: [], found: [0, 0, 0, 0], mode };
  }
  function solveDeck(deck, mode, budget, wantPath) { return solve(start(deck, mode), budget, wantPath); }   // solve() for a fresh deal

  // a small random number generator: the same seed always gives the same numbers (0 to 1)
  function mulberry32(a) {
    return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  // the shuffle that belongs to a seed
  function seededDeck(seed) {
    const r = mulberry32(seed), d = Array.from({ length: 52 }, (_, k) => k);
    for (let k = 51; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [d[k], d[j]] = [d[j], d[k]]; }
    return d;
  }
  // turns text, such as a date, into a seed (32-bit FNV-1a)
  function hashStr(s) { let h = 2166136261; for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); } return h >>> 0; }
  // the daily deal: the first shuffle for this date and mode that solve() can win -> { deck, attempt }, or null
  function dailyDeck(dateStr, mode, budget) {
    for (let n = 0; n < 500; n++) {
      const d = seededDeck(hashStr(`awesome-${dateStr}-d${mode}-${n}`));
      if (solveDeck(d, mode, budget)) return { deck: d, attempt: n };
    }
    return null;
  }

  // Baby Mode: can a simple player who never peeks at face-down cards win from here? The player plays to the
  // foundations whenever it can, prefers moves that uncover a hidden card, plays the waste onto the board, and
  // otherwise draws (recycling the deck until a whole pass changes nothing). Kings go into empty columns only from
  // the waste, or to free a hidden card. -> its winning moves in solve()'s format, or null if it gets stuck
  function blindPath(g) {
    const cols = g.tab.map(t => t.slice()), down = g.down.slice(), found = g.found.slice(), path = [];
    const st = g.stock.slice(), wa = g.waste.slice();
    const top = a => a[a.length - 1];   // the playable card of a pile
    const toF = c => found[suit(c)] === rank(c) - 1;   // can c go on its foundation?
    // can c go on column b?
    const onto = (c, b) => { const u = cols[b]; return u.length ? (red(c) !== red(top(u)) && rank(top(u)) === rank(c) + 1) : rank(c) === 13; };
    const flip = k => { if (cols[k].length && down[k] >= cols[k].length) down[k] = cols[k].length - 1; };   // turns up column k's top card if it's hidden
    let idle = 0;
    for (let guard = 0; guard < 4000; guard++) {
      if (found.every(f => f === 13)) return path;
      if (down.every(d => d <= 0) && !st.length && !wa.length) return path;           // everything face-up: just finish
      let moved = false;
      // 1. anything to a foundation
      for (let k = 0; k < 7 && !moved; k++) if (cols[k].length > down[k] && toF(top(cols[k]))) { const c = cols[k].pop(); path.push(['tf', k, c]); found[suit(c)]++; flip(k); moved = true; }
      if (!moved && wa.length && toF(top(wa))) { path.push(['wf', wa.length]); found[suit(wa.pop())]++; moved = true; }
      // 2. move a whole face-up run off hidden cards (onto the column with the most hidden cards first)
      if (!moved) {
        const order = [0, 1, 2, 3, 4, 5, 6].filter(k => down[k] > 0 && cols[k].length > down[k]).sort((x, y) => down[y] - down[x]);
        for (const a of order) {
          const c = cols[a][down[a]];
          const b = [0, 1, 2, 3, 4, 5, 6].find(x => x !== a && cols[x].length && onto(c, x)) ?? (rank(c) === 13 ? [0, 1, 2, 3, 4, 5, 6].find(x => !cols[x].length) : undefined);
          if (b !== undefined) { path.push(['tt', a, b, cols[a].length - down[a]]); cols[b].push(...cols[a].splice(down[a])); flip(a); moved = true; break; }
        }
      }
      // 3. the waste card onto the board
      if (!moved && wa.length) {
        const c = top(wa), b = [0, 1, 2, 3, 4, 5, 6].find(x => cols[x].length && onto(c, x)) ?? (rank(c) === 13 ? [0, 1, 2, 3, 4, 5, 6].find(x => !cols[x].length) : undefined);
        if (b !== undefined) { path.push(['wt', wa.length, null, b]); cols[b].push(wa.pop()); moved = true; }
      }
      if (moved) { idle = 0; continue; }
      // 4. draw / recycle; give up after a full pass with nothing to do
      if (st.length) for (let k = 0; k < g.mode && st.length; k++) wa.push(st.pop());
      else if (wa.length) { if (++idle > 1) return null; while (wa.length) st.push(wa.pop()); }
      else return null;
    }
    return null;
  }
  // does that player win this deal? If so, it's one for Baby Mode
  const blindWin = (deck, mode) => !!blindPath(start(deck, mode));

  // For hints when solve() finds no win, since it never takes a card back off a foundation: tries each such move, sharing
  // the budget between them. -> that move and the winning line after it, in solve()'s format, or null.
  function recoveryPath(g, budget) {
    const candidates = [];
    for (let f = 0; f < 4; f++) {
      if (!g.found[f]) continue;
      const card = f * 13 + g.found[f] - 1;
      for (let col = 0; col < 7; col++) {
        const pile = g.tab[col], top = pile[pile.length - 1];
        if (pile.length ? red(card) !== red(top) && rank(top) === rank(card) + 1 : rank(card) === 13) {
          candidates.push([f, card, col]);
        }
      }
    }
    if (!candidates.length) return null;
    const perMoveBudget = Math.max(1, Math.floor(budget / candidates.length));
    for (const [f, card, col] of candidates) {
      const next = { ...g, tab: g.tab.map(t => t.slice()), found: g.found.slice() };
      next.found[f]--; next.tab[col].push(card);
      const path = blindPath(next) || solve(next, perMoveBudget, true);
      if (path) return [['ft', f, card, col], ...path];
    }
    return null;
  }

  // the columns, to loop over
  const COLS = [0, 1, 2, 3, 4, 5, 6];
  // columns that card c can move to from column `from`, or from the deck without it (kings: only the first empty one)
  function tableauSpots(tab, c, from) {
    if (rank(c) === 13) return COLS.filter(k => !tab[k].length).slice(0, 1);
    return COLS.filter(k => k !== from && tab[k].length &&
      red(c) !== red(tab[k][tab[k].length - 1]) && rank(tab[k][tab[k].length - 1]) === rank(c) + 1);
  }
  // every move that turns over a hidden card, in solve()'s format, starting with the column that hides the most
  function uncoverMoves(g) {
    const { tab, down } = g, moves = [];
    const hiding = COLS.filter(k => down[k]).sort((a, b) => down[b] - down[a]);
    for (const a of hiding) for (const b of tableauSpots(tab, tab[a][down[a]], a))
      moves.push(['tt', a, b, tab[a].length - down[a]]);
    return moves;
  }

  // The moves that can be made without drawing, in solve()'s format, for a hint to consider before "draw": cards to a
  // foundation, moves that turn over a hidden card, runs lifted off a card that can go to its foundation (only worth it
  // if that card goes next, which the hint job in game.js checks), then the waste card.
  function preferredMoves(g) {
    const { tab, down, found, waste } = g, moves = [];
    const toF = c => found[suit(c)] === rank(c) - 1;   // can c go on its foundation?
    for (const a of COLS)
      if (tab[a].length > down[a] && toF(tab[a][tab[a].length - 1]))
        moves.push(['tf', a, tab[a][tab[a].length - 1]]);
    moves.push(...uncoverMoves(g));
    for (const a of COLS) for (let j = down[a] + 1; j < tab[a].length; j++) {
      if (toF(tab[a][j - 1]))
        for (const b of tableauSpots(tab, tab[a][j], a)) moves.push(['tt', a, b, tab[a].length - j]);
    }
    if (waste.length) {
      const card = waste[waste.length - 1];
      if (toF(card)) moves.push(['wf', waste.length]);
      for (const b of tableauSpots(tab, card)) moves.push(['wt', waste.length, null, b]);
    }
    return moves;
  }

  // For hints when no win is known: the next useful move in solve()'s format, or null if a full pass through the
  // deck offers nothing. Every move here is progress that none of the others takes back, so following them one
  // after another never goes in circles.
  function nextMove(g) {
    const { tab, down, found } = g;
    const top = a => a[a.length - 1],                                     // the playable card of a pile
      king = c => rank(c) === 13,                                         // is c a king?
      toF = c => found[suit(c)] === rank(c) - 1;                          // can c go on its foundation?
    const fits = (c, t) => red(c) !== red(t) && rank(t) === rank(c) + 1;  // can c go on card t?
    // columns that card c can move to from column `from` (kings: the first empty one)
    const spots = (c, from) => tableauSpots(tab, c, from);
    // [position in draw order, card] for each deck card that can come up: the rest of this pass, then a fresh one
    const T = g.waste.concat(g.stock.slice().reverse()), at = new Set(g.waste.length ? [g.waste.length] : []);
    for (const from of [g.waste.length, 0]) for (let p = from; p < T.length;) at.add(p = Math.min(p + g.mode, T.length));
    const deck = [...at].map(p => [p, T[p - 1]]);
    const hiding = COLS.filter(k => down[k]).sort((a, b) => down[b] - down[a]);      // columns with hidden cards, most first
    let b;
    // 1. a column's top card to its foundation
    for (const a of COLS) if (tab[a].length && toF(top(tab[a]))) return ['tf', a, top(tab[a])];
    // 2. uncover a hidden card
    const uncover = uncoverMoves(g); if (uncover.length) return uncover[0];
    // 3. lift the end of a run off a card that can go to its foundation
    for (const a of COLS) for (let j = down[a] + 1; j < tab[a].length; j++)
      if (toF(tab[a][j - 1]) && (b = spots(tab[a][j], a)).length) return ['tt', a, b[0], tab[a].length - j];
    // 4. empty a column when a king is waiting for one
    if (hiding.some(a => king(tab[a][down[a]])) || deck.some(d => king(d[1])))
      for (const a of COLS) if (tab[a].length && !down[a] && !king(tab[a][0]) && (b = spots(tab[a][0], a)).length) return ['tt', a, b[0], tab[a].length];
    // 5. a deck card that lets a hidden card be uncovered next, else the first one that can be played at all
    for (const [p, c] of deck) for (b of spots(c)) if (hiding.some(a => a !== b && fits(tab[a][down[a]], c))) return ['wt', p, null, b];
    for (const [p, c] of deck) if (toF(c)) return ['wf', p]; else if ((b = spots(c)).length) return ['wt', p, null, b[0]];
    return null;
  }
  // a random Baby Mode deal (about 1 shuffle in 9 will do in Draw 1, 1 in 50 in Draw 3), or null if none turns up
  function easyDeck(mode, tries) {
    for (let n = 0; n < (tries || 3000); n++) {
      const d = seededDeck((Math.random() * 4294967296) >>> 0);
      if (blindWin(d, mode)) return d;
    }
    return null;
  }

  const api = { solve, solveDeck, layout, start, seededDeck, dailyDeck, hashStr, blindPath, blindWin, recoveryPath, uncoverMoves, preferredMoves, nextMove, easyDeck };
  root.KSolver = api;
  return api;
}
if (typeof module !== 'undefined') module.exports = KSolverFactory({}); else KSolverFactory(self);
