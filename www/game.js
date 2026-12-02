(() => {
'use strict';

// ---------- sprite map (2x coords in the 1024 card sheets) ----------
const SPR = {"10s":[712,384],"jd":[0,512],"qh":[89,768],"6s":[356,384],"2d":[0,0],"8h":[534,256],"kh":[178,768],"ac":[267,640],"6d":[356,0],"3c":[89,128],"qc":[89,640],"jh":[0,768],"10h":[712,256],"2h":[0,256],"7c":[445,128],"kc":[178,640],"5s":[267,384],"7h":[445,256],"6h":[356,256],"9s":[623,384],"jc":[0,640],"2c":[0,128],"5d":[267,0],"9d":[623,0],"6c":[356,128],"as":[267,896],"4s":[178,384],"3s":[89,384],"deckholder":[890,0],"5h":[267,256],"qs":[89,896],"back":[801,0],"8s":[534,384],"ks":[178,896],"10d":[712,0],"4d":[178,0],"ph_ah":[356,768],"8d":[534,0],"5c":[267,128],"js":[0,896],"ph_ad":[356,512],"2s":[0,384],"ph_as":[356,896],"4h":[178,256],"9c":[623,128],"ad":[267,512],"7s":[445,384],"3d":[89,0],"ph_ac":[356,640],"9h":[623,256],"10c":[712,128],"qd":[89,512],"kd":[178,512],"7d":[445,0],"4c":[178,128],"ah":[267,768],"3h":[89,256],"8c":[534,128]};
const SUITS = ['d', 'h', 's', 'c'];            // foundation order matches the faded-ace placeholders
const RANKS = ['a','2','3','4','5','6','7','8','9','10','j','q','k'];
const suitOf = c => Math.floor(c / 13);
const rankOf = c => (c % 13) + 1;
const isRed = c => suitOf(c) < 2;
const sprName = c => RANKS[c % 13] + SUITS[suitOf(c)];

// flavors: the original three, then ones made from your own pictures (tools/add_flavor.py). Those have a
// portrait background picture that simply fills the screen.
const FLAVORS = ['awesome', 'lofi', 'mundane', 'aurora', 'depths'];
const COVER_BG = new Set(['aurora', 'depths']);
// Picture flavors share Awesome's card sheet; only their card-back picture is stored (img/back-<id>.jpg) and
// painted into the sheet when the flavor loads, the same way a Custom Card Back is.
const SHEET_OF = { aurora: 'awesome', depths: 'awesome' };
const BACK_ART = { aurora: 'back-aurora.jpg', depths: 'back-depths.jpg' };

const CW = 44, CH = 64;                          // logical card size (original 1x points)
const colX = i => 3 + i * 45;

// ---------- persistence ----------
const LS = {
  get(k, d) { try { const v = localStorage.getItem('aws.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('aws.' + k, JSON.stringify(v)); } catch (e) {} }
};
// new players start on Draw 3; anyone with saved settings keeps their choice
const settings = Object.assign({ flavor: 'awesome', mode: 3, autofinish: false, lefty: false, hires: true, sound: true, haptics: true, winnable: false, baby: false, stars: true }, LS.get('settings', {}));
if (!FLAVORS.includes(settings.flavor)) settings.flavor = 'awesome';
window.Sfx && (Sfx.enabled = settings.sound); window.Haptic && (Haptic.enabled = settings.haptics);
// card sounds only play while the game is on screen (a background redeal from Settings stays silent)
const sfx = (n, o) => window.Sfx && (n === 'tap' || current === 'game') && Sfx.play(n, o), buzz = k => window.Haptic && Haptic.buzz(k);
const HD = new Set(window.HD_FILES || []);
const IMG = f => (settings.hires && HD.has(f) ? 'img/hd/' : 'img/') + f;
const saveSettings = () => LS.set('settings', settings);
const blankStats = () => ({ played: 0, won: 0, streak: 0, bestStreak: 0, bestTime: null, bestMoves: null, bestScore: 0 });
let stats = LS.get('stats', null) || { 1: blankStats(), 3: blankStats() };

// ---------- DOM ----------
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const app = $('#app'), board = $('#board');
// U = CSS px per logical point for the game board; menus/panels use their own scale (Um), set as --u on #app.
// Landscape (phones turned sideways, tablets): a wider board with foundations and the deck in side columns.
let U = 1, H = 480, LAND = false;
const BW_PORTRAIT = 320, BW_LAND = 484;
function sizeUp() {
  LAND = innerWidth > innerHeight * 1.15;
  const Um = Math.min(innerWidth / 320, innerHeight / 480);
  U = LAND ? Math.min(innerWidth / BW_LAND, innerHeight / 320) : Um;
  H = innerHeight / U;
  app.style.setProperty('--u', Um + 'px');
  app.style.setProperty('--mt', Math.max(0, (innerHeight / Um - 360) / 2 - 10));
  const gs = $('#game').style; gs.setProperty('--u', U + 'px'); gs.setProperty('--bw', LAND ? BW_LAND : BW_PORTRAIT);
  app.classList.toggle('land', LAND);
  // game background: the original shows the 1024x960 texture at twice the screen width, anchored to the
  // bottom-left (about 48 texels in). Taller screens scale it up just enough to still fill the height.
  sizeBg();
  const fx = $('#fx'); const dpr = devicePixelRatio || 1;
  fx.width = innerWidth * dpr; fx.height = innerHeight * dpr;
  render(true);
}

function sizeBg() {
  const gb = $('.game-bg');
  if (Custom.bg || COVER_BG.has(settings.flavor)) { gb.style.backgroundSize = 'cover'; gb.style.backgroundPosition = 'center'; return; }   // your own picture fills the screen
  const bw = Math.max(2 * innerWidth, innerHeight * 1024 / 960 + 0.06 * innerWidth);
  gb.style.backgroundSize = `${bw}px auto`; gb.style.backgroundPosition = `${(-bw * 48 / 1024).toFixed(1)}px 100%`;
}

// ---------- image buttons with pressed ("-on") art ----------
function setBtnImg(el, name) { el.style.backgroundImage = `url(${IMG(name + '.png')})`; }
function wireImgBtn(el, onTap) {
  const base = el.dataset.img, on = el.dataset.imgOn || base + '-on';
  if (base) setBtnImg(el, base);
  el.addEventListener('pointerdown', () => { if (base) setBtnImg(el, on); });
  const up = () => { if (base) setBtnImg(el, base); };
  el.addEventListener('pointerup', up); el.addEventListener('pointerleave', up); el.addEventListener('pointercancel', up);
  el.addEventListener('click', e => { sfx('tap'); buzz('tap'); onTap(e); });
}

// ---------- screens ----------
let current = 'menu';
let turning = false;
function activate(id) {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  current = id;
  if (id === 'game' && !dealing()) render(true);
  if (id === 'stats') renderStats();
  if (id === 'settings') renderSettings();
}
// turn: the original's 3D card-turn between the menu and the game (old screen turns edge-on, new one turns in)
let queuedShow = null;
function show(id, turn, then) {
  if (turning) { queuedShow = [id, turn, then]; return; }      // finish the current turn first; latest request wins
  const from = $('#' + current);
  if (!turn || !from || current === id) { activate(id); then && then(); return; }
  turning = true;
  const P = 'perspective(1100px) ';
  from.animate([{ transform: P + 'rotateY(0deg)' }, { transform: P + 'rotateY(88deg)', filter: 'brightness(.35)' }],
               { duration: 240, easing: 'ease-in', fill: 'forwards' }).onfinish = e => {
    activate(id); e.target.cancel();
    const to = $('#' + id);
    to.animate([{ transform: P + 'rotateY(-88deg)', filter: 'brightness(.35)' }, { transform: P + 'rotateY(0deg)', filter: 'brightness(1)' }],
               { duration: 320, easing: 'ease-out' }).onfinish = () => {
      turning = false; then && then();
      if (queuedShow) { const q = queuedShow; queuedShow = null; show(...q); }
    };
  };
}

// ---------- theme ----------
function applyTheme() {
  const f = settings.flavor;
  app.classList.toggle('hd', !!settings.hires);
  app.classList.toggle('no-stars', !settings.stars);
  FLAVORS.forEach(n => app.classList.toggle('flavor-' + n, n === f));
  $('.game-bg').style.backgroundImage = `url(${Custom.bg || IMG(`bg-${f}.jpg`)})`;
  sizeBg();
  $$('img').forEach(im => { const src = im.getAttribute('src') || ''; if (/^img\//.test(src)) im.src = IMG(src.replace(/^img\/(hd\/)?/, '')); });
  $$('[data-img]').forEach(el => setBtnImg(el, el.dataset.img));
  const mc = $('.menu-card-inner');
  // card back at (801,0) in a 1024 sheet; card is 88 wide at 2x -> scale sheet so 88px == 100% width
  mc.style.backgroundSize = `${1024 / 88 * 100}% ${1024 / 128 * 100}%`;
  mc.style.backgroundPosition = `${801 / (1024 - 88) * 100}% 0%`;
  // A flavor with its own sheet goes up right away. With a back picture (Custom Card Back, else the flavor's
  // own), the patched copy goes up when it's ready; until then the previous sheet stays, so the wrong back
  // never flashes (if patching fails, e.g. on file://, the plain sheet is used).
  const plain = IMG(`cards-${SHEET_OF[f] || f}.png`);
  const art = Custom.back || (BACK_ART[f] && IMG(BACK_ART[f]));
  if (!art) { sheetWant = plain; useSheet(plain); return; }
  const want = sheetWant = plain + '#' + (Custom.back ? 'custom' + Custom.v : art);
  sheetWithBack(plain, art, want).then(u => { if (sheetWant === want) useSheet(u); });
}
let sheetWant = null;
function useSheet(u) {
  const sheet = `url(${u})`;
  app.style.setProperty('--sheet', sheet);
  $$('.face, .slot').forEach(el => el.style.backgroundImage = el.classList.contains('empty-col') ? 'none' : sheet);
  $('.menu-card-inner').style.backgroundImage = sheet;
  cardSheet.src = u;
}
const cardSheet = new Image();

// ---------- custom art (a picture from the phone, cropped in the app) ----------
// Stored on their own (not in settings), so backups stay small: the inside of the card back as a JPEG, and the
// game background as a JPEG cropped to the screen's shape.
const Custom = { back: LS.get('customBack', null), bg: LS.get('customBg', null), v: 0 };
const sheetCache = {};
// Copies the card sheet with a picture painted inside the card back's cream border (kept from the flavor).
function sheetWithBack(plain, art, key) {
  if (sheetCache[key]) return sheetCache[key];
  return sheetCache[key] = new Promise(res => {
    const a = new Image(), b = new Image(); let n = 0;
    const done = () => {
      if (++n < 2) return;
      try {
        const c = document.createElement('canvas'); c.width = a.naturalWidth; c.height = a.naturalHeight;
        const k = c.width / 1024, g = c.getContext('2d');
        g.drawImage(a, 0, 0);
        // the back is 88x128 at (801,0); its border is about 5.2 sheet px on every side
        const x = (801 + 5.2) * k, y = 5.2 * k, w = 78 * k, h = 117.6 * k, r = 1.2 * k;
        g.save(); g.beginPath();
        if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h);
        g.clip(); g.clearRect(x, y, w, h); g.drawImage(b, x, y, w, h); g.restore();
        c.toBlob(bl => res(bl ? URL.createObjectURL(bl) : plain), 'image/png');
      } catch (e) { res(plain); }     // e.g. a page opened from file:// can't read canvases back
    };
    a.onload = b.onload = done; a.onerror = b.onerror = () => res(plain);
    a.src = plain; b.src = art;
  });
}
function setCustom(kind, dataUrl) {
  const key = kind === 'back' ? 'customBack' : 'customBg';
  try {
    if (dataUrl) localStorage.setItem('aws.' + key, JSON.stringify(dataUrl)); else localStorage.removeItem('aws.' + key);
  } catch (e) { customNote("Couldn't save that picture (not enough storage)."); return false; }
  Custom[kind] = dataUrl; Custom.v++;
  applyTheme(); renderSettings();
  return true;
}
function customNote(t) { $('#custom-note').textContent = t || ''; }

// Picks an image (the Android wrapper answers the file input with the system picker) and opens the cropper.
function pickCustom(kind) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) openCropper(kind, f); };
  inp.click();
}
// Crop: the frame has the card back's shape (inside the border) or the screen's shape; drag to move, pinch or
// scroll to zoom. The picture always covers the frame.
const Crop = { kind: null, img: null, url: null, s: 1, cx: 0, cy: 0, fw: 0, fh: 0, ptrs: new Map(), pinch: null };
function openCropper(kind, file) {
  closeCropper();
  const img = new Image(); Crop.url = URL.createObjectURL(file);
  img.onload = () => {
    Crop.kind = kind; Crop.img = img;
    $('#crop-title').textContent = kind === 'back' ? 'Custom Card Back' : 'Custom Background';
    const el = $('#crop-img'); el.src = Crop.url;
    $('#cropper').classList.remove('hidden');
    layoutCropper(true);
  };
  img.onerror = () => { customNote("That file couldn't be opened as a picture."); URL.revokeObjectURL(Crop.url); Crop.url = null; };
  img.src = Crop.url;
}
function closeCropper() {
  $('#cropper').classList.add('hidden');
  if (Crop.url) URL.revokeObjectURL(Crop.url);
  Object.assign(Crop, { kind: null, img: null, url: null, pinch: null }); Crop.ptrs.clear();
}
function cropAspect() { return Crop.kind === 'back' ? 78 / 117.6 : innerWidth / innerHeight; }
function layoutCropper(reset) {
  if (!Crop.img) return;
  const view = $('.crop-view').getBoundingClientRect(), A = cropAspect();
  let fw = view.width * 0.9, fh = fw / A;
  if (fh > view.height * 0.9) { fh = view.height * 0.9; fw = fh * A; }
  Crop.fw = fw; Crop.fh = fh;
  const fr = $('.crop-frame').style;
  fr.width = fw + 'px'; fr.height = fh + 'px';
  fr.borderRadius = Crop.kind === 'back' ? `${fw * 0.025}px` : '0';
  const iw = Crop.img.naturalWidth, ih = Crop.img.naturalHeight;
  if (reset) { Crop.s = Math.max(fw / iw, fh / ih); Crop.cx = iw / 2; Crop.cy = ih / 2; }
  drawCropper();
}
function drawCropper() {
  const iw = Crop.img.naturalWidth, ih = Crop.img.naturalHeight, min = Math.max(Crop.fw / iw, Crop.fh / ih);
  Crop.s = Math.max(min, Math.min(min * 8, Crop.s));
  const hw = Crop.fw / 2 / Crop.s, hh = Crop.fh / 2 / Crop.s;
  Crop.cx = Math.max(hw, Math.min(iw - hw, Crop.cx)); Crop.cy = Math.max(hh, Math.min(ih - hh, Crop.cy));
  const view = $('.crop-view').getBoundingClientRect();
  const x = view.width / 2 - Crop.cx * Crop.s, y = view.height / 2 - Crop.cy * Crop.s;
  const st = $('#crop-img').style;
  st.width = iw + 'px'; st.height = ih + 'px';
  st.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${Crop.s})`;
}
function cropZoom(f, px, py) {          // zoom by f around a point on screen (defaults to the frame center)
  const view = $('.crop-view').getBoundingClientRect();
  const ox = (px == null ? view.width / 2 : px - view.left) - view.width / 2, oy = (py == null ? view.height / 2 : py - view.top) - view.height / 2;
  const ix = Crop.cx + ox / Crop.s, iy = Crop.cy + oy / Crop.s;    // picture point under the fingers stays put
  Crop.s *= f; Crop.cx = ix - ox / Crop.s; Crop.cy = iy - oy / Crop.s;
  drawCropper();
}
function finishCrop() {
  const kind = Crop.kind, img = Crop.img; if (!img) return;
  const sw = Crop.fw / Crop.s, sh = Crop.fh / Crop.s, sx = Crop.cx - sw / 2, sy = Crop.cy - sh / 2;
  let W, H;
  if (kind === 'back') { W = 390; H = 588; }                         // 2x the high-res card's inside
  else { W = Math.round(Math.min(1440, innerWidth * (devicePixelRatio || 1))); H = Math.round(W / cropAspect()); }
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  let url = null;
  try { url = c.toDataURL('image/jpeg', kind === 'back' ? 0.9 : 0.85); } catch (e) {}
  closeCropper();
  if (!url) { customNote("Couldn't read that picture."); return; }
  if (setCustom(kind, url)) customNote(kind === 'back' ? 'Card back updated.' : 'Background updated.');
}
function wireCropper() {
  const view = $('.crop-view'), pts = Crop.ptrs;
  view.addEventListener('pointerdown', e => { view.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); Crop.pinch = null; });
  view.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId); if (!p || !Crop.img) return;
    if (pts.size === 1) { Crop.cx -= (e.clientX - p.x) / Crop.s; Crop.cy -= (e.clientY - p.y) / Crop.s; p.x = e.clientX; p.y = e.clientY; drawCropper(); return; }
    p.x = e.clientX; p.y = e.clientY;
    const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (Crop.pinch) {
      Crop.cx -= (mx - Crop.pinch.mx) / Crop.s; Crop.cy -= (my - Crop.pinch.my) / Crop.s;   // two-finger drag pans too
      cropZoom(d / Crop.pinch.d, mx, my);
    }
    Crop.pinch = { d, mx, my };
  });
  const up = e => { pts.delete(e.pointerId); Crop.pinch = null; };
  view.addEventListener('pointerup', up); view.addEventListener('pointercancel', up);
  view.addEventListener('wheel', e => { e.preventDefault(); cropZoom(Math.exp(-e.deltaY / 400), e.clientX, e.clientY); }, { passive: false });
  $('#crop-cancel').addEventListener('click', () => { sfx('tap'); closeCropper(); });
  $('#crop-ok').addEventListener('click', () => { sfx('tap'); finishCrop(); });
  addEventListener('resize', () => layoutCropper(false));
}

// ---------- game state ----------
let S = null;          // current game
let undoStack = [];
let timerId = null;

function newDeck() {
  const d = Array.from({ length: 52 }, (_, i) => i);
  const r = new Uint32Array(52); crypto.getRandomValues(r);
  for (let i = 51; i > 0; i--) { const j = r[i] % (i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

// ---------- solver (Web Worker): winnable deals, the daily deal, and hints ----------
const Solver = (() => {
  let worker = null, seq = 0; const pending = {};
  const ops = K => ({
    winnable: ([mode, budget]) => { for (let n = 0; n < 400; n++) {
      const d = K.seededDeck(crypto.getRandomValues(new Uint32Array(1))[0]); if (K.solveDeck(d, mode, budget)) return d; } return null; },
    daily: ([date, mode, budget]) => K.dailyDeck(date, mode, budget),
    easy: ([mode]) => K.easyDeck(mode),
    hint: ([g, budget]) => K.solve(g, budget, true) || null,
  });
  function get() {
    if (worker !== null) return worker;
    try {
      const src = `${KSolverFactory.toString()}\nconst K = KSolverFactory(self);\nconst ops = (${ops.toString()})(K);\n` +
        `onmessage = e => { let r = null; try { r = ops[e.data.op](e.data.args); } catch (err) {} postMessage({ id: e.data.id, r }); };`;
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      worker.onmessage = e => { const f = pending[e.data.id]; delete pending[e.data.id]; f && f(e.data.r); };
      worker.onerror = () => { worker = false; };
    } catch (e) { worker = false; }
    return worker;
  }
  function run(op, args) {
    return new Promise(res => {
      const w = get();
      if (!w) { setTimeout(() => { let r = null; try { r = ops(window.KSolver)[op](args); } catch (e) {} res(r); }, 0); return; }
      const id = ++seq; pending[id] = res; w.postMessage({ id, op, args });
    });
  }
  return { run };
})();
const WIN_BUDGET = 60000, DAILY_BUDGET = 100000, HINT_BUDGET = 40000;
// the next deal is worked out in the background so New Game is instant; kind = 'winnable' or 'easy' (Baby Mode)
const prefetch = {};
function prefetchDeal(kind, mode) { const k = kind + mode; if (!prefetch[k]) prefetch[k] = Solver.run(kind, kind === 'easy' ? [mode] : [mode, WIN_BUDGET]); }
async function takeDeal(kind, mode) {
  prefetchDeal(kind, mode);
  const k = kind + mode, d = await prefetch[k]; prefetch[k] = null; prefetchDeal(kind, mode);   // have the next one ready
  return d;
}
const prefetchWinnable = mode => prefetchDeal(settings.baby ? 'easy' : 'winnable', mode);
const wantsSolvedDeal = () => settings.baby || settings.winnable;
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
async function dailyDeck(date, mode) {
  const key = `daily.${date}.d${mode}`, cached = LS.get(key, null);
  if (cached) return cached;
  const r = await Solver.run('daily', [date, mode, DAILY_BUDGET]);
  if (r) LS.set(key, r.deck);
  return r && r.deck;
}
let dealPending = false;
// kind: 'new' (random, or proven-winnable if that setting is on), 'restart' (same shuffle), 'daily'
// Debug Win: a deal that plays itself out. Columns hold A-7 of each suit in order (tap the top card, the next
// one up is uncovered), and the deck hands out 8-K in foundation order, arranged so the card on top of the
// waste is always the one to play in Draw 1 or Draw 3.
function easyDeck(mode) {
  const C = (suit, rank) => suit * 13 + rank - 1;                     // suits: 0 d, 1 h, 2 s, 3 c
  const run = (suit, lo, hi) => { const r = []; for (let k = hi; k >= lo; k--) r.push(C(suit, k)); return r; };  // bottom -> top
  const tab = [[C(1, 7)], [C(2, 7), C(2, 6)], [C(3, 7), C(3, 6), C(3, 5)], run(3, 1, 4), run(2, 1, 5), run(1, 1, 6), run(0, 1, 7)];
  const draw = []; for (let r = 8; r <= 13; r++) for (let su = 0; su < 4; su++) draw.push(C(su, r));
  if (mode === 3) for (let i = 0; i < draw.length; i += 3) draw.splice(i, 3, ...draw.slice(i, i + 3).reverse());
  const pops = []; for (let i = 0; i < 7; i++) for (let j = i; j < 7; j++) pops.push(tab[j][i]);
  return draw.slice().reverse().concat(pops.reverse());
}
async function newGame(kind) {
  if (dealPending) return; dealPending = true;
  let deck = null, daily = null, mode = settings.mode, debug = false;
  const slow = setTimeout(() => callout('Shuffling…'), 450);
  try {
    if (kind === 'restart' && S && S.deck) { deck = S.deck.slice(); daily = S.daily || null; mode = S.mode; }
    else if (kind === 'daily') { daily = todayStr(); deck = await dailyDeck(daily, mode); if (!deck) daily = null; }
    else if (settings.debugWin) { deck = easyDeck(mode); debug = true; settings.debugWin = false; saveSettings(); renderSettings(); }
    else if (settings.baby) deck = await takeDeal('easy', mode);        // Baby Mode: easy deals (stays on until turned off)
    else if (settings.winnable) deck = await takeDeal('winnable', mode);
  } finally { clearTimeout(slow); dealPending = false; }
  deal(deck, daily, mode);
  if (debug) { S.debug = true; save(); updateDailyTag(); }
  // the mode was switched again while we were shuffling: deal once more in the mode that's now chosen
  if (kind === 'new' && !S.started && S.mode !== settings.mode) newGame('new');
}

function deal(deckIn, daily, mode) {
  stopFx();
  const deck = deckIn ? deckIn.slice() : newDeck();
  S = { stock: [], waste: [], found: [[], [], [], []], tab: [[], [], [], [], [], [], []], up: Array(52).fill(false),
        fan: 0, moves: 0, time: 0, score: 0, run: 0, runsHit: 0, mult: 1, x2Runs: 0, earned: {}, seed: Math.floor(Math.random() * 1e9),
        mode: mode || settings.mode, started: false, won: false, deck: deck.slice(), daily: daily || null };
  for (let i = 0; i < 7; i++) for (let j = i; j < 7; j++) S.tab[j].push(deck.pop());
  for (let i = 0; i < 7; i++) S.up[S.tab[i][S.tab[i].length - 1]] = true;
  S.stock = deck;
  undoStack = [];
  setMult(1); shownScore = 0; calloutQ.length = 0;
  save(); render(false, true); updateHud(true); updateDailyTag();
  if (wantsSolvedDeal()) prefetchWinnable(S.mode);
}

const snap = () => JSON.stringify(S);
function save() { LS.set('game', S); }

function markStarted() {
  if (!S.started) {
    S.started = true;
    if (S.debug) return;
    const st = stats[S.mode]; st.played++; LS.set('stats', stats);
  }
}

function startTimer() {
  clearInterval(timerId);
  timerId = setInterval(() => {
    if (current === 'game' && S && S.started && !S.won && !document.hidden) { S.time++; if (S.time % 5 === 0) save(); }
  }, 1000);
}
function fmtTime(t) { return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }
// ---------- score, streaks & callouts ----------
// Rules reconstructed from a screen recording of the original (exact formulas weren't visible):
//   card from the waste onto the board 10,000 · onto a foundation 15,000 · board to board 2,000
//   board to foundation 15,000 · each card uncovered +5,000 · taking a card back off a foundation: 0
//   (move and foundation points are paid once per card, so moving cards back and forth earns nothing)
//   3rd+ consecutive play from the waste without drawing: +5,000 x (n+2) bonus  -> "n in a row!"
//   moving 3+ cards at once +12,000 -> "Solid" · a foundation play that uncovers a card +40,000 -> "Cunning!"
//   every second 3-in-a-row run turns on x2 ("Hot Streak!") for the rest of that run and the next one
let shownScore = 0, scoreAnim = 0;
const money = v => '$ ' + Math.round(v).toLocaleString('en-US');
function setMult(m) {
  if (S) S.mult = m;
  $('#x2').classList.toggle('hidden', m < 2);
  $('#score').classList.toggle('x2', m > 1);
}
function scoreMove(info, reveals) {
  const k = info.kind;
  S.run = S.run || 0; S.runsHit = S.runsHit || 0; S.mult = S.mult || 1;
  if (k === 'draw' || k === 'recycle') {         // drawing ends the current run of plays from the waste
    S.run = 0;
    if (S.mult > 1 && --S.x2Runs <= 0) setMult(1);
    return;
  }
  let pts = 0, hot = false; const calls = [];
  // each card can only earn move / foundation points once, so shuffling a card back and forth (or on and
  // off a foundation) never builds score
  S.earned = S.earned || {};
  const once = key => (S.earned[key] ? false : (S.earned[key] = true));
  if (k === 'waste') {
    S.run++;
    pts += 10000;
    if (info.toFound && once('f' + info.card)) pts += 5000;
    if (S.run >= 3) {
      pts += 5000 * (S.run + 2);
      calls.push(`${S.run} in a row!`);
      if (S.run === 3 && ++S.runsHit % 2 === 0 && S.mult === 1) { hot = true; calls.push('Hot Streak!'); }
    }
  }
  if (k === 'tabtab' && once('t' + info.card)) { pts += 2000; if (info.count >= 3) { pts += 12000; calls.push('Solid'); } }
  if (k === 'tofound') { if (once('f' + info.card)) pts += 15000; if (reveals) { pts += 40000; calls.push('Cunning!'); } }
  pts += reveals * 5000;
  addPoints(pts);
  // x2 starts with the play after the one that set off the Hot Streak (227k -> 262k in the recording)
  if (hot) { setMult(2); S.x2Runs = 2; sparkleBurst(); }
  calls.forEach(t => callout(t));
}
function addPoints(pts) {
  S.score = Math.max(0, (S.score || 0) + (pts > 0 ? pts * (S.mult || 1) : pts));
}
function updateHud(instant) {
  const target = S.score || 0;
  cancelAnimationFrame(scoreAnim);
  const el = $('#score');
  const paint = v => { el.textContent = money(v); el.classList.toggle('zero', v <= 0); };
  if (instant || Math.abs(target - shownScore) < 1) { shownScore = target; paint(target); return; }
  const from = shownScore, t0 = performance.now();
  const step = t => { const k = Math.min(1, (t - t0) / 450); shownScore = from + (target - from) * (1 - Math.pow(1 - k, 3)); paint(shownScore); if (k < 1) scoreAnim = requestAnimationFrame(step); };
  scoreAnim = requestAnimationFrame(step);
}

// callouts: text rises from the bar while the rainbow "colorFlare" sprite sweeps in behind it
const calloutQ = []; let calloutBusy = false;
// Callouts queue up; ones that would be stale by the time they show are dropped (at most 2 waiting),
// except important ones (suits, Winner!, the score, which carry the win show) that always play.
function callout(text, onStart, important) {
  if (!important && !onStart) { const waiting = calloutQ.filter(q => !q[2]); if (waiting.length >= 2) calloutQ.splice(calloutQ.indexOf(waiting[0]), 1); }
  calloutQ.push([text, onStart, important || !!onStart]);
  if (!calloutBusy) nextCallout();
}
function nextCallout() {
  const item = calloutQ.shift(); if (!item) { calloutBusy = false; return; }
  const [text, onStart] = item;
  calloutBusy = true;
  setTimeout(nextCallout, 1500);       // scheduled first, so nothing below can stall the queue
  try { if (typeof onStart === 'function') onStart(); } catch (e) {}
  if (text === 'Hot Streak!') buzz('hot');
  else if (text !== 'Shuffling…' && text !== 'No moves left' && !onStart) buzz('streak');
  const box = $('#callout'), fl = box.querySelector('.flare'), tx = box.querySelector('.ctext');
  tx.textContent = text;
  fl.getAnimations().forEach(a => a.cancel()); tx.getAnimations().forEach(a => a.cancel());
  fl.animate([{ opacity: 0, transform: 'translate(-12%, 6%) scale(.9)' }, { opacity: .95, transform: 'translate(0,0) scale(1)', offset: .2 },
              { opacity: .9, offset: .65 }, { opacity: 0, transform: 'translate(4%, -2%) scale(1.02)' }], { duration: 1900, easing: 'ease-out' });
  tx.animate([{ opacity: 0, transform: 'translateY(160%)' }, { opacity: 1, transform: 'translateY(0)', offset: .18 },
              { opacity: 1, offset: .72 }, { opacity: 0 }], { duration: 2000, easing: 'ease-out' });
}

// Hot Streak sparkles: glowing white / pink / cyan particles burst from the score and drift up and right
let sparkRAF = 0; const sparks = [];
const sparkImg = new Image(); sparkImg.src = 'img/particle-64.png';
const glowImg = new Image(); glowImg.src = 'img/star-64.png';
const SPARK_COLORS = [[255, 255, 255], [255, 120, 220], [120, 235, 255], [255, 255, 255]];
const tinted = {};
function tintedGlow(rgb) {
  const key = rgb.join(); if (tinted[key]) return tinted[key];
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  x.drawImage(glowImg, 0, 0); x.globalCompositeOperation = 'source-atop'; x.fillStyle = `rgb(${key})`; x.fillRect(0, 0, 64, 64);
  return (tinted[key] = c);
}
// ---- sparkle particles (drawn on #sparks). Each particle: x/y/vx/vy in device px, life/max seconds,
// optional path(t) it follows (with a small orbit) until `release`, then flies free.
function ensureSparkLoop() {
  if (sparkRAF) return;
  const cv = $('#sparks'), dpr = devicePixelRatio || 1;
  let last = performance.now();
  const step = t => {
    const dt = Math.min(.05, (t - last) / 1000); last = t;
    const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, cv.width, cv.height);
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i]; p.life += dt;
      if (p.life > p.max || current !== 'game') { sparks.splice(i, 1); continue; }
      if (p.life < 0) continue;                                  // not born yet
      if (p.path && p.life < p.release) {
        const c = p.path(p.life); p.ang += p.spin * dt;
        p.x = (c.x + Math.cos(p.ang) * p.r) * dpr; p.y = (c.y + Math.sin(p.ang) * p.r * .7) * dpr;
      } else {
        if (p.path) { p.path = null; const a = Math.random() * Math.PI * 2, sp = p.burst * U * dpr; p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp - 6 * U * dpr; }
        const k = Math.pow(p.drag, dt); p.vx *= k; p.vy *= k; p.vy -= (4 + p.rise) * U * dpr * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      }
      const fade = Math.min(1, p.life * (p.normal ? 5 : 1.6)) * Math.min(1, (p.max - p.life) / Math.min(2.5, p.max * .5)),
            tw = .75 + .25 * Math.sin(p.life * 9 + p.tw);
      const g = p.size * 2.4 * tw;
      // additive light vanishes on the cream card faces, so card glints use normal blending
      ctx.globalCompositeOperation = p.normal ? 'source-over' : 'lighter';
      ctx.globalAlpha = fade * p.halo; ctx.drawImage(tintedGlow(p.col), p.x - g / 2, p.y - g / 2, g, g);
      ctx.globalAlpha = fade; const c = p.size * tw; ctx.drawImage(sparkImg, p.x - c / 2, p.y - c / 2, c, c);
      if (p.normal || p.hot) { ctx.globalAlpha = fade * .9; ctx.drawImage(sparkImg, p.x - c / 2, p.y - c / 2, c, c); }
    }
    if (sparks.length) sparkRAF = requestAnimationFrame(step); else { sparkRAF = 0; ctx.clearRect(0, 0, cv.width, cv.height); }
  };
  sparkRAF = requestAnimationFrame(step);
}
function sizeSparks() {
  const cv = $('#sparks'), dpr = devicePixelRatio || 1;
  if (!sparks.length || cv.width !== Math.round(innerWidth * dpr)) { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; }
}
// spawn sparkles around a point (screen CSS px). opts: n, sx/sy spread, speed, dir (radians, spread `fan`),
// life, size, colors, delay
function spawnSparks(cx, cy, o) {
  sizeSparks(); const dpr = devicePixelRatio || 1;
  for (let i = 0; i < o.n; i++) {
    const a = o.dir + (Math.random() - .5) * o.fan, sp = (o.speed[0] + Math.random() * (o.speed[1] - o.speed[0])) * U * dpr;
    sparks.push({ x: (cx + (Math.random() - .5) * o.sx) * dpr, y: (cy + (Math.random() - .5) * o.sy) * dpr,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: -(o.delay || 0) * Math.random(), max: o.life[0] + Math.random() * (o.life[1] - o.life[0]),
      size: (o.size[0] + Math.random() * (o.size[1] - o.size[0])) * U * dpr, col: o.colors[i % o.colors.length], tw: Math.random() * 6,
      rise: o.rise || 0, normal: !!o.normal, halo: o.halo || .6, drag: o.drag || .55, hot: !!o.hot });
  }
  ensureSparkLoop();
}
const badgePos = () => { const left = (innerWidth - 320 * U) / 2; return { x: left + 16 * U, y: innerHeight - 24 * U }; };
// Hot Streak, as in the original: a dense, blazing cluster forms at the x2 badge and sweeps up and right
// along the rainbow for ~3s, then bursts into a wide field of twinkling sparkles that lingers ~8s
function sparkleBurst() {
  sizeSparks(); const dpr = devicePixelRatio || 1;
  const B = badgePos(), E = { x: B.x + 135 * U, y: B.y - 150 * U }, T = 2.9;
  const path = t => { const k = 1 - Math.pow(1 - Math.min(1, t / T), 2.2);
    return { x: B.x + (E.x - B.x) * k, y: B.y + (E.y - B.y) * k - Math.sin(k * Math.PI) * 18 * U }; };
  const COLS = [[255, 255, 255], [255, 255, 255], [255, 120, 220], [120, 235, 255], [255, 255, 255], [255, 170, 240]];
  for (let i = 0; i < 52; i++) {
    const r = (.15 + Math.abs((Math.random() + Math.random() + Math.random() - 1.5) / 1.5)) * 30 * U;   // dense core
    sparks.push({ path, release: T + Math.random() * .5, r, ang: Math.random() * Math.PI * 2, spin: (Math.random() - .5) * 3,
      burst: 6 + Math.random() * 30, x: B.x * dpr, y: B.y * dpr, vx: 0, vy: 0, life: -Math.random() * .25, max: T + 5.5 + Math.random() * 3.5,
      size: (5 + Math.random() * 11) * U * dpr, col: COLS[i % COLS.length], tw: Math.random() * 6, rise: 1, halo: .32, drag: .8, hot: i % 7 === 0 });
  }
  // the wider field the cluster scatters into
  for (let i = 0; i < 40; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * 95 * U;
    sparks.push({ x: (E.x + Math.cos(a) * d * 1.2) * dpr, y: (E.y + 40 * U + Math.sin(a) * d * .8) * dpr, vx: (Math.random() - .5) * 8 * U * dpr,
      vy: -(2 + Math.random() * 8) * U * dpr, life: -(T - .2 + Math.random() * .8), max: 6 + Math.random() * 3, size: (3 + Math.random() * 7) * U * dpr,
      col: COLS[i % COLS.length], tw: Math.random() * 6, rise: 0, halo: .35, drag: .9 });
  }
  ensureSparkLoop();
}
// while x2 is active the badge keeps glittering (rainbow sparkles drifting up and right)
setInterval(() => {
  if (!S || (S.mult || 1) < 2 || current !== 'game' || document.hidden) return;
  const B = badgePos();
  spawnSparks(B.x + 6 * U, B.y - 4 * U, { n: 2, sx: 26 * U, sy: 18 * U, speed: [8, 28], dir: -Math.PI / 3, fan: 1.6, life: [1.2, 2.2],
    size: [4, 9], colors: [[255, 233, 80], [120, 235, 255], [255, 120, 220], [255, 255, 255]], rise: 3, halo: .7 });
}, 260);

// a card that's just been turned face-up gets a little glint: sparkles twinkle over its face, then float up and out
function flipGlint(c) {
  const p = positions[c]; if (!p) return;
  const r = board.getBoundingClientRect();
  spawnSparks(r.left + (p.x + CW / 2) * U, r.top + (p.y + CH * .45) * U, { n: 15, sx: CW * .75 * U, sy: CH * .55 * U, speed: [6, 26],
    dir: -Math.PI / 3, fan: 2.4, life: [1.1, 1.8], size: [10, 19], colors: [[110, 175, 255], [80, 150, 255], [170, 210, 255]],
    delay: .3, rise: 6, normal: true, halo: .85 });
}

// ---------- rules ----------
const top = a => a[a.length - 1];
function canFound(c, fi) { return suitOf(c) === fi && rankOf(c) === S.found[fi].length + 1; }
function canTab(c, ti) {
  const t = S.tab[ti];
  if (!t.length) return rankOf(c) === 13;
  const tc = top(t);
  return S.up[tc] && isRed(tc) !== isRed(c) && rankOf(tc) === rankOf(c) + 1;
}

// src: {pile:'tab'|'waste'|'found', i, j}  -> cards being moved
function cardsAt(src) {
  if (src.pile === 'tab') return S.tab[src.i].slice(src.j);
  if (src.pile === 'waste') return S.waste.length ? [top(S.waste)] : [];
  if (src.pile === 'found') return S.found[src.i].length ? [top(S.found[src.i])] : [];
  return [];
}
function legal(src, dst) {
  const cards = cardsAt(src); if (!cards.length) return false;
  if (dst.pile === src.pile && dst.i === src.i) return false;
  if (dst.pile === 'found') return cards.length === 1 && canFound(cards[0], dst.i);
  if (dst.pile === 'tab') return canTab(cards[0], dst.i);
  return false;
}

const SUIT_NAMES = ['Diamonds', 'Hearts', 'Spades', 'Clubs'];
function suitsCompleted(lens) { S.found.forEach((f, i) => { if (f.length === 13 && lens[i] < 13) callout(`${SUIT_NAMES[i]} complete!`, null, true); }); }
function commit(fn, info) {
  const before = snap(), lens = S.found.map(f => f.length);
  fn();
  suitsCompleted(lens);
  // auto-flip exposed tableau cards
  let reveals = 0; const revealed = [];
  for (const t of S.tab) if (t.length && !S.up[top(t)]) { S.up[top(t)] = true; reveals++; revealed.push(top(t)); }
  scoreMove(info, reveals);
  S.moves++;
  markStarted();
  undoStack.push(before); if (undoStack.length > 300) undoStack.shift();
  save(); updateHud(); render();
  if (info.kind === 'draw') { sfx('draw'); buzz('flip'); } else if (info.kind === 'recycle') sfx('slide');
  else { sfx('place'); buzz('place'); }
  revealed.forEach(c => setTimeout(() => flipGlint(c), 150));
  afterMove();
}

function doMove(src, dst) {
  commit(() => {
    let cards;
    if (src.pile === 'tab') cards = S.tab[src.i].splice(src.j);
    else if (src.pile === 'waste') { cards = [S.waste.pop()]; S.fan = Math.max(S.waste.length ? 1 : 0, S.fan - 1); }
    else cards = [S.found[src.i].pop()];
    if (dst.pile === 'found') S.found[dst.i].push(...cards);
    else S.tab[dst.i].push(...cards);
  }, { kind: src.pile === 'waste' ? 'waste' : src.pile === 'found' ? 'fromfound' : dst.pile === 'found' ? 'tofound' : 'tabtab',
       toFound: dst.pile === 'found', count: src.pile === 'tab' ? S.tab[src.i].length - src.j : 1, card: cardsAt(src)[0] });
}

function tapStock() {
  if (!S.stock.length && !S.waste.length) return;
  const recycle = !S.stock.length;
  commit(() => {
    if (S.stock.length) {
      const n = Math.min(S.mode, S.stock.length);
      for (let k = 0; k < n; k++) { const c = S.stock.pop(); S.up[c] = true; S.waste.push(c); }
      S.fan = n;
    } else {
      while (S.waste.length) { const c = S.waste.pop(); S.up[c] = false; S.stock.push(c); }
      S.fan = 0;
    }
  }, { kind: recycle ? 'recycle' : 'draw' });
}

function autoTarget(src) {
  const cards = cardsAt(src); if (!cards.length) return null;
  const c = cards[0];
  if (cards.length === 1 && src.pile !== 'found') for (let f = 0; f < 4; f++) if (canFound(c, f)) return { pile: 'found', i: f };
  // non-empty tableau first
  for (let k = 1; k <= 7; k++) {
    const t = ((src.pile === 'tab' ? src.i : -1) + k + 7) % 7;
    if (src.pile === 'tab' && t === src.i) continue;
    if (S.tab[t].length && canTab(c, t)) return { pile: 'tab', i: t };
  }
  // empty column for a king, unless it is already at the bottom of a column
  if (!(src.pile === 'tab' && src.j === 0)) for (let t = 0; t < 7; t++) if (!S.tab[t].length && canTab(c, t)) return { pile: 'tab', i: t };
  return null;
}

function undo() {
  if (!undoStack.length || S.won) return;
  S = JSON.parse(undoStack.pop());
  setMult(S.mult || 1); sfx('slide', { gain: .7 });
  save(); updateHud(); render();
  checkAutoFinish();
}

function afterMove() {
  if (S.found.every(f => f.length === 13)) return win();
  checkAutoFinish();
}

// ---------- auto-finish ----------
function solvePlan() {
  // greedy simulation: play to foundations, cycle the deck when stuck; return list of steps if it wins
  if (!S.tab.every(t => t.every(c => S.up[c]))) return null;
  const sim = JSON.parse(snap()); const steps = []; let idle = 0;
  const cf = (c, f) => suitOf(c) === f && rankOf(c) === sim.found[f].length + 1;
  for (let guard = 0; guard < 3000; guard++) {
    if (sim.found.every(f => f.length === 13)) return steps;
    let moved = false;
    for (let i = 0; i < 7 && !moved; i++) { const t = sim.tab[i]; if (t.length) for (let f = 0; f < 4; f++) if (cf(top(t), f)) { steps.push(['tab', i, f]); sim.found[f].push(t.pop()); moved = true; break; } }
    if (!moved && sim.waste.length) for (let f = 0; f < 4; f++) if (cf(top(sim.waste), f)) { steps.push(['waste', 0, f]); sim.found[f].push(sim.waste.pop()); moved = true; break; }
    if (moved) { idle = 0; continue; }
    if (sim.stock.length) { const n = Math.min(sim.mode, sim.stock.length); for (let k = 0; k < n; k++) sim.waste.push(sim.stock.pop()); steps.push(['draw']); }
    else if (sim.waste.length) { if (++idle > 2) return null; while (sim.waste.length) sim.stock.push(sim.waste.pop()); steps.push(['draw']); }
    else return null;
  }
  return null;
}
let plan = null, finishing = false;
function checkAutoFinish() {
  plan = S.won ? null : solvePlan();
  const btn = $('#btn-autofinish');
  if (plan && settings.autofinish) { btn.classList.add('hidden'); runAutoFinish(); }
  else btn.classList.toggle('hidden', !plan || finishing);
}
function runAutoFinish() {
  if (!plan || finishing) return;
  finishing = true; $('#btn-autofinish').classList.add('hidden');
  undoStack.push(snap());
  const steps = plan.slice(); plan = null;
  const tick = () => {
    if (!steps.length || current !== 'game') { finishing = false; save(); if (S.found.every(f => f.length === 13)) win(); return; }
    const st = steps.shift();
    if (st[0] === 'draw') {
      if (S.stock.length) { const n = Math.min(S.mode, S.stock.length); for (let k = 0; k < n; k++) { const c = S.stock.pop(); S.up[c] = true; S.waste.push(c); } S.fan = n; }
      else { while (S.waste.length) { const c = S.waste.pop(); S.up[c] = false; S.stock.push(c); } S.fan = 0; }
    } else {
      const c = st[0] === 'tab' ? S.tab[st[1]].pop() : S.waste.pop();
      if (st[0] !== 'tab') S.fan = Math.max(S.waste.length ? 1 : 0, S.fan - 1);
      S.found[st[2]].push(c);
      if (S.found[st[2]].length === 13) callout(`${SUIT_NAMES[st[2]]} complete!`, null, true);
      S.earned = S.earned || {}; if (!S.earned['f' + c]) { S.earned['f' + c] = true; addPoints(15000); }
    }
    S.moves++; updateHud(); render();
    sfx(st[0] === 'draw' ? 'draw' : 'place', { throttle: .05, gain: .6 });
    setTimeout(tick, st[0] === 'draw' ? 60 : 85);
  };
  tick();
}

// ---------- win ----------
// As in the original: "Winner!" and the score as callouts, then all 52 cards slide one by one from the
// foundations into a stack in the middle, get flung up off the top one at a time with a sparkle burst,
// and rain back down tumbling end over end until the player deals again or leaves.
function win() {
  S.won = true;
  const st = S.debug ? blankStats() : stats[S.mode];   // a Debug Win game doesn't touch the real stats
  st.won++; st.streak++; st.bestStreak = Math.max(st.bestStreak, st.streak);
  if (st.bestTime == null || S.time < st.bestTime) st.bestTime = S.time;
  if (st.bestMoves == null || S.moves < st.bestMoves) st.bestMoves = S.moves;
  addPoints(50000); updateHud();
  if (S.daily && !S.debug) { const dk = `${S.daily}-d${S.mode}`; stats.daily = stats.daily || {}; stats.daily[dk] = Math.max(stats.daily[dk] || 0, S.score); }
  st.bestScore = Math.max(st.bestScore || 0, S.score);
  if (!S.debug) LS.set('stats', stats);
  save();
  $('#btn-autofinish').classList.add('hidden');
  for (let i = calloutQ.length - 1; i >= 0; i--) if (!calloutQ[i][2]) calloutQ.splice(i, 1);
  callout('Winner!', () => buzz('win'));
  callout(money(S.score), () => setTimeout(winShow, 200));
}

let fxRAF = 0, winActive = false, winTimers = [];
function stopFx() {
  cancelAnimationFrame(fxRAF); fxRAF = 0; winActive = false;
  winTimers.forEach(clearTimeout); winTimers = [];
  cardEls.forEach(el => el.getAnimations().forEach(a => a.cancel()));
  const c = $('#fx'); c.getContext('2d').clearRect(0, 0, c.width, c.height);
}
const later = (ms, fn) => winTimers.push(setTimeout(fn, ms));
// measured from the original: cards fall ~73 pt/s (±25%), about a dozen on screen at once
const RAIN_SPEED = 73, GATHER_STEP = 52, FLING_STEP = 150;
function winShow() {
  if (!S || !S.won || current !== 'game') return;
  stopFx(); winActive = true;
  const g = layoutGeo();
  const pile = { x: g.BW / 2 - CW / 2, y: Math.min(H * .5, g.bottom - CH - 30) };
  const order = []; for (let f = 0; f < 4; f++) for (let k = S.found[f].length - 1; k >= 0; k--) order.push(S.found[f][k]);
  // 1. gather: each card slides from its foundation to the stack, next-to-fling on top
  order.forEach((c, i) => {
    const el = cardEls[c];
    el.style.zIndex = 600 - i;
    el.animate([{ transform: el.style.transform }, { transform: `translate3d(${px(pile.x)},${px(pile.y)},0)` }],
               { duration: 280, delay: i * GATHER_STEP, easing: 'cubic-bezier(.3,.6,.3,1)', fill: 'both' });
    if (i % 3 === 0) later(i * GATHER_STEP + 200, () => sfx('place', { gain: .3, vary: .15 }));
  });
  // 2. fling: off the top of the stack, one at a time, each with a burst of sparkles
  const cv = $('#fx'), ctx = cv.getContext('2d'), dpr = devicePixelRatio || 1;
  const sc = U * dpr, cw = CW * sc, ch = CH * sc, board = $('#board').getBoundingClientRect();
  const pileX = (board.left + pile.x * U) * dpr, pileY = (board.top + pile.y * U) * dpr;
  const flyers = [];
  const SPARK = [[255, 255, 255], [255, 255, 255], [255, 140, 225], [140, 230, 255]];
  const t0 = order.length * GATHER_STEP + 450;
  order.forEach((c, i) => later(t0 + i * FLING_STEP, () => {
    cardEls[c].style.visibility = 'hidden';
    flyers.push({ c, x: pileX, y: pileY, vx: (Math.random() - .5) * 120 * sc, vy: -(900 + Math.random() * 300) * sc,
                  rot: 0, spin: (Math.random() < .5 ? -1 : 1) * (1.5 + Math.random()) * Math.PI * 2, tilt: (Math.random() - .5) * .3, phase: 'up' });
    const last = i === order.length - 1;
    spawnSparks((pileX + cw / 2) / dpr, (pileY + ch / 2) / dpr, { n: last ? 60 : 10, sx: CW * U, sy: CH * .6 * U, speed: last ? [30, 140] : [15, 70],
      dir: -Math.PI / 2, fan: Math.PI * 1.7, life: last ? [1.4, 2.6] : [.6, 1.2], size: last ? [6, 16] : [5, 12], colors: SPARK, halo: .5 });
  }));
  // 3. rain: back in from the top at a random spot, tumbling, then wait offscreen and fall again
  const respawn = (f, first) => {
    f.phase = 'wait'; f.wait = first ? Math.random() * 12 : 8 + Math.random() * 26;
  };
  let last = performance.now();
  const step = t => {
    const dt = Math.min(.05, (t - last) / 1000); last = t;
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const f of flyers) {
      if (f.phase === 'wait') {
        if ((f.wait -= dt) > 0) continue;
        f.phase = 'fall'; f.x = Math.random() * (cv.width - cw); f.y = -ch * 1.2;
        f.vx = (Math.random() - .5) * 10 * sc; f.vy = RAIN_SPEED * (.75 + Math.random() * .5) * sc;
        f.spin = (Math.random() < .5 ? -1 : 1) * (.5 + Math.random() * .9) * Math.PI * 2; f.rot = Math.random() * Math.PI * 2;
        f.tilt = (Math.random() - .5) * .35;
      }
      f.x += f.vx * dt; f.y += f.vy * dt; f.rot += f.spin * dt;
      if (f.phase === 'up' && f.y < -ch * 1.5) { respawn(f, true); continue; }
      if (f.phase === 'fall' && f.y > cv.height + ch * .2) { respawn(f); continue; }
      // tumbling about the vertical axis: squash the width by cos(angle), show the back when it's turned away
      const cs = Math.cos(f.rot), face = cs >= 0 ? sprName(f.c) : 'back';
      const [sx, sy] = SPR[face], k = (cardSheet.naturalWidth || 1024) / 1024;
      ctx.save(); ctx.translate(f.x + cw / 2, f.y + ch / 2); ctx.rotate(f.tilt); ctx.scale(Math.max(.04, Math.abs(cs)), 1);
      if (cardSheet.complete) ctx.drawImage(cardSheet, sx * k, sy * k, 88 * k, 128 * k, -cw / 2, -ch / 2, cw, ch);
      ctx.restore();
    }
    fxRAF = requestAnimationFrame(step);
  };
  fxRAF = requestAnimationFrame(step);
}

// ---------- layout & render ----------
const cardEls = [];
const slotEls = {};
function makeEls() {
  for (let c = 0; c < 52; c++) {
    const el = document.createElement('div'); el.className = 'card'; el.dataset.c = c;
    el.face = document.createElement('div'); el.face.className = 'face'; el.appendChild(el.face);
    board.appendChild(el); cardEls.push(el);
  }
  const mk = (k, cls) => { const el = document.createElement('div'); el.className = 'slot ' + (cls || ''); board.appendChild(el); slotEls[k] = el; return el; };
  for (let f = 0; f < 4; f++) mk('f' + f);
  mk('stock');
  for (let t = 0; t < 7; t++) mk('t' + t, 'empty-col');
}

// Board geometry in logical points: foundP[f], stockP, waste(p, n) for the p-th of n fanned waste cards,
// tabX(i), tabY, bottom (lowest a column may reach), BW (board width)
function layoutGeo() {
  const lefty = settings.lefty, bottom = H - 46;
  if (LAND) {
    // foundations in a 2x2 block on one side, deck with the waste fanned downward on the other
    const topY = 8, side = lefty ? 3 + CW + 12 : 3 + 92 + 12, R = BW_LAND - 3 - 92;
    const fx = lefty ? R : 3, sx = lefty ? 3 : BW_LAND - 3 - CW;
    return { BW: BW_LAND, topY, tabY: topY, bottom, tabX: i => side + i * 45,
      foundP: [0, 1, 2, 3].map(f => ({ x: fx + (f % 2) * 48, y: topY + Math.floor(f / 2) * (CH + 8) })),
      stockP: { x: sx, y: topY }, waste: (p, n) => ({ x: sx, y: topY + CH + 10 + p * 16 }) };
  }
  const topY = 8 + Math.min(28, Math.max(0, (H - 480) * 0.12));
  return { BW: BW_PORTRAIT, topY, tabY: topY + CH + 12, bottom, tabX: colX,
    foundP: (lefty ? [3, 4, 5, 6] : [0, 1, 2, 3]).map(i => ({ x: colX(i), y: topY })),
    stockP: { x: colX(lefty ? 0 : 6), y: topY },
    waste: (p, n) => ({ x: lefty ? colX(1) + p * 13 : colX(5) - (n - 1 - p) * 13, y: topY }) };
}

const px = v => (v * U).toFixed(2) + 'px';
const sprPos = name => { const p = SPR[name]; return `${px(-p[0] / 2)} ${px(-p[1] / 2)}`; };
// rot: face-down cards in the columns are drawn upside down (navy end up), like the original
function place(el, x, y, z, face, animateFlip, rot, tilt) {
  el.style.transform = `translate3d(${px(x)},${px(y)},0)` + (tilt ? ` rotate(${tilt.toFixed(2)}deg)` : '');
  el.style.zIndex = z;
  if (!face) return;
  const target = el.face || el;
  const pos = sprPos(face);
  const wasBack = el.dataset.face === 'back', isBack = face === 'back';
  const flipping = el.face && animateFlip && el.dataset.face && wasBack !== isBack;
  el.dataset.face = face;
  if (flipping) flipCard(target, pos, rot);
  else if (!target._flipping) { target.style.backgroundPosition = pos; if (el.face) el.face.classList.toggle('rot', !!rot); }
  else { target._target = pos; target._rotTarget = !!rot; }
}
// two-half flip: rotate edge-on showing the old side, swap art, rotate back showing the new side.
// Cards that are upside down (face-down in the columns, navy end up) flip over their top edge like the
// original, so they land the right way up; others (deck -> waste) turn sideways.
function flipCard(face, pos, rot) {
  face._target = pos; face._rotTarget = !!rot;
  if (face._flipping) return;
  face._flipping = true;
  sfx('flip', { throttle: .035, gain: .8 });
  const wasRot = face.classList.contains('rot');
  const axis = wasRot !== !!rot ? 'rotateX' : 'rotateY';
  const r0 = wasRot ? 'rotate(180deg) ' : '';
  const a = face.animate([{ transform: r0 + axis + '(0deg) scale(1)' }, { transform: r0 + axis + '(90deg) scale(1.08)' }], { duration: 120, easing: 'ease-in' });
  a.onfinish = () => {
    face.style.backgroundPosition = face._target; face.classList.toggle('rot', face._rotTarget);
    const r1 = face._rotTarget ? 'rotate(180deg) ' : '';
    const b = face.animate([{ transform: r1 + axis + '(-90deg) scale(1.08)' }, { transform: r1 + axis + '(0deg) scale(1)' }], { duration: 130, easing: 'ease-out' });
    b.onfinish = () => { face._flipping = false; face.style.backgroundPosition = face._target; face.classList.toggle('rot', face._rotTarget); };
  };
}
let dealBusyUntil = 0;
const dealing = () => performance.now() < dealBusyUntil;
// the original's waste pile looks hand-tossed: every card sits a few degrees off, differently each game
const wasteTilt = c => ((((c + 1) * 2654435761 + (S.seed || 0)) >>> 0) % 1000 / 1000 - .5) * 9;

let positions = {};   // card -> {x,y}
function render(instant, dealing) {
  if (!S || !cardEls.length) return;
  const g = layoutGeo();
  positions = {};
  const setCard = (c, x, y, z, faceUp, rot, tilt) => {
    const el = cardEls[c];
    el.style.visibility = '';
    if (instant) el.classList.add('nofx');
    place(el, x, y, z, faceUp ? sprName(c) : 'back', !instant && !dealing, rot, tilt);
    positions[c] = { x, y };
  };
  // slots
  for (let f = 0; f < 4; f++) place(slotEls['f' + f], g.foundP[f].x, g.foundP[f].y, 0, 'ph_' + ['ad', 'ah', 'as', 'ac'][f]);
  place(slotEls.stock, g.stockP.x, g.stockP.y, 0, 'deckholder');
  slotEls.stock.style.opacity = S.waste.length || S.stock.length ? 1 : .35;
  for (let t = 0; t < 7; t++) place(slotEls['t' + t], g.tabX(t), g.tabY, 0);
  if (winActive) return;
  // foundations
  S.found.forEach((p, f) => p.forEach((c, k) => setCard(c, g.foundP[f].x, g.foundP[f].y, 10 + k, true)));
  // stock
  S.stock.forEach((c, k) => setCard(c, g.stockP.x, g.stockP.y, 10 + k, false));
  // waste (fan the last `fan` cards in draw-3)
  const w = S.waste, nf = S.mode === 3 ? Math.min(Math.max(S.fan, 1), 3, w.length) : 1;
  w.forEach((c, k) => {
    const p = Math.max(0, k - (w.length - nf));   // 0..nf-1; buried cards sit under the first fanned one
    const wp = g.waste(p, nf);
    setCard(c, wp.x, wp.y, 10 + k, true, false, wasteTilt(c));
  });
  // tableau with compression to fit the screen
  S.tab.forEach((t, i) => {
    let dn = 7, upo = 18;
    const nDown = t.filter(c => !S.up[c]).length, nUp = t.length - nDown;
    const need = g.tabY + CH + nDown * dn + Math.max(0, nUp - 1) * upo;
    if (need > g.bottom && nUp > 1) upo = Math.max(9, (g.bottom - g.tabY - CH - nDown * dn) / (nUp - 1));
    const need2 = g.tabY + CH + nDown * dn + Math.max(0, nUp - 1) * upo;
    if (need2 > g.bottom && nDown) dn = Math.max(3, (g.bottom - g.tabY - CH - Math.max(0, nUp - 1) * upo) / nDown);
    let y = g.tabY;
    t.forEach((c, k) => {
      const up = S.up[c] && !dealing;            // while dealing, the top cards land face-down and flip after
      setCard(c, g.tabX(i), y, 100 + k, up, !up); y += S.up[c] ? upo : dn;
    });
  });
  if (dealing) {
    // like the original: cards stream out of the deck in an arc along the top, row by row across the
    // columns, then the top card of each column flips face-up from left to right
    const STEP = 34, FLY = 380, order = [];
    for (let r = 0; r < 7; r++) for (let j = r; j < 7; j++) order.push(S.tab[j][r]);
    const from = `translate3d(${px(g.stockP.x)},${px(g.stockP.y)},0)`;
    const landed = order.length * STEP + FLY;
    dealBusyUntil = performance.now() + landed + 7 * 90 + 300;
    cardEls.forEach(el => { el.getAnimations().forEach(a => a.cancel()); el.classList.add('nofx'); });
    order.forEach((c, i) => {
      const el = cardEls[c], p = positions[c], to = el.style.transform;
      const mid = `translate3d(${px(g.stockP.x + (p.x - g.stockP.x) * .55)},${px(g.stockP.y + (p.y - g.stockP.y) * .25 - 10)},0) rotate(${-8 + Math.random() * 6}deg)`;
      el.animate([{ transform: from }, { transform: mid, offset: .5 }, { transform: to }],
                 { duration: FLY, delay: i * STEP, easing: 'cubic-bezier(.3,.55,.35,1)', fill: 'backwards' });
      if (i % 3 === 0) setTimeout(() => sfx('place', { gain: .35, vary: .15, throttle: .08 }), i * STEP + FLY * .4);
    });
    setTimeout(() => cardEls.forEach(el => el.classList.remove('nofx')), 50);
    S.tab.forEach((t, i) => setTimeout(() => {
      if (!S || S.tab[i] !== t || !t.length) return;
      const c = top(t), p = positions[c];
      if (p && S.up[c]) place(cardEls[c], p.x, p.y, 100 + t.length - 1, sprName(c), true, false);
    }, landed + i * 90));
  } else if (instant) {
    void board.offsetWidth; cardEls.forEach(el => el.classList.remove('nofx'));
  }
}

// ---------- input: tap & drag ----------
function locate(c) {
  for (let i = 0; i < 7; i++) { const j = S.tab[i].indexOf(c); if (j >= 0) return { pile: 'tab', i, j }; }
  if (S.waste.includes(c)) return { pile: 'waste', i: 0, top: top(S.waste) === c };
  for (let f = 0; f < 4; f++) if (S.found[f].includes(c)) return { pile: 'found', i: f, top: top(S.found[f]) === c };
  return { pile: 'stock' };
}

let drag = null;
board.addEventListener('pointerdown', e => {
  if (!S || S.won || finishing || drag || dealing()) return;
  const r = board.getBoundingClientRect();
  const lx = (e.clientX - r.left) / U, ly = (e.clientY - r.top) / U;
  const g = layoutGeo();
  // stock area (including empty deck holder)
  if (lx >= g.stockP.x && lx <= g.stockP.x + CW && ly >= g.stockP.y && ly <= g.stockP.y + CH) { tapStock(); return; }
  const el = e.target.closest('.card'); if (!el) return;
  const c = +el.dataset.c; const src = locate(c);
  if (src.pile === 'stock') { tapStock(); return; }
  if (src.pile === 'waste' && !src.top) return;
  if (src.pile === 'found' && !src.top) return;
  if (src.pile === 'tab' && !S.up[c]) return;
  const cards = cardsAt(src);
  drag = { src, cards, sx: e.clientX, sy: e.clientY, moved: false, id: e.pointerId, base: cards.map(k => ({ ...positions[k] })) };
  board.setPointerCapture(e.pointerId);
});
board.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = (e.clientX - drag.sx) / U, dy = (e.clientY - drag.sy) / U;
  if (!drag.moved && Math.hypot(dx, dy) < 6) return;
  drag.moved = true;
  drag.cards.forEach((c, k) => { const el = cardEls[c]; el.classList.add('drag'); el.style.zIndex = 800 + k; el.style.transform = `translate3d(${px(drag.base[k].x + dx)},${px(drag.base[k].y + dy)},0)`; });
  drag.dx = dx; drag.dy = dy;
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  d.cards.forEach(c => cardEls[c].classList.remove('drag'));
  if (!d.moved) {
    const t = autoTarget(d.src);
    if (t) doMove(d.src, t); else nudge(d.cards);
    return;
  }
  // drop: pick the legal pile with the biggest overlap
  const g = layoutGeo();
  const cx = d.base[0].x + d.dx, cy = d.base[0].y + d.dy;
  const cands = [];
  for (let f = 0; f < 4; f++) cands.push({ dst: { pile: 'found', i: f }, x: g.foundP[f].x, y: g.foundP[f].y, h: CH });
  for (let t = 0; t < 7; t++) { const tt = S.tab[t]; const ly = tt.length ? positions[top(tt)].y : g.tabY; cands.push({ dst: { pile: 'tab', i: t }, x: g.tabX(t), y: ly, h: CH }); }
  let best = null, bestA = 0;
  for (const k of cands) {
    const ox = Math.max(0, Math.min(cx + CW, k.x + CW) - Math.max(cx, k.x));
    const oy = Math.max(0, Math.min(cy + CH, k.y + k.h) - Math.max(cy, k.y));
    const a = ox * oy;
    if (a > bestA && legal(d.src, k.dst)) { best = k; bestA = a; }
  }
  if (best) doMove(d.src, best.dst); else render();
}
board.addEventListener('pointerup', endDrag);
board.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) { drag.cards.forEach(c => cardEls[c].classList.remove('drag')); drag = null; render(); } });

function nudge(cards) {
  buzz('invalid');
  cards.forEach(c => { const el = cardEls[c]; el.classList.remove('hint'); void el.offsetWidth; el.classList.add('hint'); setTimeout(() => el.classList.remove('hint'), 1100); });
}

// ---------- hint ----------
// Asks the solver for the next move on a winning line; falls back to simple heuristics if it can't prove one.
let hinting = false;
async function showHint() {
  if (!S || S.won || finishing || dealing() || hinting || drag) return;
  hinting = true;
  const layoutKey = () => JSON.stringify([S.tab, S.waste, S.stock, S.found, S.up]);   // cards only (the clock ticks)
  const asked = layoutKey();
  const g = { tab: S.tab.map(t => t.slice()), down: S.tab.map(t => t.filter(c => !S.up[c]).length), stock: S.stock.slice(),
              waste: S.waste.slice(), found: S.found.map(f => f.length), mode: S.mode };
  const path = await Solver.run('hint', [g, HINT_BUDGET]);
  hinting = false;
  if (layoutKey() !== asked || current !== 'game') return;          // the player moved (or left) while we were thinking
  const h = (path && path.length && hintFromOp(path[0], g)) || heuristicHint();
  if (!h) { callout('No moves left'); buzz('invalid'); return; }
  flashHint(h);
}
function hintFromOp(u, g) {
  if (u[0] === 'tf') return { cards: [u[2]], found: (u[2] / 13) | 0 };
  if (u[0] === 'tt') { const [, a, b, n] = u; return { cards: S.tab[a].slice(S.tab[a].length - n), col: b }; }
  // talon plays: the card is T[p-1] in the solver's draw-order list (waste, then stock reversed)
  const T = g.waste.concat(g.stock.slice().reverse()), c = T[u[1] - 1];
  if (S.waste.length && top(S.waste) === c) return u[0] === 'wf' ? { cards: [c], found: (c / 13) | 0 } : { cards: [c], col: u[3] };
  return { stock: true };
}
function heuristicHint() {
  const srcs = [];
  if (S.waste.length) srcs.push({ pile: 'waste', i: 0 });
  S.tab.forEach((t, i) => { const j = t.findIndex(c => S.up[c]); if (j >= 0) { srcs.push({ pile: 'tab', i, j }); if (t.length - 1 > j) srcs.push({ pile: 'tab', i, j: t.length - 1 }); } });
  for (const src of srcs) { const c = cardsAt(src); if (c.length === 1) for (let f = 0; f < 4; f++) if (canFound(c[0], f)) return { cards: c, found: f }; }
  for (const src of srcs) {
    if (src.pile === 'tab' && src.j === 0 && rankOf(S.tab[src.i][0]) === 13) continue;   // king already at the bottom
    const t = autoTarget(src); if (t && t.pile === 'tab') return { cards: cardsAt(src), col: t.i };
  }
  if (S.stock.length || S.waste.length) return { stock: true };
  return null;
}
function flashHint(h) {
  const glow = el => { el.classList.remove('hint'); void el.offsetWidth; el.classList.add('hint'); setTimeout(() => el.classList.remove('hint'), 1100); };
  sfx('tap');
  if (h.stock) { glow(S.stock.length ? cardEls[top(S.stock)] : slotEls.stock); return; }
  h.cards.forEach(c => glow(cardEls[c]));
  setTimeout(() => {
    if (h.found != null) glow(S.found[h.found].length ? cardEls[top(S.found[h.found])] : slotEls['f' + h.found]);
    else glow(S.tab[h.col].length ? cardEls[top(S.tab[h.col])] : slotEls['t' + h.col]);
  }, 250);
}
function updateDailyTag() {
  const el = $('#dailytag'); if (!el) return;
  if (S && S.daily) {
    const [y, m, d] = S.daily.split('-').map(Number);
    el.textContent = 'Daily Deal · ' + new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ` · Draw ${S.mode}`;
    el.classList.remove('hidden');
  } else el.classList.add('hidden');
}

// ---------- dialog ----------
function dialog(title, text, btns) {
  $('#dlg-title').textContent = title; $('#dlg-text').textContent = text;
  const wrap = $('#dlg-btns'); wrap.innerHTML = '';
  btns.forEach(b => {
    const el = document.createElement('button');
    if (b.text) { el.className = 'txtbtn wide'; el.textContent = b.text; }   // styled like the original's art buttons
    else { el.className = 'imgbtn ' + (b.ok ? 'ok' : 'wide'); el.dataset.img = b.img; }
    wrap.appendChild(el); wireImgBtn(el, b.tap);
  });
  $('#dialog').classList.remove('hidden');
}
function closeDialog() { $('#dialog').classList.add('hidden'); }

// ---------- settings / stats / help ----------
function renderSettings() {
  $$('[data-flavor]').forEach(b => setBtnImg(b, b.dataset.flavor + (settings.flavor === b.dataset.flavor ? '-on' : '-off')));
  $$('[data-mode]').forEach(b => setBtnImg(b, 'draw' + b.dataset.mode + (settings.mode === +b.dataset.mode ? '-on' : '-off')));
  $('#opt-autofinish').checked = settings.autofinish;
  $('#opt-lefty').checked = settings.lefty;
  $('#opt-hires').checked = settings.hires;
  $('#opt-sound').checked = settings.sound; $('#opt-haptics').checked = settings.haptics; $('#opt-winnable').checked = settings.winnable; $('#opt-baby').checked = !!settings.baby;
  $('#opt-debugwin').checked = !!settings.debugWin;
  $('#opt-stars').checked = settings.stars !== false;
  [['back', Custom.back], ['bg', Custom.bg]].forEach(([k, u]) => {
    const row = $(`.custom-row[data-custom="${k}"]`);
    row.querySelector('.thumb').style.backgroundImage = u ? `url(${u})` : 'none';
    row.classList.toggle('set', !!u);
  });
  $('#mode-note').textContent = S && S.started && !S.won && S.mode !== settings.mode ? `Current game stays Draw ${S.mode}; Draw ${settings.mode} starts on your next deal.` : '';
}
function renderStats() {
  const row = (k, v) => `<div class="st-row"><span>${k}</span><span class="dots"></span><span>${v}</span></div>`;
  $('#stats-body').innerHTML = [1, 3].map(m => {
    const s = stats[m];
    return `<div class="st-mode">Draw ${m}</div>` + row('Games played', s.played) + row('Games won', s.won) +
      row('Win rate', s.played ? Math.round(s.won / s.played * 100) + '%' : '—') + row('Current streak', s.streak) +
      row('Best streak', s.bestStreak) + row('Fastest win', s.bestTime == null ? '—' : fmtTime(s.bestTime)) + row('Fewest moves', s.bestMoves ?? '—') + row('Best score', money(s.bestScore || 0));
  }).join('') + (() => {
    const d = stats.daily || {}, keys = Object.keys(d), t = todayStr();
    return `<div class="st-mode">Daily Deal</div>` + row('Daily deals won', keys.length) +
      row("Today's best (Draw 1)", d[t + '-d1'] ? money(d[t + '-d1']) : '—') + row("Today's best (Draw 3)", d[t + '-d3'] ? money(d[t + '-d3']) : '—');
  })();
}
function renderHelp() {
  const esc = s => s.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  $('#help-body').innerHTML = (window.HELP_TEXT || '').split(/\n+/).map(l => l.trim()).filter(Boolean)
    .map(l => /:$/.test(l) && l.length < 40 ? `<h3>${esc(l.slice(0, -1))}</h3>` : `<p>${esc(l)}</p>`).join('');
}

// ---------- backup / restore ----------
// A small JSON file with stats, settings, the game in progress and cached daily deals. On Android it goes
// through the system file picker (AndroidFiles bridge in MainActivity); in a browser, download / file input.
function backupData() {
  const daily = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('aws.daily.')) daily[k.slice(4)] = LS.get(k.slice(4)); } } catch (e) {}
  return { app: 'awesome-solitaire', version: 1, exported: new Date().toISOString(), stats, settings, game: S, daily };
}
function backupNote(t) { $('#backup-note').textContent = t; }
function exportBackup() {
  const text = JSON.stringify(backupData(), null, 1), name = `awesome-solitaire-backup-${todayStr()}.json`;
  if (window.AndroidFiles) { window.AndroidFiles.save(name, text); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  backupNote('Backup saved to your downloads.');
}
window.onBackupSaved = ok => backupNote(ok ? 'Backup saved.' : 'Backup not saved.');
function importBackup() {
  if (window.AndroidFiles) { window.AndroidFiles.open(); return; }
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = () => { const f = inp.files[0]; if (f) f.text().then(window.onBackupPicked); };
  inp.click();
}
window.onBackupPicked = text => {
  if (text == null) return;
  let d = null; try { d = JSON.parse(text); } catch (e) {}
  if (!d || d.app !== 'awesome-solitaire' || !d.stats || !d.stats[1] || !d.stats[3]) { backupNote("That file isn't an Awesome Solitaire backup."); return; }
  const when = d.exported ? new Date(d.exported).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'an earlier date';
  dialog('Restore backup?', `Replace your stats, settings and saved game with the backup from ${when}?`, [
    { text: 'Restore', tap: () => { closeDialog(); restoreBackup(d); } },
    { img: 'cancel', wide: true, tap: closeDialog }]);
};
function restoreBackup(d) {
  stats = Object.assign({ 1: blankStats(), 3: blankStats(), daily: {} }, d.stats);
  [1, 3].forEach(m => stats[m] = Object.assign(blankStats(), stats[m]));
  LS.set('stats', stats);
  if (d.settings) { Object.assign(settings, d.settings); saveSettings(); }
  if (window.Sfx) Sfx.enabled = settings.sound; if (window.Haptic) Haptic.enabled = settings.haptics;
  Object.entries(d.daily || {}).forEach(([k, v]) => LS.set(k, v));
  if (d.game && d.game.tab && d.game.found) { S = d.game; undoStack = []; save(); setMult(S.mult || 1); updateHud(true); updateDailyTag(); }
  applyTheme(); sizeUp(); renderStats(); renderSettings();
  backupNote('Backup restored.');
}

// ---------- wiring ----------
function wire() {
  wireImgBtn($('#mi-play'), () => {
    const fresh = !S || S.won || (!S.started && S.mode !== settings.mode);
    show('game', true, () => { if (fresh) newGame('new'); checkAutoFinish(); });
  });
  wireImgBtn($('#mi-settings'), () => show('settings', true));
  wireImgBtn($('#mi-stats'), () => show('stats', true));
  wireImgBtn($('#mi-help'), () => show('help', true));
  $('#mi-info').addEventListener('click', () => show('info', true));
  $$('.back').forEach(b => wireImgBtn(b, () => show('menu', true)));
  $$('[data-flavor]').forEach(b => b.addEventListener('click', () => { if (window.Sfx) Sfx.drawMode(1); settings.flavor = b.dataset.flavor; saveSettings(); applyTheme(); renderSettings(); }));
  $$('[data-mode]').forEach(b => b.addEventListener('click', () => {
    settings.mode = +b.dataset.mode; saveSettings();
    if (window.Sfx) Sfx.drawMode(settings.mode);
    if (S && !S.started && S.mode !== settings.mode) newGame('new');
    renderSettings();
  }));
  $('#opt-autofinish').addEventListener('change', e => { settings.autofinish = e.target.checked; saveSettings(); });
  $('#opt-lefty').addEventListener('change', e => { settings.lefty = e.target.checked; saveSettings(); });
  $('#opt-hires').addEventListener('change', e => { settings.hires = e.target.checked; saveSettings(); applyTheme(); renderSettings(); });
  $('#opt-sound').addEventListener('change', e => { settings.sound = Sfx.enabled = e.target.checked; saveSettings(); });
  $('#opt-stars').addEventListener('change', e => { settings.stars = e.target.checked; saveSettings(); applyTheme(); });
  $$('.custom-row').forEach(row => {
    const k = row.dataset.custom;
    row.querySelector('.pick').addEventListener('click', () => { sfx('tap'); customNote(''); pickCustom(k); });
    row.querySelector('.clear').addEventListener('click', () => { sfx('tap'); if (setCustom(k, null)) customNote(k === 'back' ? 'Card back reset.' : 'Background reset.'); });
  });
  wireCropper();
  $('#opt-debugwin').addEventListener('change', e => { settings.debugWin = e.target.checked; saveSettings(); });
  $('#opt-haptics').addEventListener('change', e => { settings.haptics = Haptic.enabled = e.target.checked; saveSettings(); buzz('place'); });
  $('#opt-winnable').addEventListener('change', e => { settings.winnable = e.target.checked; saveSettings(); if (e.target.checked) prefetchWinnable(settings.mode); });
  $('#opt-baby').addEventListener('change', e => { settings.baby = e.target.checked; saveSettings(); if (e.target.checked) prefetchWinnable(settings.mode); });
  $('#btn-hint').addEventListener('click', showHint);
  wireImgBtn($('#backup-stats'), exportBackup);
  wireImgBtn($('#restore-stats'), importBackup);
  wireImgBtn($('#reset-stats'), () => dialog('Reset stats?', 'This sets every statistic back to zero, including daily deal results. Your settings and the game in progress are kept.', [
    { img: 'reset-button', wide: true, tap: () => { stats = { 1: blankStats(), 3: blankStats(), daily: {} }; LS.set('stats', stats); closeDialog(); renderStats(); backupNote('Stats reset.'); } },
    { img: 'cancel', wide: true, tap: closeDialog }]));
  $('#btn-menu').addEventListener('click', () => { if (dealing()) return; stopFx(); show('menu', true); });
  $('#btn-undo').addEventListener('click', () => { if (!finishing && !dealing()) undo(); });
  $('#btn-deal').addEventListener('click', () => {
    if (finishing || dealing()) return;
    const inProgress = S && S.started && !S.won;
    const go = kind => () => { closeDialog(); if (inProgress && !S.debug) { stats[S.mode].streak = 0; LS.set('stats', stats); } newGame(kind); };
    const btns = [{ img: 'newgame', wide: true, tap: go('new') }];
    if (S && S.deck && S.started) btns.push({ text: 'Restart Deal', tap: go('restart') });
    btns.push({ text: S && S.daily === todayStr() ? 'Daily Deal ✓' : 'Daily Deal', tap: go('daily') });
    btns.push({ img: 'cancel', wide: true, tap: closeDialog });
    dialog('New game?', inProgress ? 'This one will count as a loss.' : '', btns);
  });
  wireImgBtn($('#btn-autofinish'), runAutoFinish);
  addEventListener('resize', () => { $$('.stars').forEach(el => el._tw = 0); sizeUp(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && S) save(); });
  addEventListener('pagehide', () => { if (S) save(); });
}

// ---------- parallax star layers (drift, sped up / slowed by tilting) ----------
const Stars = (() => {
  const tilt = { x: 0, y: 0 }, base = { g: null, b: null };
  let ang = Math.random() * Math.PI * 2, last = 0, raf = 0;
  // tilt is followed by a critically damped spring, so star motion always eases in and out (no kicks)
  const smooth = { x: 0, y: 0, vx: 0, vy: 0 }; let speedMult = 1;
  const SPRING = 4;                                           // rad/s; settles in about 1.2s, like the original
  const off = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  // star textures are 1024x1024; like the original, one tile spans about two screens. The far layer is
  // smaller and slower; nudge = how strongly it slides sideways when you tilt across the drift
  // drift speeds in points/s, measured from a recording of the original (~5 pt/s for the brighter layer)
  const LAYERS = [{ size: 640, speed: 2.5, nudge: 0.6 }, { size: 800, speed: 5, nudge: 1 }];
  const NUDGE = 0.30;                                        // full sideways tilt = 30% of the screen width
  addEventListener('deviceorientation', e => {
    if (e.gamma == null || e.beta == null) return;
    // Use the direction of "up" in screen coordinates rather than the raw angles: beta/gamma flip
    // abruptly when the phone is held near vertical (gimbal lock), but this vector stays continuous.
    const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
    const sideways = Math.sin(g) * Math.cos(b);           // + when the right edge dips
    const upright = Math.sin(b);                          // grows as the top edge lifts
    // front/back is measured from however the phone is usually held (slowly adapting)
    if (base.b == null) base.b = upright;
    base.b += (upright - base.b) * 0.0008;
    const cl = v => Math.max(-1, Math.min(1, v)), FULL = Math.sin(25 * Math.PI / 180);   // ~25 degrees = full effect
    tilt.x = cl(sideways / FULL); tilt.y = cl((upright - base.b) / FULL);
  });
  // Menu galaxy pan, measured from the original: the 1024x960 picture fills the screen's height (at 1.02x) and
  // slides from one side edge to the other and back at 0.54% of its width per second (~72s per sweep on an
  // iPod), only while the menu is showing
  const pan = { p: 0, dir: 1 };
  if (location.hash === '#test') window.__pan = pan;
  function panMenu(dt) {
    const el = $('.menu-bg'); if (!el) return;
    const sc = Math.max(innerHeight * 1.02 / 960, innerWidth * 1.3 / 1024);   // wide screens still get room to pan
    const w = 1024 * sc, h = 960 * sc, range = Math.max(0, w - innerWidth);
    pan.p += pan.dir * w * 0.00536 * dt;
    if (pan.p >= range) { pan.p = range; pan.dir = -1; } else if (pan.p <= 0) { pan.p = 0; pan.dir = 1; }
    el.style.backgroundSize = `${w.toFixed(1)}px ${h.toFixed(1)}px`;
    el.style.backgroundPosition = `${(-pan.p).toFixed(2)}px ${((innerHeight - h) / 2).toFixed(1)}px`;
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    if (current === 'menu') panMenu(dt);
    const scr = $('#' + current); if (!scr || !scr.querySelector('.stars')) return;
    if (current === 'game' && (!settings.stars || settings.flavor === 'mundane')) return;    // stars are hidden there
    ang += dt * 0.05 * Math.sin(t / 23000);                 // direction wanders slowly around the screen
    const dx = Math.cos(ang), dy = Math.sin(ang);
    // ease the raw sensor reading (removes jitter), then ease the speed toward its target
    const ease = tau => 1 - Math.exp(-dt / tau);
    for (const k of ['x', 'y']) {
      const v = 'v' + k;
      smooth[v] += (SPRING * SPRING * (tilt[k] - smooth[k]) - 2 * SPRING * smooth[v]) * dt;
      smooth[k] += smooth[v] * dt;
    }
    const along = smooth.x * dx + smooth.y * dy;             // tilting toward the motion speeds it up
    // continuous curve: full tilt against = 1/2 speed, level = 1x, full tilt with = 2x; never fully stops
    const target = Math.pow(2, along);
    speedMult += (target - speedMult) * ease(0.7);           // ~0.7s glide between speeds
    const mult = speedMult;
    // tilting across the drift slides the stars sideways (eased with the tilt), like they're rolling downhill
    const across = smooth.x * -dy + smooth.y * dx;
    const wrap = (v, m) => ((v % m) + m) % m;
    scr.querySelectorAll('.stars').forEach((el, i) => {
      const L = LAYERS[i] || LAYERS[0], tw = L.size * U, th = tw, o = off[i];
      o.x = wrap(o.x + dx * L.speed * mult * U * dt, tw); o.y = wrap(o.y + dy * L.speed * mult * U * dt, th);
      const n = across * NUDGE * innerWidth * L.nudge;
      const px = wrap(o.x - dy * n, tw), py = wrap(o.y + dx * n, th);
      if (el._tw !== tw) { el._tw = tw; el.style.width = (innerWidth + tw) + 'px'; el.style.height = (innerHeight + th) + 'px'; el.style.backgroundSize = `${tw}px ${th}px`; }
      el.style.transform = `translate3d(${(px - tw).toFixed(1)}px,${(py - th).toFixed(1)}px,0)`;
    });
  }
  return { start() { if (!raf) raf = requestAnimationFrame(frame); } };
})();

// Android back button hook (called from the native wrapper); returns true if handled
window.androidBack = function () {
  if (!$('#dialog').classList.contains('hidden')) { closeDialog(); return true; }
  if (!$('#cropper').classList.contains('hidden')) { closeCropper(); return true; }
  if (current === 'splash') return true;
  if (current !== 'menu') { stopFx(); show('menu', true); return true; }
  return false;
};

// ---------- boot ----------
makeEls();
wire();
renderHelp();
applyTheme();
S = LS.get('game', null);
if (!S || !S.tab) deal(); else { setMult(S.mult || 1); updateHud(true); }
updateDailyTag();
sizeUp();
startTimer();
Stars.start();
// splash: the original's AWESOME card, which turns over to become the menu
show('splash');
setTimeout(() => show('menu', true), 1300);
if (wantsSolvedDeal()) prefetchWinnable(settings.mode);
// test hook for the automated test suite; only present when the page is opened with #test
if (location.hash === '#test') window.__T = { get S() { return S; }, get positions() { return positions; }, get undoLen() { return undoStack.length; },
  get finishing() { return finishing; }, get current() { return current; }, get winActive() { return winActive; }, get U() { return U; }, get stats() { return stats; }, get turning() { return turning; },
  settings, Custom, setCustom, openCropper, finishCrop, Crop, autoTarget, cardsAt, legal, doMove, tapStock, undo, newGame, deal, dealing, layoutGeo, solvePlan, heuristicHint, show };
})();
