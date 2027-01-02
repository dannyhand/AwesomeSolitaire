(() => {
'use strict';

// ---------- sprite map ----------
// Where each picture starts in a card sheet, in pixels of the 1024-wide sheets. Cards are 88x128 there, twice their
// size on the board. "back" = the card back, "deckholder" = the empty deck, "ph_*" = the faded aces on the foundations.
const SPR = {"10s":[712,384],"jd":[0,512],"qh":[89,768],"6s":[356,384],"2d":[0,0],"8h":[534,256],"kh":[178,768],"ac":[267,640],"6d":[356,0],"3c":[89,128],"qc":[89,640],"jh":[0,768],"10h":[712,256],"2h":[0,256],"7c":[445,128],"kc":[178,640],"5s":[267,384],"7h":[445,256],"6h":[356,256],"9s":[623,384],"jc":[0,640],"2c":[0,128],"5d":[267,0],"9d":[623,0],"6c":[356,128],"as":[267,896],"4s":[178,384],"3s":[89,384],"deckholder":[890,0],"5h":[267,256],"qs":[89,896],"back":[801,0],"8s":[534,384],"ks":[178,896],"10d":[712,0],"4d":[178,0],"ph_ah":[356,768],"8d":[534,0],"5c":[267,128],"js":[0,896],"ph_ad":[356,512],"2s":[0,384],"ph_as":[356,896],"4h":[178,256],"9c":[623,128],"ad":[267,512],"7s":[445,384],"3d":[89,0],"ph_ac":[356,640],"9h":[623,256],"10c":[712,128],"qd":[89,512],"kd":[178,512],"7d":[445,0],"4c":[178,128],"ah":[267,768],"3h":[89,256],"8c":[534,128]};
// A card is a number from 0 to 51: suit * 13 + rank - 1, with the suits in SUITS order.
const SUITS = ['d', 'h', 's', 'c'];            // diamonds, hearts, spades, clubs: also the order of the foundations
const RANKS = ['a','2','3','4','5','6','7','8','9','10','j','q','k'];
const suitOf = c => Math.floor(c / 13);                  // 0-3, an index into SUITS
const rankOf = c => (c % 13) + 1;                        // 1 (ace) to 13 (king)
const isRed = c => suitOf(c) < 2;                        // diamonds and hearts
const sprName = c => RANKS[c % 13] + SUITS[suitOf(c)];   // the card's name in SPR, e.g. "10s"

// flavors: the original three, then ones made from your own pictures (tools/add_flavor.py). Those are listed in
// COVER_BG too, because their portrait background simply fills the screen.
const FLAVORS = ['awesome', 'lofi', 'mundane', 'aurora', 'depths'];
const COVER_BG = new Set(['aurora', 'depths']);
// Picture flavors share Awesome's card sheet; only their card-back picture is stored (img/back-<id>.jpg) and
// painted into the sheet when the flavor loads, the same way a Custom Card Back is.
const SHEET_OF = { aurora: 'awesome', depths: 'awesome' };
const BACK_ART = { aurora: 'back-aurora.jpg', depths: 'back-depths.jpg' };

const CW = 44, CH = 64;                          // card size in logical points (the original's 1x size)
const colX = i => 3 + i * 45;                    // left edge of column i on the portrait board

// ---------- persistence ----------
// localStorage with JSON values and an "aws." prefix on every key.
const LS = {
  // the value saved under k, or d if it's missing or can't be read
  get(k, d) { try { const v = localStorage.getItem('aws.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  // saves v under k -> false if it couldn't (storage is full or blocked); the game runs on either way
  set(k, v) { try { localStorage.setItem('aws.' + k, JSON.stringify(v)); return true; } catch (e) { console.error('Could not save ' + k + ':', e); return false; } }
};
// saved settings on top of the defaults (new players start on Draw 3)
const settings = Object.assign({ flavor: 'awesome', mode: 3, autofinish: false, lefty: false, hires: true, sound: true, haptics: true, winnable: false, winningHints: false, baby: false, stars: true }, LS.get('settings', {}));
if (!FLAVORS.includes(settings.flavor)) settings.flavor = 'awesome';
window.Sfx && (Sfx.enabled = settings.sound); window.Haptic && (Haptic.enabled = settings.haptics);
// sfx plays a sound and buzz a haptic pattern (sound.js). Card sounds only play while the game is on screen, so a
// redeal in the background, from Settings, stays silent.
const sfx = (n, o) => window.Sfx && (n === 'tap' || current === 'game') && Sfx.play(n, o), buzz = k => window.Haptic && Haptic.buzz(k);   // play a sound; play a haptic pattern
const HD = new Set(window.HD_FILES || []);   // files that have a high-res copy (hdlist.js)
// path of an image file: the high-res copy if that setting is on and there is one
const IMG = f => (settings.hires && HD.has(f) ? 'img/hd/' : 'img/') + f;
const saveSettings = () => LS.set('settings', settings);   // call after every settings change
// empty stats for one draw mode
const blankStats = () => ({ played: 0, won: 0, streak: 0, bestStreak: 0, bestTime: null, bestMoves: null, bestScore: 0 });
let stats = LS.get('stats', null) || { 1: blankStats(), 3: blankStats() };

// ---------- DOM ----------
const $ = s => document.querySelector(s);   // the first element matching a selector
const $$ = s => Array.from(document.querySelectorAll(s));   // all of them, as an array
const app = $('#app'), board = $('#board');
// U = CSS px per logical point for the game board; menus/panels use their own scale (Um), set as --u on #app.
// H = the window's height in those points. LAND = landscape (phones turned sideways, tablets): a wider board (BW_LAND
// points across instead of BW_PORTRAIT) with the foundations and the deck in side columns.
let U = 1, H = 480, LAND = false;
const BW_PORTRAIT = 320, BW_LAND = 484;
// Works out everything that depends on the window size (portrait or landscape, both scales, the background, the effects
// canvas) and redraws. Runs at start and on every resize.
function sizeUp() {
  LAND = innerWidth > innerHeight * 1.15;
  const Um = Math.min(innerWidth / 320, innerHeight / 480);
  U = LAND ? Math.min(innerWidth / BW_LAND, innerHeight / 320) : Um;
  H = innerHeight / U;
  app.style.setProperty('--u', Um + 'px');
  app.style.setProperty('--mt', Math.max(0, (innerHeight / Um - 360) / 2 - 10));
  const gs = $('#game').style; gs.setProperty('--u', U + 'px'); gs.setProperty('--bw', LAND ? BW_LAND : BW_PORTRAIT);
  app.classList.toggle('land', LAND);
  sizeBg();
  const fx = $('#fx'); const dpr = devicePixelRatio || 1;
  fx.width = innerWidth * dpr; fx.height = innerHeight * dpr;
  render(true);
}

// Sizes the game background. The original shows its 1024x960 texture at twice the screen width, anchored to the
// bottom-left (about 48 texels in); taller screens scale it up just enough to still fill the height.
function sizeBg() {
  const gb = $('.game-bg');
  if (Custom.bg || COVER_BG.has(settings.flavor)) { gb.style.backgroundSize = 'cover'; gb.style.backgroundPosition = 'center'; return; }   // a picture simply fills the screen
  const bw = Math.max(2 * innerWidth, innerHeight * 1024 / 960 + 0.06 * innerWidth);
  gb.style.backgroundSize = `${bw}px auto`; gb.style.backgroundPosition = `${(-bw * 48 / 1024).toFixed(1)}px 100%`;
}

// ---------- image buttons with pressed ("-on") art ----------
// shows the art file `name`.png on a button
function setBtnImg(el, name) { el.style.backgroundImage = `url(${IMG(name + '.png')})`; }
// Makes an art button work: it shows its pressed art while held (data-img-on, or data-img + "-on"), and a tap plays a
// sound, buzzes and calls onTap.
function wireImgBtn(el, onTap) {
  const base = el.dataset.img, on = el.dataset.imgOn || base + '-on';
  if (base) setBtnImg(el, base);
  el.addEventListener('pointerdown', () => { if (base) setBtnImg(el, on); });
  const up = () => { if (base) setBtnImg(el, base); };   // released or slid off: back to the normal art
  el.addEventListener('pointerup', up); el.addEventListener('pointerleave', up); el.addEventListener('pointercancel', up);
  el.addEventListener('click', e => { sfx('tap'); buzz('tap'); onTap(e); });
}

// ---------- screens ----------
let current = 'menu';   // id of the screen that's showing
let turning = false;   // true while one screen turns into another
// switches to a screen at once, refreshing the ones whose contents change
function activate(id) {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  current = id;
  if (id === 'game' && !dealing()) render(true);
  if (id === 'stats') renderStats();
  if (id === 'settings') renderSettings();
  Stars.wake();
}
let queuedShow = null;       // the latest show() asked for during a turn; it runs when the turn ends
// Goes to a screen, then calls `then`. `turn` uses the original's 3D card-turn: the old screen turns edge-on, then the
// new one turns in from there.
function show(id, turn, then) {
  if (turning) { queuedShow = [id, turn, then]; return; }      // finish the current turn first; latest request wins
  const from = $('#' + current);
  if (!turn || !from || current === id) { activate(id); then && then(); return; }
  turning = true;
  const P = 'perspective(1100px) ';
  from.animate([{ transform: P + 'rotateY(0deg)' }, { transform: P + 'rotateY(88deg)', filter: 'brightness(.35)' }],
               { duration: 240, easing: 'ease-in', fill: 'forwards' }).onfinish = e => {   // edge-on: swap screens
    activate(id); e.target.cancel();
    const to = $('#' + id);
    to.animate([{ transform: P + 'rotateY(-88deg)', filter: 'brightness(.35)' }, { transform: P + 'rotateY(0deg)', filter: 'brightness(1)' }],
               { duration: 320, easing: 'ease-out' }).onfinish = () => {      // facing us: done
      turning = false; then && then();
      if (queuedShow) { const q = queuedShow; queuedShow = null; show(...q); }
    };
  };
}

// ---------- theme ----------
// Applies the flavor, high-res and stars settings: the background, card sheet, card back, button art and the menu's
// spinning card.
function applyTheme() {
  const f = settings.flavor;
  app.classList.toggle('hd', !!settings.hires);
  app.classList.toggle('no-stars', !settings.stars);
  FLAVORS.forEach(n => app.classList.toggle('flavor-' + n, n === f));
  Stars.wake();
  $('.game-bg').style.backgroundImage = `url(${Custom.bg || IMG(`bg-${f}.jpg`)})`;
  sizeBg();
  $$('img').forEach(im => { const src = im.getAttribute('src') || ''; if (/^img\//.test(src)) im.src = IMG(src.replace(/^img\/(hd\/)?/, '')); });
  $$('[data-img]').forEach(el => setBtnImg(el, el.dataset.img));
  const mc = $('.menu-card-inner');
  // the menu card shows the card back, at (801,0) in the 1024 sheet: scale the sheet so its 88px fill the card's width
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
let sheetWant = null;   // the sheet applyTheme() last asked for; a patched copy that finishes late is dropped if it's no longer this one
// puts a card sheet (path or blob URL) on every card, the menu card and the win animation
function useSheet(u) {
  const sheet = `url(${u})`;
  app.style.setProperty('--sheet', sheet);
  $$('.face, .slot').forEach(el => el.style.backgroundImage = el.classList.contains('empty-col') ? 'none' : sheet);
  $('.menu-card-inner').style.backgroundImage = sheet;
  cardSheet.src = u;
}
const cardSheet = new Image();   // the current sheet as an image, for drawing cards on the win animation's canvas

// ---------- custom art (a picture from the phone, cropped in the app) ----------
// Stored on their own (not in settings), so backups stay small: the inside of the card back as a JPEG, and the
// game background as a JPEG cropped to the screen's shape.
// v goes up with every change, so sheets patched with an old picture aren't reused.
const Custom = { back: LS.get('customBack', null), bg: LS.get('customBg', null), v: 0 };
const sheetCache = {};   // patched sheets made so far, by key
// Copies card sheet `plain` with picture `art` painted inside the card back's cream border, which stays the flavor's.
// -> a promise for the copy's URL, or for the plain sheet if the copy can't be made. Remembered under `key`.
function sheetWithBack(plain, art, key) {
  if (sheetCache[key]) return sheetCache[key];
  return sheetCache[key] = new Promise(res => {
    const a = new Image(), b = new Image(); let n = 0;
    const done = () => {   // runs as each picture loads; does the work once both are in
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
    a.onload = b.onload = done; a.onerror = b.onerror = () => res(plain);   // a picture is missing: use the plain sheet
    a.src = plain; b.src = art;
  });
}
// Saves a custom 'back' or 'bg' picture and shows it (null removes it). -> false if there's no room to store it.
function setCustom(kind, dataUrl) {
  const key = kind === 'back' ? 'customBack' : 'customBg';
  try {
    if (dataUrl) localStorage.setItem('aws.' + key, JSON.stringify(dataUrl)); else localStorage.removeItem('aws.' + key);
  } catch (e) { customNote("Couldn't save that picture (not enough storage)."); return false; }
  Custom[kind] = dataUrl; Custom.v++;
  applyTheme(); renderSettings();
  return true;
}
// sets the status line under the custom art settings
function customNote(t) { $('#custom-note').textContent = t || ''; }

// Picks an image (the Android wrapper answers the file input with the system picker) and opens the cropper.
function pickCustom(kind) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) openCropper(kind, f); };   // a picture was chosen
  inp.click();
}
// The crop screen. Its frame has the shape of the card back (inside the border) or of the screen; drag to move the
// picture, pinch or scroll to zoom. The picture always covers the frame.
//   s = CSS px per picture px, (cx, cy) = the picture point at the frame's center, fw x fh = the frame in CSS px,
//   ptrs = fingers that are down, pinch = distance and midpoint of the last two-finger move
const Crop = { kind: null, img: null, url: null, s: 1, cx: 0, cy: 0, fw: 0, fh: 0, ptrs: new Map(), pinch: null };
// opens the crop screen on a picture file
function openCropper(kind, file) {
  closeCropper();
  const img = new Image(); Crop.url = URL.createObjectURL(file);
  img.onload = () => {   // ready: show it, centered
    Crop.kind = kind; Crop.img = img;
    $('#crop-title').textContent = kind === 'back' ? 'Custom Card Back' : 'Custom Background';
    const el = $('#crop-img'); el.src = Crop.url;
    $('#cropper').classList.remove('hidden');
    layoutCropper(true);
  };
  // not something this browser can show (a HEIC on an old phone, a renamed file)
  img.onerror = () => { customNote("That file couldn't be opened as a picture."); URL.revokeObjectURL(Crop.url); Crop.url = null; };
  img.src = Crop.url;
}
// hides the crop screen and frees the picture
function closeCropper() {
  $('#cropper').classList.add('hidden');
  if (Crop.url) URL.revokeObjectURL(Crop.url);
  Object.assign(Crop, { kind: null, img: null, url: null, pinch: null }); Crop.ptrs.clear();
}
// the frame's shape (width / height): the inside of the card back, or the screen
function cropAspect() { return Crop.kind === 'back' ? 78 / 117.6 : innerWidth / innerHeight; }
// fits the frame in the view with some space around it; `reset` also centers the picture at its smallest size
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
// Moves the picture into place, after limiting the zoom (1x to 8x) and position so it still covers the frame.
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
// zooms by a factor of f around a point on screen (the frame's center if none is given)
function cropZoom(f, px, py) {
  const view = $('.crop-view').getBoundingClientRect();
  const ox = (px == null ? view.width / 2 : px - view.left) - view.width / 2, oy = (py == null ? view.height / 2 : py - view.top) - view.height / 2;
  const ix = Crop.cx + ox / Crop.s, iy = Crop.cy + oy / Crop.s;    // picture point under the fingers stays put
  Crop.s *= f; Crop.cx = ix - ox / Crop.s; Crop.cy = iy - oy / Crop.s;
  drawCropper();
}
// "Use": cuts out what's inside the frame, then saves and applies it as a JPEG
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
// connects dragging, pinching, scrolling and the buttons on the crop screen
function wireCropper() {
  const view = $('.crop-view'), pts = Crop.ptrs;
  view.addEventListener('pointerdown', e => { view.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); Crop.pinch = null; });
  // one finger drags the picture, two also zoom it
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
  const up = e => { pts.delete(e.pointerId); Crop.pinch = null; };   // a finger lifted: the rest start a new drag or pinch
  view.addEventListener('pointerup', up); view.addEventListener('pointercancel', up);
  view.addEventListener('wheel', e => { e.preventDefault(); cropZoom(Math.exp(-e.deltaY / 400), e.clientX, e.clientY); }, { passive: false });
  $('#crop-cancel').addEventListener('click', () => { sfx('tap'); closeCropper(); });
  $('#crop-ok').addEventListener('click', () => { sfx('tap'); finishCrop(); });
  addEventListener('resize', () => layoutCropper(false));
}

// ---------- game state ----------
// S is the game on the table (null if none has been dealt yet). It's plain data, saved as JSON after every move:
//   stock, waste, found (4 foundations), tab (7 columns): piles of cards, the last one on top
//   up[card]: is it face-up?      fan: how many waste cards are spread out
//   moves, time (seconds), score      run, runsHit, mult, x2Runs, earned: scoring, see scoreMove()
//   deck: the shuffle it was dealt from      mode: draw 1 or 3      daily: the date, for a daily deal
//   started: a move has been made      won      verified: the deal was proven winnable
//   restarted, debug: how it was dealt (Restart Deal, Debug Win)      seed: varies the tilt of the waste cards
//   initialHintPath: a winning line from the deal itself, if one was saved      hintPlan: see the hint section
//   verifiedCheckpoint: the last position known to be winnable, { key: its hintLayoutKey(), game: all of S as a string }
let S = null;
let undoStack = [];    // S before each move, as strings (the last 300)
let timerId = null;

// a fair random shuffle of the 52 cards
function newDeck() {
  const d = Array.from({ length: 52 }, (_, i) => i);
  const r = new Uint32Array(52); crypto.getRandomValues(r);
  for (let i = 51; i > 0; i--) { const j = r[i] % (i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

// ---------- solver (Web Worker): winnable, Baby Mode and daily deals, and hints ----------
// Runs solver.js in a worker so a long search never freezes the game (or on the page, if workers aren't allowed).
const Solver = (() => {
  let worker = null, seq = 0; const pending = {};      // pending: request id -> the function waiting for its answer
  // The jobs the solver can do, given KSolver. Copied into the worker as source code, so it can't use anything else here.
  const ops = K => ({
    // a random deal it can win, or { deck: null } if it can't prove any of 400
    winnable: ([mode, budget]) => { for (let n = 0; n < 400; n++) {
      const d = K.seededDeck(crypto.getRandomValues(new Uint32Array(1))[0]); if (K.solveDeck(d, mode, budget)) return { deck: d }; } return { deck: null }; },
    // the daily deal for a date
    daily: ([date, mode, budget]) => ({ result: K.dailyDeck(date, mode, budget) }),
    // a Baby Mode deal
    easy: ([mode]) => K.easyDeck(mode),
    // a winning line for a whole deal, or null: the Baby Mode player's if it wins, else the solver's
    dealPath: ([deck, mode, budget]) => ({ path: K.blindPath(K.start(deck, mode)) || K.solveDeck(deck, mode, budget, true) || null }),
    // a winning line if one turns up (the Baby Mode player's, else the solver's), otherwise just the next useful move.
    // When the line starts by drawing, a move that can be made right away is suggested instead, if the game can still be won
    // after it. cachedPath: a winning line that's already known. skipPreferences: take the line as it is, which is quicker.
    hint: ([g, budget, cachedPath, skipPreferences]) => {
      let path = cachedPath || K.blindPath(g) || K.solve(g, budget, true) || K.recoveryPath(g, budget);
      let next = null;
      if (!skipPreferences && path && path.length && (path[0][0] === 'wf' || path[0][0] === 'wt') && path[0][1] !== g.waste.length) {
        const candidates = K.preferredMoves(g);
        for (const candidate of candidates) {
          // the position after this move. partial: it splits a run without uncovering a hidden card, so it's only worth it
          // if the card it frees goes to its foundation next
          const after = { ...g, tab: g.tab.map(t => t.slice()), down: g.down.slice(), waste: g.waste.slice(), found: g.found.slice() };
          let partial = false;
          if (candidate[0] === 'tt') {
            const [, from, to, count] = candidate;
            after.tab[to].push(...after.tab[from].splice(-count));
            if (after.tab[from].length && after.down[from] === after.tab[from].length) after.down[from]--;
            else partial = true;
          } else if (candidate[0] === 'tf') {
            const from = candidate[1], card = after.tab[from].pop();
            after.found[(card / 13) | 0]++;
            if (after.tab[from].length && after.down[from] === after.tab[from].length) after.down[from]--;
          } else {
            const card = after.waste.pop();
            if (candidate[0] === 'wf') after.found[(card / 13) | 0]++;
            else after.tab[candidate[3]].push(card);
          }
          const continuation = K.blindPath(after) || K.solve(after, budget, true);
          if (continuation && (!partial || (continuation[0] && continuation[0][0] === 'tf' && continuation[0][1] === candidate[1]))) {
            path = [candidate, ...continuation]; break;
          }
        }
      }
      if (!path) next = K.nextMove(g);
      return { path: path || (next ? [next] : null), wins: !!path };
    },
  });
  // the worker's whole script: the solver, the jobs above, and a handler that runs them
  function source() {
    return `${KSolverFactory.toString()}\nconst K = KSolverFactory(self);\nconst ops = (${ops.toString()})(K);\n` +
      `onmessage = e => { try { postMessage({ id: e.data.id, r: ops[e.data.op](e.data.args) }); } catch (err) { postMessage({ id: e.data.id, error: String(err) }); } };`;
  }
  // a new worker; throws if the browser won't start one
  function makeWorker() {
    const url = URL.createObjectURL(new Blob([source()], { type: 'text/javascript' }));
    try { return new Worker(url); } finally { URL.revokeObjectURL(url); }
  }
  // the shared worker, started the first time it's needed; false if it can't be
  function get() {
    if (worker !== null) return worker;
    try {
      worker = makeWorker();
      worker.onmessage = e => {   // an answer: pass it on (null if that job failed)
        const f = pending[e.data.id]; delete pending[e.data.id];
        if (e.data.error) console.error('Solver operation failed:', e.data.error);
        if (f) f(e.data.error ? null : e.data.r);
      };
      worker.onerror = e => {   // the worker itself broke: fail everything waiting, and start a new one next time
        console.error('Solver worker failed:', e.message);
        worker.terminate(); worker = null;
        Object.keys(pending).forEach(id => { const f = pending[id]; delete pending[id]; f(null); });
      };
    } catch (e) { console.error('Could not start solver worker:', e); worker = false; }
    return worker;
  }
  // Runs one job -> a promise for its result, or for null if it failed. With timeoutMs it gets a worker of its own, which
  // is stopped after that long (null again), so an optional search can't hold up the shared one.
  function run(op, args, timeoutMs) {
    return new Promise(res => {
      if (timeoutMs) {
        let w;
        try { w = makeWorker(); }
        catch (e) { console.error('Could not start optional solver worker:', e); res(null); return; }
        let finished = false;
        // hands over the result and stops the worker; only the first call counts
        const done = result => {
          if (finished) return;
          finished = true; clearTimeout(timer); w.terminate(); res(result);
        };
        const timer = setTimeout(() => done(null), timeoutMs);
        w.onmessage = e => {   // the answer (null if the job failed)
          if (e.data.error) console.error('Optional solver operation failed:', e.data.error);
          done(e.data.error ? null : e.data.r);
        };
        w.onerror = e => { console.error('Optional solver worker failed:', e.message); done(null); };   // the worker broke
        try { w.postMessage({ id: 0, op, args }); }
        catch (e) { console.error('Could not send optional solver request:', e); done(null); }
        return;
      }
      const w = get();
      // workers aren't allowed: do the job on the page, right after this
      if (!w) { setTimeout(() => {
        try { res(ops(window.KSolver)[op](args)); }
        catch (e) { console.error('Solver operation failed:', e); res(null); }
      }, 0); return; }
      const id = ++seq; pending[id] = res;
      try { w.postMessage({ id, op, args }); }
      catch (e) { delete pending[id]; console.error('Could not send solver request:', e); res(null); }
    });
  }
  return { run };
})();
// How many search steps the solver gets before it gives up on a deal. Don't change DAILY_BUDGET lightly: it affects
// which deal a date gets, so phones on different versions would get different daily deals.
const WIN_BUDGET = 60000, DAILY_BUDGET = 100000, HINT_BUDGET = WIN_BUDGET;
// Backup deals for when the solver fails. All are winnable in both draw modes, and the easy ones suit Baby Mode too
// (tests/verified-deals-hints.test.js checks them).
const recoveryDeals = {
  winnable: [
    [24,44,23,10,43,31,50,41,6,29,35,22,40,34,11,3,49,33,8,14,4,27,45,38,30,7,21,16,12,1,36,37,25,47,2,17,39,9,15,5,20,19,42,18,51,28,13,46,48,26,0,32],
    [6,2,40,31,20,47,48,18,17,37,21,13,49,39,43,35,27,19,9,30,7,10,28,23,15,11,25,0,36,3,51,46,1,41,12,24,5,45,32,44,8,33,4,34,50,22,29,42,26,14,16,38],
    [15,35,47,50,12,2,5,4,21,17,6,20,42,51,33,13,26,38,39,14,44,40,29,10,19,27,41,34,0,31,25,16,45,9,24,43,32,30,18,28,48,8,23,11,7,46,49,36,3,22,1,37],
    [26,51,9,19,33,2,36,21,12,18,50,45,38,28,24,5,6,41,1,35,47,46,0,39,8,13,37,7,22,10,14,31,30,25,17,40,44,20,34,42,15,32,29,27,43,3,23,49,4,11,16,48],
  ],
  easy: [
    [13,33,34,44,18,27,25,17,0,22,15,8,51,24,37,42,23,40,2,31,20,6,43,32,4,35,30,19,26,38,12,14,41,21,47,49,29,1,36,46,50,10,9,39,11,7,45,48,3,16,5,28],
    [29,11,8,32,46,34,4,18,17,45,37,35,38,30,0,3,21,1,26,13,14,27,31,15,48,39,7,40,20,5,12,28,36,33,9,2,47,23,10,50,49,16,25,6,42,19,44,22,43,41,51,24],
    [34,38,26,32,51,31,19,17,11,18,50,42,33,9,1,5,36,46,41,25,47,43,35,40,14,2,10,44,4,48,39,23,3,20,24,22,27,0,37,8,7,16,13,21,6,30,45,28,29,15,49,12],
    [30,13,23,0,28,41,18,48,35,12,42,2,16,9,24,36,19,10,38,4,14,47,33,44,7,51,32,5,43,45,46,20,39,37,3,25,29,26,8,15,40,31,22,49,21,27,17,6,1,34,50,11],
  ],
};
// One of the backup deals, with its suits swapped at random (hearts with diamonds, spades with clubs, red with black),
// which keeps it winnable. Pass your own `random` to get a predictable pick.
function recoveryDeal(kind, random = Math.random) {
  const decks = recoveryDeals[kind], deck = decks[Math.floor(random() * decks.length)];
  const red = random() < .5 ? [0, 1] : [1, 0], black = random() < .5 ? [2, 3] : [3, 2];
  const suits = random() < .5 ? red.concat(black) : black.concat(red);
  return deck.map(c => suits[(c / 13) | 0] * 13 + c % 13);
}
// The next solved deal is worked out in the background, so New Game is instant. kind = 'winnable' or 'easy' (Baby Mode).
const prefetch = {}, suspendPrefetch = {};     // by kind + mode: the promised deal; and whether to stop trying after a failure
// starts on the next deal, unless one is already waiting
function prefetchDeal(kind, mode) { const k = kind + mode; if (!prefetch[k] && !suspendPrefetch[k]) prefetch[k] = Solver.run(kind, kind === 'easy' ? [mode] : [mode, WIN_BUDGET]); }
// The next solved deal; also starts on the one after it. A search that finds nothing is tried once more. After that, or
// if the solver fails, it's a backup deal. deferPrefetch: don't start on the one after it yet.
async function takeDeal(kind, mode, deferPrefetch = false) {
  const k = kind + mode;
  delete suspendPrefetch[k];
  prefetchDeal(kind, mode);
  let result = await prefetch[k]; prefetch[k] = null;
  if (kind === 'winnable') {
    if (result && !result.deck) result = await Solver.run('winnable', [mode, WIN_BUDGET]);
    result = result && result.deck;
  }
  if (!result) {
    suspendPrefetch[k] = true;
    console.warn('Could not generate a solved deal; using a preverified recovery deal:', kind);
    return recoveryDeal(kind);
  }
  if (!deferPrefetch) prefetchDeal(kind, mode);   // have the next one ready
  return result;
}
// Gets a deal ready for whichever setting is on (Baby Mode comes before Winnable). Not with Winnable and Winning-path
// hints only both on: those deals also need their winning line, and hints shouldn't have to wait for the next deal.
const prefetchWinnable = mode => {
  if (!(settings.winnable && settings.winningHints)) prefetchDeal(settings.baby ? 'easy' : 'winnable', mode);
};
// does New Game have to deal something that's known to be winnable?
const wantsSolvedDeal = () => settings.baby || settings.winnable;
// today's date where the player is, as YYYY-MM-DD
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// The daily deal for a date, remembered once it's been found. If the search comes up empty, the date picks a backup deal,
// so every device still gets the same one. null if the solver keeps failing.
async function dailyDeck(date, mode) {
  const key = `daily.${date}.d${mode}`, cached = LS.get(key, null);
  if (cached) return cached;
  let response = await Solver.run('daily', [date, mode, DAILY_BUDGET]);
  if (!response) response = await Solver.run('daily', [date, mode, DAILY_BUDGET]);
  if (!response) return null;
  let deck = response.result && response.result.deck;
  if (!deck) {
    let n = 0;
    const random = () => window.KSolver.hashStr(`recovery-${n++}-${date}-d${mode}`) / 4294967296;   // the same "random" numbers on every device
    deck = recoveryDeal('winnable', random);
    console.warn('Daily search exhausted; using a deterministic preverified recovery deal:', date, mode);
  }
  LS.set(key, deck);
  return deck;
}
let dealPending = false;   // true while newGame() waits for a deal
// Debug Win (not the solver's easyDeck, which is for Baby Mode): a deal that plays itself out. Columns hold A-7 of each
// suit in order (tap the top card and the next one up is uncovered), and the deck hands out 8-K in foundation order,
// arranged so the card on top of the waste is always the one to play in Draw 1 or Draw 3.
function easyDeck(mode) {
  const C = (suit, rank) => suit * 13 + rank - 1;                     // a card from its suit (0 d, 1 h, 2 s, 3 c) and rank
  const run = (suit, lo, hi) => { const r = []; for (let k = hi; k >= lo; k--) r.push(C(suit, k)); return r; };  // hi down to lo, bottom -> top
  const tab = [[C(1, 7)], [C(2, 7), C(2, 6)], [C(3, 7), C(3, 6), C(3, 5)], run(3, 1, 4), run(2, 1, 5), run(1, 1, 6), run(0, 1, 7)];
  const draw = []; for (let r = 8; r <= 13; r++) for (let su = 0; su < 4; su++) draw.push(C(su, r));
  if (mode === 3) for (let i = 0; i < draw.length; i += 3) draw.splice(i, 3, ...draw.slice(i, i + 3).reverse());
  const pops = []; for (let i = 0; i < 7; i++) for (let j = i; j < 7; j++) pops.push(tab[j][i]);
  return draw.slice().reverse().concat(pops.reverse());
}
// Deals a new game. kind: 'new' (random, unless Debug Win, Baby Mode or Winnable is on, checked in that order),
// 'restart' (the same cards again) or 'daily'. -> true once it's dealt; false if it couldn't be, which leaves the current
// game as it was. Does nothing if a deal is already on its way. With Winnable and Winning-path hints only both on, the
// deal's winning line is saved with it. A restart reuses that line, or looks for one if Winning-path hints only is on.
async function newGame(kind) {
  if (dealPending) return; dealPending = true;
  let deck = null, daily = null, mode = settings.mode, debug = false, verified = false, required = false, winningPath = null;
  const requireWinningPath = kind === 'new' && settings.winnable && settings.winningHints;
  const slow = setTimeout(() => callout('Shuffling…'), 450);
  try {
    if (kind === 'restart') {
      required = true;
      if (S && S.deck) {
        deck = S.deck.slice(); daily = S.daily || null; mode = S.mode; verified = !!S.verified;
        if (Array.isArray(S.initialHintPath) && S.initialHintPath.length) winningPath = S.initialHintPath;
      }
    }
    else if (kind === 'daily') { required = true; daily = todayStr(); deck = await dailyDeck(daily, mode); verified = !!deck; }
    else if (settings.debugWin) { deck = easyDeck(mode); debug = true; verified = true; settings.debugWin = false; saveSettings(); renderSettings(); }
    else if (settings.baby) { required = true; deck = await takeDeal('easy', mode, requireWinningPath); verified = !!deck; }
    else if (settings.winnable) { required = true; deck = await takeDeal('winnable', mode, requireWinningPath); verified = !!deck; }
    if (deck && verified && !winningPath && (requireWinningPath || (kind === 'restart' && settings.winningHints))) {
      // daily deals are proven with a bigger budget, so a restarted one needs the same one to find that win again
      const result = await Solver.run('dealPath', [deck, mode, daily ? DAILY_BUDGET : WIN_BUDGET]);
      if (result && Array.isArray(result.path) && result.path.length) winningPath = result.path;
      else { console.error('Could not retain a winning path for the requested deal.'); deck = null; required = true; }
    }
  } finally { clearTimeout(slow); dealPending = false; }
  if (required && !deck) {
    dialog('Unable to deal', 'Could not generate the requested deal. Your current game has not changed. Please try again.',
      [{ img: 'ok-button', ok: true, tap: closeDialog }]);
    return false;
  }
  deal(deck, daily, mode, verified, winningPath);
  if (debug) { S.debug = true; save(); updateDailyTag(); }
  if (kind === 'restart') { S.restarted = true; save(); }
  // the mode was switched again while we were shuffling: deal once more in the mode that's now chosen
  if (kind === 'new' && !S.started && S.mode !== settings.mode) newGame('new');
  return true;
}

// Puts a new game on the table from a shuffle (a random one if deckIn is empty), saves it and plays the deal animation.
// winningPath: a line that wins it, in the solver's format, for hints to follow.
function deal(deckIn, daily, mode, verified, winningPath = null) {
  stopFx();
  const deck = deckIn ? deckIn.slice() : newDeck();
  S = { stock: [], waste: [], found: [[], [], [], []], tab: [[], [], [], [], [], [], []], up: Array(52).fill(false),
        fan: 0, moves: 0, time: 0, score: 0, run: 0, runsHit: 0, mult: 1, x2Runs: 0, earned: {}, seed: Math.floor(Math.random() * 1e9),
        mode: mode || settings.mode, started: false, won: false, deck: deck.slice(), daily: daily || null, verified: !!verified };
  for (let i = 0; i < 7; i++) for (let j = i; j < 7; j++) S.tab[j].push(deck.pop());
  for (let i = 0; i < 7; i++) S.up[S.tab[i][S.tab[i].length - 1]] = true;
  S.stock = deck;
  if (winningPath) {
    S.initialHintPath = winningPath;
    S.hintPlan = { key: hintLayoutKey(S), next: null, path: winningPath, stock: false, unsure: false };
    rememberVerified();
  }
  undoStack = [];
  setMult(1); shownScore = 0; calloutQ.length = 0;
  save(); render(false, true); updateHud(true); updateDailyTag();
  if (wantsSolvedDeal()) prefetchWinnable(S.mode);
}

const snap = () => JSON.stringify(S);   // the whole game as a string, for undo
let saveWarning = false;   // has the player been told that saving isn't working?
// Saves the game, so it survives Android closing the app. Says so once if it can't (storage is full or blocked).
function save() {
  if (LS.set('game', S) === false) {
    if (!saveWarning) callout('Could not save your game');
    saveWarning = true;
  } else saveWarning = false;
}

// the first move turns a deal into a game that counts as played (except Debug Win games)
function markStarted() {
  if (!S.started) {
    S.started = true;
    if (S.debug) return;
    const st = stats[S.mode]; st.played++; LS.set('stats', stats);
  }
}

// the game clock: runs only while the game is on screen, and saves every 5 seconds
function startTimer() {
  clearInterval(timerId);
  timerId = setInterval(() => {
    if (current === 'game' && S && S.started && !S.won && !document.hidden) { S.time++; if (S.time % 5 === 0) save(); }
  }, 1000);
}
function fmtTime(t) { return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }   // seconds -> m:ss
// ---------- score, streaks & callouts ----------
// Rules reconstructed from a screen recording of the original (exact formulas weren't visible):
//   card from the waste onto the board 10,000 · onto a foundation 15,000 · board to board 2,000
//   board to foundation 15,000 · each card uncovered +5,000 · taking a card back off a foundation: 0
//   (move and foundation points are paid once per card, so moving cards back and forth earns nothing)
//   3rd+ consecutive play from the waste without drawing: +5,000 x (n+2) bonus  -> "n in a row!"
//   moving 3+ cards at once +12,000 -> "Solid" · a foundation play that uncovers a card +40,000 -> "Cunning!"
//   every second 3-in-a-row run turns on x2 ("Hot Streak!") for the rest of that run and the next one
let shownScore = 0, scoreAnim = 0;
const money = v => '$ ' + Math.round(v).toLocaleString('en-US');   // $ 12,000
// sets the score multiplier, and shows the x2 badge while it's on
function setMult(m) {
  if (S) S.mult = m;
  $('#x2').classList.toggle('hidden', m < 2);
  $('#score').classList.toggle('x2', m > 1);
}
// Scores a move by the rules above and queues its callouts. info: see commit(); reveals: how many cards it uncovered.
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
  const once = key => (S.earned[key] ? false : (S.earned[key] = true));   // true the first time only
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
// adds points, times the multiplier
function addPoints(pts) {
  S.score = Math.max(0, (S.score || 0) + (pts > 0 ? pts * (S.mult || 1) : pts));
}
// counts the score on screen up to the real one (`instant` jumps straight to it)
function updateHud(instant) {
  const target = S.score || 0;
  cancelAnimationFrame(scoreAnim);
  const el = $('#score');
  const paint = v => { el.textContent = money(v); el.classList.toggle('zero', v <= 0); };   // writes one value
  if (instant || Math.abs(target - shownScore) < 1) { shownScore = target; paint(target); return; }
  const from = shownScore, t0 = performance.now();
  // one frame of the count-up
  const step = t => { const k = Math.min(1, (t - t0) / 450); shownScore = from + (target - from) * (1 - Math.pow(1 - k, 3)); paint(shownScore); if (k < 1) scoreAnim = requestAnimationFrame(step); };
  scoreAnim = requestAnimationFrame(step);
}

// Callouts: text rises from the bar while the rainbow "colorFlare" sprite sweeps in behind it.
const calloutQ = []; let calloutBusy = false;
// Queues a callout; onStart runs when it appears. At most 2 ordinary ones wait (the oldest is dropped), so none is stale
// by the time it shows. Important ones (finished suits, Winner!, the score) always play: they carry the win show.
function callout(text, onStart, important) {
  if (!important && !onStart) { const waiting = calloutQ.filter(q => !q[2]); if (waiting.length >= 2) calloutQ.splice(calloutQ.indexOf(waiting[0]), 1); }
  calloutQ.push([text, onStart, important || !!onStart]);
  if (!calloutBusy) nextCallout();
}
// shows the next callout in the queue, and comes back for another 1.5 seconds later
function nextCallout() {
  const item = calloutQ.shift(); if (!item) { calloutBusy = false; return; }
  const [text, onStart] = item;
  calloutBusy = true;
  setTimeout(nextCallout, 1500);       // scheduled first, so nothing below can stall the queue
  try { if (typeof onStart === 'function') onStart(); } catch (e) {}
  if (text === 'Hot Streak!') buzz('hot');
  else if (text !== 'Shuffling…' && text !== NO_SURE_WIN && !onStart) buzz('streak');
  const box = $('#callout'), fl = box.querySelector('.flare'), tx = box.querySelector('.ctext');
  tx.textContent = text;
  fl.getAnimations().forEach(a => a.cancel()); tx.getAnimations().forEach(a => a.cancel());
  fl.animate([{ opacity: 0, transform: 'translate(-12%, 6%) scale(.9)' }, { opacity: .95, transform: 'translate(0,0) scale(1)', offset: .2 },
              { opacity: .9, offset: .65 }, { opacity: 0, transform: 'translate(4%, -2%) scale(1.02)' }], { duration: 1900, easing: 'ease-out' });
  tx.animate([{ opacity: 0, transform: 'translateY(160%)' }, { opacity: 1, transform: 'translateY(0)', offset: .18 },
              { opacity: 1, offset: .72 }, { opacity: 0 }], { duration: 2000, easing: 'ease-out' });
}

// Sparkles: glowing particles for the Hot Streak, the x2 badge, freshly uncovered cards and the win.
let sparkRAF = 0; const sparks = [];
const sparkImg = new Image(); sparkImg.src = 'img/particle-64.png';
const glowImg = new Image(); glowImg.src = 'img/star-64.png';
const SPARK_COLORS = [[255, 255, 255], [255, 120, 220], [120, 235, 255], [255, 255, 255]];
const tinted = {};
// the soft glow picture in a color, made once per color
function tintedGlow(rgb) {
  const key = rgb.join(); if (tinted[key]) return tinted[key];
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  x.drawImage(glowImg, 0, 0); x.globalCompositeOperation = 'source-atop'; x.fillStyle = `rgb(${key})`; x.fillRect(0, 0, 64, 64);
  return (tinted[key] = c);
}
// Animates the sparkles (on the #sparks canvas) until the last one is gone. Each one has x/y/vx/vy in device px, its age
// and lifespan in seconds (life, max), and maybe a path(t) it circles along until `release`, when it flies free.
function ensureSparkLoop() {
  if (sparkRAF) return;
  const cv = $('#sparks'), dpr = devicePixelRatio || 1;
  let last = performance.now();
  // one frame: moves, fades and draws every sparkle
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
// fits the sparkle canvas to the window, but not mid-sparkle unless it has to: resizing a canvas wipes it
function sizeSparks() {
  const cv = $('#sparks'), dpr = devicePixelRatio || 1;
  if (!sparks.length || cv.width !== Math.round(innerWidth * dpr)) { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; }
}
// Adds o.n sparkles around a point (screen CSS px, scattered over sx x sy). [min, max] ranges: speed and size in logical
// points, life in seconds. dir: which way they fly, in radians, give or take half of `fan`. delay: they appear over this
// many seconds. colors: used in turn. Optional: rise (extra lift), drag (how much speed they keep per second), halo (glow
// strength), hot (extra bright), normal (ordinary blending, for sparkles on top of cards).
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
// where the x2 badge is, in screen CSS px
const badgePos = () => { const left = (innerWidth - 320 * U) / 2; return { x: left + 16 * U, y: innerHeight - 24 * U }; };
// Hot Streak, as in the original: a dense, blazing cluster forms at the x2 badge and sweeps up and right
// along the rainbow for ~3s, then bursts into a wide field of twinkling sparkles that lingers ~8s
function sparkleBurst() {
  sizeSparks(); const dpr = devicePixelRatio || 1;
  const B = badgePos(), E = { x: B.x + 135 * U, y: B.y - 150 * U }, T = 2.9;
  const path = t => { const k = 1 - Math.pow(1 - Math.min(1, t / T), 2.2);   // where the cluster is after t seconds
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
const top = a => a[a.length - 1];   // the playable card of a pile
function canFound(c, fi) { return suitOf(c) === fi && rankOf(c) === S.found[fi].length + 1; }   // can card c go on foundation fi now?
// can card c go on column ti? An empty column only takes a king
function canTab(c, ti) {
  const t = S.tab[ti];
  if (!t.length) return rankOf(c) === 13;
  const tc = top(t);
  return S.up[tc] && isRed(tc) !== isRed(c) && rankOf(tc) === rankOf(c) + 1;
}

// A move goes from src to dst, both { pile: 'tab' | 'waste' | 'found', i: which one, j: position in the column (src) }.
// cardsAt gives the cards a move from src would take.
function cardsAt(src) {
  if (src.pile === 'tab') return S.tab[src.i].slice(src.j);
  if (src.pile === 'waste') return S.waste.length ? [top(S.waste)] : [];
  if (src.pile === 'found') return S.found[src.i].length ? [top(S.found[src.i])] : [];
  return [];
}
function legal(src, dst) {   // do the rules allow it?
  const cards = cardsAt(src); if (!cards.length) return false;
  if (dst.pile === src.pile && dst.i === src.i) return false;
  if (dst.pile === 'found') return cards.length === 1 && canFound(cards[0], dst.i);
  if (dst.pile === 'tab') return canTab(cards[0], dst.i);
  return false;
}

const SUIT_NAMES = ['Diamonds', 'Hearts', 'Spades', 'Clubs'];
// calls out a suit when its foundation is finished (lens: the foundations' sizes before the move)
function suitsCompleted(lens) { S.found.forEach((f, i) => { if (f.length === 13 && lens[i] < 13) callout(`${SUIT_NAMES[i]} complete!`, null, true); }); }
// Makes a move: fn moves the cards, then everything that follows from it happens here (uncovering cards, scoring, undo,
// saving, sound). info: { kind: 'draw' | 'recycle' | 'waste' | 'tabtab' | 'tofound' | 'fromfound', card, count, toFound }.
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

// moves cards from one pile to another; check legal() first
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

// draws 1 or 3 cards, or turns the waste over into a new deck when the deck is empty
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

// Where a tapped card should go: where the hint on screen says, else its foundation, else the next column that takes it
// (looking right first), else an empty column for a king. null if there's nowhere.
function autoTarget(src) {
  const cards = cardsAt(src); if (!cards.length) return null;
  const plan = S.hintPlan, hint = plan && plan.key === hintLayoutKey(S) && plan.hint;
  if (hint && hint.cards && hint.cards.length === cards.length && hint.cards.every((c, i) => c === cards[i])) {
    const dst = hint.found != null ? { pile: 'found', i: hint.found } : { pile: 'tab', i: hint.col };
    if (legal(src, dst)) return dst;
  }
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

function undo() {   // takes back the last move
  if (!undoStack.length || S.won) return;
  S = JSON.parse(undoStack.pop());
  unsureSeed = null;                   // so the next hint says whether this position has a sure win
  setMult(S.mult || 1); sfx('slide', { gain: .7 });
  save(); updateHud(); render();
  checkAutoFinish();
}

function afterMove() {   // did that win, or can the rest finish by itself?
  if (S.found.every(f => f.length === 13)) return win();
  checkAutoFinish();
}

// ---------- auto-finish ----------
// Can the rest play itself? Once no column card is face-down, tries it on a copy: cards to the foundations, turning the
// deck whenever that stalls. -> the steps if it wins (['tab' | 'waste', pile, foundation] or ['draw']), else null.
function solvePlan() {
  if (!S.tab.every(t => t.every(c => S.up[c]))) return null;
  const sim = JSON.parse(snap()); const steps = []; let idle = 0;
  const cf = (c, f) => suitOf(c) === f && rankOf(c) === sim.found[f].length + 1;   // canFound() for the copy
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
let plan = null, finishing = false;   // the steps found by solvePlan(); true while they're being played
// offers the Auto-finish button when the rest can play itself, or starts right away if that setting is on
function checkAutoFinish() {
  plan = S.won ? null : solvePlan();
  const btn = $('#btn-autofinish');
  if (plan && settings.autofinish) { btn.classList.add('hidden'); runAutoFinish(); }
  else btn.classList.toggle('hidden', !plan || finishing);
}
// plays the planned steps one after another (one Undo takes them all back)
function runAutoFinish() {
  if (!plan || finishing) return;
  finishing = true; $('#btn-autofinish').classList.add('hidden');
  undoStack.push(snap());
  const steps = plan.slice(); plan = null;
  const tick = () => {   // one step; stops early if the player leaves the game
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
// win() records the result and sets that off; winShow() is the card part.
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
// ends the win animation, and any card animation that's still running
function stopFx() {
  cancelAnimationFrame(fxRAF); fxRAF = 0; winActive = false;
  winTimers.forEach(clearTimeout); winTimers = [];
  cardEls.forEach(el => el.getAnimations().forEach(a => a.cancel()));
  const c = $('#fx'); c.getContext('2d').clearRect(0, 0, c.width, c.height);
}
const later = (ms, fn) => winTimers.push(setTimeout(fn, ms));   // setTimeout for the win animation, so stopFx() can cancel it
// measured from the original: cards fall ~73 pt/s (±25%), about a dozen on screen at once
const RAIN_SPEED = 73, GATHER_STEP = 52, FLING_STEP = 150;
// the cards' part of the win: gather, fling, rain (numbered below)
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
  // 3. rain: back in from the top at a random spot, tumbling, then wait offscreen and fall again.
  // This sends a card off to wait (`first`: it was only just flung, so it comes back sooner)
  const respawn = (f, first) => {
    f.phase = 'wait'; f.wait = first ? Math.random() * 12 : 8 + Math.random() * 26;
  };
  let last = performance.now();
  // one frame: moves and draws every flying card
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
// The board's elements, made once: one per card (cardEls[card]) and one outline per pile (slotEls: f0-f3, stock, t0-t6).
const cardEls = [];
const slotEls = {};
// creates those elements, once at the start
function makeEls() {
  for (let c = 0; c < 52; c++) {
    const el = document.createElement('div'); el.className = 'card'; el.dataset.c = c;
    el.face = document.createElement('div'); el.face.className = 'face'; el.appendChild(el.face);
    board.appendChild(el); cardEls.push(el);
  }
  // makes one outline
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
    return { BW: BW_LAND, topY, tabY: topY, bottom, tabX: i => side + i * 45,   // tabX: the left edge of column i
      foundP: [0, 1, 2, 3].map(f => ({ x: fx + (f % 2) * 48, y: topY + Math.floor(f / 2) * (CH + 8) })),
      stockP: { x: sx, y: topY }, waste: (p, n) => ({ x: sx, y: topY + CH + 10 + p * 16 }) };   // the waste fans out downward
  }
  const topY = 8 + Math.min(28, Math.max(0, (H - 480) * 0.12));
  return { BW: BW_PORTRAIT, topY, tabY: topY + CH + 12, bottom, tabX: colX,
    foundP: (lefty ? [3, 4, 5, 6] : [0, 1, 2, 3]).map(i => ({ x: colX(i), y: topY })),
    stockP: { x: colX(lefty ? 0 : 6), y: topY },
    waste: (p, n) => ({ x: lefty ? colX(1) + p * 13 : colX(5) - (n - 1 - p) * 13, y: topY }) };   // sideways, next to the deck, with the top card on the right
}

const px = v => (v * U).toFixed(2) + 'px';   // logical points -> CSS px
const sprPos = name => { const p = SPR[name]; return `${px(-p[0] / 2)} ${px(-p[1] / 2)}`; };   // the background-position that shows a picture from SPR
// Puts a card or outline at (x, y) in logical points and sets the picture it shows, flipping the card over if animateFlip.
// rot: face-down cards in the columns are drawn upside down (navy end up), like the original. tilt: degrees.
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
// Turns a card over in two halves: rotate edge-on showing the old side, swap the art, rotate back showing the new side.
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
  a.onfinish = () => {   // edge-on: swap sides
    face.style.backgroundPosition = face._target; face.classList.toggle('rot', face._rotTarget);
    const r1 = face._rotTarget ? 'rotate(180deg) ' : '';
    const b = face.animate([{ transform: r1 + axis + '(-90deg) scale(1.08)' }, { transform: r1 + axis + '(0deg) scale(1)' }], { duration: 130, easing: 'ease-out' });
    // done; show whatever the card should be by now, in case it changed during the flip
    b.onfinish = () => { face._flipping = false; face.style.backgroundPosition = face._target; face.classList.toggle('rot', face._rotTarget); };
  };
}
let dealBusyUntil = 0;   // when the deal animation ends
// is a deal being worked out or animated? Moves and buttons wait until it's done
const dealing = () => dealPending || performance.now() < dealBusyUntil;
// the original's waste pile looks hand-tossed: every card sits a few degrees off, differently each game
const wasteTilt = c => ((((c + 1) * 2654435761 + (S.seed || 0)) >>> 0) % 1000 / 1000 - .5) * 9;

let positions = {};   // where each card was last drawn: card -> { x, y } in logical points
// Draws the board from S. instant: put everything in place without sliding (a new screen or window size).
// dealing: play the deal animation.
function render(instant, dealing) {
  if (!S || !cardEls.length) return;
  const g = layoutGeo();
  positions = {};
  const setCard = (c, x, y, z, faceUp, rot, tilt) => {   // draws one card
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
    // once they've landed, the top card of each column flips face-up, left to right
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
// the pile a card is in, as a move's src (top: is it the playable one?), or { pile: 'stock' }
function locate(c) {
  for (let i = 0; i < 7; i++) { const j = S.tab[i].indexOf(c); if (j >= 0) return { pile: 'tab', i, j }; }
  if (S.waste.includes(c)) return { pile: 'waste', i: 0, top: top(S.waste) === c };
  for (let f = 0; f < 4; f++) if (S.found[f].includes(c)) return { pile: 'found', i: f, top: top(S.found[f]) === c };
  return { pile: 'stock' };
}

let drag = null;      // the cards in hand: { src, cards, where they and the finger started, moved: dragged or just a tap so far }
// touching the deck draws; touching a playable card picks it up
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
// the cards follow the finger, once it has moved far enough not to be a tap
board.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = (e.clientX - drag.sx) / U, dy = (e.clientY - drag.sy) / U;
  if (!drag.moved && Math.hypot(dx, dy) < 6) return;
  drag.moved = true;
  drag.cards.forEach((c, k) => { const el = cardEls[c]; el.classList.add('drag'); el.style.zIndex = 800 + k; el.style.transform = `translate3d(${px(drag.base[k].x + dx)},${px(drag.base[k].y + dy)},0)`; });
  drag.dx = dx; drag.dy = dy;
});
// finger up: a tap sends the cards where autoTarget() says, a drag drops them on the legal pile they cover most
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
// Android took the touch away: put the cards back
board.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) { drag.cards.forEach(c => cardEls[c].classList.remove('drag')); drag = null; render(); } });

// "that can't move": a buzz and a glow
function nudge(cards) {
  buzz('invalid');
  cards.forEach(c => { const el = cardEls[c]; el.classList.remove('hint'); void el.offsetWidth; el.classList.add('hint'); setTimeout(() => el.classList.remove('hint'), 1100); });
}

// ---------- hint ----------
// A hint follows a winning line when one is known. Otherwise it's the next useful move (KSolver.nextMove, which can't go
// in circles), with a note that a win isn't certain. The note shows once, then again after an undo or after leaving a
// winning line. With Settings -> Winning-path hints only, nothing but a winning line is suggested.
const NO_SURE_WIN = 'No sure win from here';
//   hinting: waiting for the solver      unsureSeed: the game (its S.seed) the note was last shown in
//   S.hintPlan: the line being followed: { key: the board it's for, next: the board once its hint is played,
//     path: the moves left, stock: the hint is to draw, unsure: it isn't a known win,
//     checked: moves already on the table were considered before drawing, hint: what was highlighted }
let hinting = false, unsureSeed = null;
// a board as a string, to tell whether it's still the one a hint was worked out for
const hintLayoutKey = g => JSON.stringify([g.tab, g.waste, g.stock, g.found, g.up, g.mode]);
// saves the current position as the last one known to be winnable
function rememberVerified() {
  const { verifiedCheckpoint, ...game } = S;
  S.verifiedCheckpoint = { key: hintLayoutKey(S), game: JSON.stringify(game) };
}
// is there a saved winnable position other than the current one?
function canReturnToVerified() {
  return !!(S && !S.won && S.verifiedCheckpoint && S.verifiedCheckpoint.game &&
    S.verifiedCheckpoint.key !== hintLayoutKey(S));
}
// The Return to verified position button: goes back to the last position known to be winnable, with the score, moves and time
// it had. Undo takes this back. Says so and changes nothing if the saved position can't be read.
function returnToVerified() {
  if (!canReturnToVerified()) return;
  const checkpoint = S.verifiedCheckpoint;
  let restored;
  try { restored = JSON.parse(checkpoint.game); }
  catch (e) {
    console.error('Could not restore verified checkpoint:', e);
    dialog('Recovery unavailable', 'The saved verified position could not be restored. Your current game has not changed.',
      [{ img: 'ok-button', ok: true, tap: closeDialog }]);
    return;
  }
  if (!restored || !restored.tab || !restored.found || hintLayoutKey(restored) !== checkpoint.key) {
    console.error('Invalid verified checkpoint.');
    dialog('Recovery unavailable', 'The saved verified position is invalid. Your current game has not changed.',
      [{ img: 'ok-button', ok: true, tap: closeDialog }]);
    return;
  }
  undoStack.push(snap()); if (undoStack.length > 300) undoStack.shift();
  // these are set after the deal's own checkpoint was saved, so carry them over from the game being played
  for (const flag of ['started', 'restarted', 'debug']) if (S[flag]) restored[flag] = true;
  S = restored; S.verifiedCheckpoint = checkpoint; unsureSeed = null;
  setMult(S.mult || 1); sfx('slide', { gain: .7 });
  save(); updateHud(); render(); updateDailyTag(); closeDialog(); checkAutoFinish();
}
// the hintLayoutKey() of the board after playing hint h
function hintNextLayout(h) {
  const g = { tab: S.tab.map(t => t.slice()), waste: S.waste.slice(), stock: S.stock.slice(),
              found: S.found.map(f => f.slice()), up: S.up.slice(), mode: S.mode };
  if (h.stock) {
    if (g.stock.length) {
      for (let n = Math.min(g.mode, g.stock.length); n > 0; n--) { const c = g.stock.pop(); g.up[c] = true; g.waste.push(c); }
    } else {
      while (g.waste.length) { const c = g.waste.pop(); g.up[c] = false; g.stock.push(c); }
    }
  } else {
    const src = locate(h.cards[0]);
    const cards = src.pile === 'tab' ? g.tab[src.i].splice(src.j) :
      [src.pile === 'found' ? g.found[src.i].pop() : g.waste.pop()];
    if (h.found != null) g.found[h.found].push(...cards); else g.tab[h.col].push(...cards);
    for (const t of g.tab) if (t.length && !g.up[top(t)]) g.up[top(t)] = true;
  }
  return hintLayoutKey(g);
}
// the Hint button: glows the next move, or explains why there isn't one
async function showHint() {
  if (!S || S.won || finishing || dealing() || hinting || drag) return;
  hinting = true;
  const asked = hintLayoutKey(S);
  const g = { tab: S.tab.map(t => t.slice()), down: S.tab.map(t => t.filter(c => !S.up[c]).length), stock: S.stock.slice(),
              waste: S.waste.slice(), found: S.found.map(f => f.length), mode: S.mode };
  const hintPlan = S.hintPlan;
  let path = null, failed = false, unsure = false, checked = true;
  if (hintPlan && (!settings.winningHints || !hintPlan.unsure)) {
    if (hintPlan.key === asked) path = hintPlan.path;
    else if (hintPlan.next === asked) path = hintPlan.path.slice(hintPlan.stock ? 0 : 1);
  }
  const cached = !!(path && path.length);
  if (cached) unsure = hintPlan.unsure;
  else {
    // daily deals are proven with a bigger budget, so their hints need the same one to find that win again
    const result = await Solver.run('hint', [g, S.daily ? DAILY_BUDGET : HINT_BUDGET, null, true]);
    failed = !result;
    path = result && result.path;
    unsure = !!result && !result.wins;
  }
  // The line starts by drawing: see if there's a move to make first that wins too. It gets 1.5 seconds, and without an answer
  // the hint is simply to draw.
  if (path && path.length && !unsure && (!cached || hintPlan.key !== asked || !hintPlan.checked) &&
      (path[0][0] === 'wf' || path[0][0] === 'wt') && path[0][1] !== g.waste.length) {
    let timeout;
    const result = await Promise.race([
      Solver.run('hint', [g, S.daily ? DAILY_BUDGET : HINT_BUDGET, path], 1500),
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), 1500); }),
    ]);
    clearTimeout(timeout);
    if (!result) { checked = false; console.warn('Could not check preferred moves; continuing with the saved winning path.'); }
    if (result && result.wins) path = result.path;
  }
  hinting = false;
  // the player moved, left, or opened a menu while we were thinking
  if (!S || hintLayoutKey(S) !== asked || current !== 'game' || dialogOpen()) return;
  let h = path && path.length && (!settings.winningHints || !unsure) ? hintFromOp(path[0], g) : null;
  if (h) {
    S.hintPlan = { key: asked, next: hintNextLayout(h), path, stock: !!h.stock, unsure, checked, hint: h };
    if (!unsure) unsureSeed = null;
    else if (unsureSeed !== S.seed) { unsureSeed = S.seed; callout(NO_SURE_WIN); }
  } else {
    const steps = solvePlan();
    if (steps && steps.length) {
      const step = steps[0];
      h = step[0] === 'draw' ? { stock: true } :
        { cards: [step[0] === 'tab' ? top(S.tab[step[1]]) : top(S.waste)], found: step[2] };
    }
    if (h) {
      unsure = false;
      // there's no line to follow here; this only remembers the move, so that tapping the card makes it
      S.hintPlan = { key: asked, next: hintNextLayout(h), path: [], stock: true, unsure: false, hint: h };
    } else if (S.hintPlan) { delete S.hintPlan; save(); }
  }
  if (h) { if (!unsure) rememberVerified(); save(); }
  if (!h) {
    if (failed) {
      dialog('Hint unavailable', 'The solver could not run. Please try again.',
        [{ img: 'ok-button', ok: true, tap: closeDialog }]);
      buzz('invalid'); return;
    }
    // only name things the player can do right now (Restart Deal isn't offered until a move has been made)
    const tries = [undoStack.length && 'Undo', S.verified && S.started ? 'Restart Deal' : 'New Game'].filter(Boolean).join(' or ');
    if (settings.winningHints) {
      const buttons = [];
      if (canReturnToVerified()) buttons.push({ text: 'Return to verified position', tap: returnToVerified });
      buttons.push({ img: 'ok-button', ok: true, tap: closeDialog });
      dialog('No winning path found', `Could not verify a winning path from this position. It may still be winnable. Try ${tries}, or turn off Winning-path hints only in Settings.`, buttons);
      buzz('invalid'); return;
    }
    const buttons = [];
    if (canReturnToVerified()) buttons.push({ text: 'Return to verified position', tap: returnToVerified });
    buttons.push({ img: 'ok-button', ok: true, tap: closeDialog });
    dialog('No useful moves', `${S.verified ? 'The original deal was winnable, but it' : 'It'} looks like there's no way forward from here. Try ${tries}.`, buttons);
    buzz('invalid'); return;
  }
  flashHint(h);
}
// What to point at for a solver move (listed at solve() in solver.js): { cards, and found or col as the target }.
// For a deck card that isn't on top of the waste yet it's { stock: true }: draw.
function hintFromOp(u, g) {
  if (u[0] === 'tf') return { cards: [u[2]], found: (u[2] / 13) | 0 };
  if (u[0] === 'ft') return { cards: [u[2]], col: u[3] };
  if (u[0] === 'tt') { const [, a, b, n] = u; return { cards: S.tab[a].slice(S.tab[a].length - n), col: b }; }
  // talon plays: the card is T[p-1] in the solver's draw-order list (waste, then stock reversed)
  const T = g.waste.concat(g.stock.slice().reverse()), c = T[u[1] - 1];
  if (S.waste.length && top(S.waste) === c) return u[0] === 'wf' ? { cards: [c], found: (c / 13) | 0 } : { cards: [c], col: u[3] };
  return { stock: true };
}
// shows a hint: glows the cards to move, then the place they go, or just the deck if it's time to draw
function flashHint(h) {
  // restarts the glow if it's already on
  const glow = el => { el.classList.remove('hint'); void el.offsetWidth; el.classList.add('hint'); setTimeout(() => el.classList.remove('hint'), 1100); };
  sfx('tap');
  if (h.stock) { glow(S.stock.length ? cardEls[top(S.stock)] : slotEls.stock); return; }
  h.cards.forEach(c => glow(cardEls[c]));
  // then the place they go
  setTimeout(() => {
    if (h.found != null) glow(S.found[h.found].length ? cardEls[top(S.found[h.found])] : slotEls['f' + h.found]);
    else glow(S.tab[h.col].length ? cardEls[top(S.tab[h.col])] : slotEls['t' + h.col]);
  }, 250);
}
// the "Daily Deal" line above the bar, for daily deals only
function updateDailyTag() {
  const el = $('#dailytag'); if (!el) return;
  if (S && S.daily) {
    const [y, m, d] = S.daily.split('-').map(Number);
    el.textContent = 'Daily Deal · ' + new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ` · Draw ${S.mode}`;
    el.classList.remove('hidden');
  } else el.classList.add('hidden');
}

// ---------- dialog ----------
// Opens the pop-up, replacing any that's open. Each button is { tap, and text for a plain button or img for an art one };
// ok: true makes it the small Okay button.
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
// closes the pop-up
function closeDialog() { $('#dialog').classList.add('hidden'); }
const dialogOpen = () => !$('#dialog').classList.contains('hidden');   // is a pop-up showing?

// ---------- settings / stats / help ----------
// makes the Settings screen match the settings
function renderSettings() {
  $$('[data-flavor]').forEach(b => setBtnImg(b.querySelector('.opt-art'), b.dataset.flavor + (settings.flavor === b.dataset.flavor ? '-on' : '-off')));
  $$('[data-mode]').forEach(b => setBtnImg(b.querySelector('.opt-art'), 'draw' + b.dataset.mode + (settings.mode === +b.dataset.mode ? '-on' : '-off')));
  $('#opt-autofinish').checked = settings.autofinish;
  $('#opt-lefty').checked = settings.lefty;
  $('#opt-hires').checked = settings.hires;
  $('#opt-sound').checked = settings.sound; $('#opt-haptics').checked = settings.haptics; $('#opt-winnable').checked = settings.winnable; $('#opt-baby').checked = !!settings.baby;
  $('#opt-winning-hints').checked = !!settings.winningHints;
  $('#opt-debugwin').checked = !!settings.debugWin;
  $('#opt-stars').checked = settings.stars !== false;
  [['back', Custom.back], ['bg', Custom.bg]].forEach(([k, u]) => {
    const row = $(`.custom-row[data-custom="${k}"]`);
    row.querySelector('.thumb').style.backgroundImage = u ? `url(${u})` : 'none';
    row.classList.toggle('set', !!u);
  });
  $('#mode-note').textContent = S && S.started && !S.won && S.mode !== settings.mode ? `Current game stays Draw ${S.mode}; Draw ${settings.mode} starts on your next deal.` : '';
}
// fills in the Stats screen
function renderStats() {
  const row = (k, v) => `<div class="st-row"><span>${k}</span><span class="dots"></span><span>${v}</span></div>`;   // one line: name, dots, value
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
// turns the original's plain-text help into paragraphs; short lines that end in a colon become headings
function renderHelp() {
  const esc = s => s.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));   // makes text safe to use as HTML
  $('#help-body').innerHTML = (window.HELP_TEXT || '').split(/\n+/).map(l => l.trim()).filter(Boolean)
    .map(l => /:$/.test(l) && l.length < 40 ? `<h3>${esc(l.slice(0, -1))}</h3>` : `<p>${esc(l)}</p>`).join('');
}

// ---------- backup / restore ----------
// A small JSON file with stats, settings, the game in progress and cached daily deals. On Android it goes
// through the system file picker (AndroidFiles bridge in MainActivity); elsewhere, a download and a file input.
function backupData() {   // everything that goes in the file
  const daily = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('aws.daily.')) daily[k.slice(4)] = LS.get(k.slice(4)); } } catch (e) {}
  return { app: 'awesome-solitaire', version: 1, exported: new Date().toISOString(), stats, settings, game: S, daily };
}
function backupNote(t) { $('#backup-note').textContent = t; }   // the status line under the backup buttons
// Back Up: saves the file
function exportBackup() {
  const text = JSON.stringify(backupData(), null, 1), name = `awesome-solitaire-backup-${todayStr()}.json`;
  if (window.AndroidFiles) { window.AndroidFiles.save(name, text); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  backupNote(window.awesomeNativeMac ? 'Choose where to save your backup.' : 'Backup saved to your downloads.');
}
// called by the Android and Mac apps once the file is saved (or the player backed out)
window.onBackupSaved = ok => backupNote(ok ? 'Backup saved.' : 'Backup not saved.');
// Restore: asks for a file, which then goes to onBackupPicked()
function importBackup() {
  if (window.AndroidFiles) { window.AndroidFiles.open(); return; }
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = () => { const f = inp.files[0]; if (f) f.text().then(window.onBackupPicked); };   // a file was chosen
  inp.click();
}
// checks a chosen file (its text, also handed over by the Android app) and asks before replacing anything
window.onBackupPicked = text => {
  if (text == null) return;
  let d = null; try { d = JSON.parse(text); } catch (e) {}
  if (!d || d.app !== 'awesome-solitaire' || !d.stats || !d.stats[1] || !d.stats[3]) { backupNote("That file isn't an Awesome Solitaire backup."); return; }
  const when = d.exported ? new Date(d.exported).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'an earlier date';
  dialog('Restore backup?', `Replace your stats, settings and saved game with the backup from ${when}?`, [
    { text: 'Restore', tap: () => { closeDialog(); restoreBackup(d); } },   // yes, go ahead
    { img: 'cancel', wide: true, tap: closeDialog }]);
};
// loads a backup: its stats, settings and game in progress replace the current ones, and its daily deals are added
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
// connects every button, setting and window event; runs once at the start
function wire() {
  wireImgBtn($('#mi-play'), () => {
    // swap an untouched deal if it doesn't suit the settings any more, but not cards the player asked for (daily, restart)
    const unproven = wantsSolvedDeal() && S && !S.verified && !S.daily && !S.restarted;
    const fresh = !S || S.won || (!S.started && (S.mode !== settings.mode || unproven));
    show('game', true, () => { if (fresh) newGame('new'); if (S) checkAutoFinish(); });
  });
  wireImgBtn($('#mi-settings'), () => show('settings', true));
  wireImgBtn($('#mi-stats'), () => show('stats', true));
  wireImgBtn($('#mi-help'), () => show('help', true));
  $('#mi-info').addEventListener('click', () => show('info', true));
  $$('.back').forEach(b => wireImgBtn(b, () => show('menu', true)));
  $$('[data-flavor]').forEach(b => b.addEventListener('click', () => { if (window.Sfx) Sfx.drawMode(1); settings.flavor = b.dataset.flavor; saveSettings(); applyTheme(); renderSettings(); }));
  // Draw 1 / Draw 3: a game nobody has started is dealt again in the new mode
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
  $('#opt-winning-hints').addEventListener('change', e => { settings.winningHints = e.target.checked; saveSettings(); });
  $('#opt-baby').addEventListener('change', e => { settings.baby = e.target.checked; saveSettings(); if (e.target.checked) prefetchWinnable(settings.mode); });
  $('#btn-hint').addEventListener('click', showHint);
  wireImgBtn($('#backup-stats'), exportBackup);
  wireImgBtn($('#restore-stats'), importBackup);
  wireImgBtn($('#reset-stats'), () => dialog('Reset stats?', 'This sets every statistic back to zero, including daily deal results. Your settings and the game in progress are kept.', [
    { img: 'reset-button', wide: true, tap: () => { stats = { 1: blankStats(), 3: blankStats(), daily: {} }; LS.set('stats', stats); closeDialog(); renderStats(); backupNote('Stats reset.'); } },   // yes, go ahead
    { img: 'cancel', wide: true, tap: closeDialog }]));
  $('#btn-menu').addEventListener('click', () => { if (dealing()) return; stopFx(); show('menu', true); });
  $('#btn-undo').addEventListener('click', () => { if (!finishing && !dealing()) undo(); });
  // the cards button: opens the New Game menu, with only the choices that make sense right now
  $('#btn-deal').addEventListener('click', () => {
    if (finishing || dealing()) return;
    const inProgress = S && S.started && !S.won;
    const previous = S;
    // a choice in the New Game menu; giving up a game breaks the streak, but only once the new one is really dealt
    const go = kind => async () => {
      closeDialog();
      if (await newGame(kind) && inProgress && !previous.debug) {
        stats[previous.mode].streak = 0; LS.set('stats', stats);
      }
    };
    const btns = [{ img: 'newgame', wide: true, tap: go('new') }];
    if (S && S.deck && S.started) btns.push({ text: 'Restart Deal', tap: go('restart') });
    const canReturn = canReturnToVerified();
    if (canReturn) btns.push({ text: 'Return to verified position', tap: returnToVerified });
    btns.push({ text: S && S.daily === todayStr() ? 'Daily Deal ✓' : 'Daily Deal', tap: go('daily') });
    btns.push({ img: 'cancel', wide: true, tap: closeDialog });
    dialog('New game?', inProgress ? (canReturn ? 'A new deal counts as a loss. Returning to the verified position does not.' : 'This one will count as a loss.') : '', btns);
  });
  wireImgBtn($('#btn-autofinish'), runAutoFinish);
  addEventListener('resize', () => { $$('.stars').forEach(el => el._tw = 0); sizeUp(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (S) save(); Stars.sleep(); } else Stars.wake(); });
  addEventListener('pagehide', () => { if (S) save(); });
}

// ---------- parallax star layers, and the menu's panning galaxy ----------
// The stars drift slowly, faster or slower as the phone is tilted along or against them.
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
  // tilting the phone moves the stars: turns how it's held into how far each way they should drift
  function onTilt(e) {
    if (e.gamma == null || e.beta == null) return;
    // Use the direction of "up" in screen coordinates rather than the raw angles: beta/gamma flip
    // abruptly when the phone is held near vertical (gimbal lock), but this vector stays continuous.
    const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
    const sideways = Math.sin(g) * Math.cos(b);           // + when the right edge dips
    const upright = Math.sin(b);                          // grows as the top edge lifts
    // front/back is measured from however the phone is usually held (slowly adapting)
    if (base.b == null) base.b = upright;
    base.b += (upright - base.b) * 0.0008;
    const cl = v => Math.max(-1, Math.min(1, v)), FULL = Math.sin(25 * Math.PI / 180);   // keeps v from -1 to 1; ~25 degrees = full effect
    tilt.x = cl(sideways / FULL); tilt.y = cl((upright - base.b) / FULL);
  }
  let tiltOn = false;
  // turns the motion sensor on or off; it's only listened to while stars are on screen, to save power
  function listenTilt(on) {
    if (on === tiltOn) return;
    tiltOn = on;
    if (on) addEventListener('deviceorientation', onTilt); else removeEventListener('deviceorientation', onTilt);
  }
  function starScreen() {   // the showing screen, if its stars are visible
    const scr = $('#' + current); if (!scr || !scr.querySelector('.stars')) return null;
    if (current === 'game' && (!settings.stars || settings.flavor === 'mundane')) return null;    // stars are hidden there
    return scr;
  }
  // Menu galaxy pan, measured from the original: the 1024x960 picture fills the screen's height (at 1.02x) and
  // slides from one side edge to the other and back at 0.54% of its width per second (~72s per sweep on an
  // iPod), only while the menu is showing
  const pan = { p: 0, dir: 1 };
  if (location.hash === '#test') window.__pan = pan;
  function panMenu(dt) {   // moves it on by dt seconds
    const el = $('.menu-bg'); if (!el) return;
    const sc = Math.max(innerHeight * 1.02 / 960, innerWidth * 1.3 / 1024);   // wide screens still get room to pan
    const w = 1024 * sc, h = 960 * sc, range = Math.max(0, w - innerWidth);
    pan.p += pan.dir * w * 0.00536 * dt;
    if (pan.p >= range) { pan.p = range; pan.dir = -1; } else if (pan.p <= 0) { pan.p = 0; pan.dir = 1; }
    el.style.backgroundSize = `${w.toFixed(1)}px ${h.toFixed(1)}px`;
    el.style.backgroundPosition = `${(-pan.p).toFixed(2)}px ${((innerHeight - h) / 2).toFixed(1)}px`;
  }
  // one frame: the galaxy on the menu, and the stars on whichever screen has them.
  // The loop stops itself when there is nothing to move (wake() restarts it).
  function frame(t) {
    const scr = document.hidden ? null : starScreen();
    listenTilt(!!scr);
    if (!scr && (document.hidden || current !== 'menu')) { raf = 0; last = 0; return; }
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    if (current === 'menu') panMenu(dt);
    if (!scr) return;
    ang += dt * 0.05 * Math.sin(t / 23000);                 // direction wanders slowly around the screen
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const ease = tau => 1 - Math.exp(-dt / tau);             // how far to glide this frame, for a time constant of tau s
    // the spring: follow the sensor smoothly, without its jitter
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
    const wrap = (v, m) => ((v % m) + m) % m;   // v into 0..m, so a layer can repeat forever
    scr.querySelectorAll('.stars').forEach((el, i) => {
      const L = LAYERS[i] || LAYERS[0], tw = L.size * U, th = tw, o = off[i];
      o.x = wrap(o.x + dx * L.speed * mult * U * dt, tw); o.y = wrap(o.y + dy * L.speed * mult * U * dt, th);
      const n = across * NUDGE * innerWidth * L.nudge;
      const px = wrap(o.x - dy * n, tw), py = wrap(o.y + dx * n, th);
      if (el._tw !== tw) { el._tw = tw; el.style.width = (innerWidth + tw) + 'px'; el.style.height = (innerHeight + th) + 'px'; el.style.backgroundSize = `${tw}px ${th}px`; }
      el.style.transform = `translate3d(${(px - tw).toFixed(1)}px,${(py - th).toFixed(1)}px,0)`;
    });
  }
  // starts the animation if it isn't running; call after anything that may bring stars or the menu into view
  const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
  // stops the animation and the motion sensor right away, for when the app goes to the background: no frames run there, so
  // frame() can't do it. wake() starts both again
  const sleep = () => { cancelAnimationFrame(raf); raf = 0; last = 0; listenTilt(false); };
  if (location.hash === '#test') window.__stars = { running: () => !!raf, tilt: () => tiltOn };   // for the tests: is the loop running, is the sensor on
  return { start: wake, wake, sleep };
})();

// The Android back button (MainActivity calls this): closes what's open, or goes to the menu. -> false on the menu, which
// closes the app. Does nothing during the splash.
window.androidBack = function () {
  if (!$('#dialog').classList.contains('hidden')) { closeDialog(); return true; }
  if (!$('#cropper').classList.contains('hidden')) { closeCropper(); return true; }
  if (current === 'splash') return true;
  if (current !== 'menu') { stopFx(); show('menu', true); return true; }
  return false;
};

// The Mac app's Settings menu item (WebGame.swift calls this): shows Settings from any screen, even the splash. -> false if
// something is in the way: a pop-up, the art editor, a deal or auto-finish.
window.openNativeSettings = function () {
  if (dialogOpen() || !$('#cropper').classList.contains('hidden') || dealing() || finishing) return false;
  if (current === 'splash' && turning) {
    $('#splash').getAnimations().forEach(animation => animation.cancel());
    turning = false;
    queuedShow = null;
  }
  stopFx();
  show('settings', false);
  return true;
};

// ---------- boot ----------
makeEls();
wire();
renderHelp();
applyTheme();
S = LS.get('game', null);
if (!S || !S.tab) { S = null; if (!wantsSolvedDeal()) deal(); }
else { setMult(S.mult || 1); updateHud(true); }
updateDailyTag();
sizeUp();
startTimer();
Stars.start();
// splash: the original's AWESOME card, which turns over to become the menu
show('splash');
setTimeout(() => { if (current === 'splash' && !turning) show('menu', true); }, 1300);
if (wantsSolvedDeal()) prefetchWinnable(settings.mode);
// test hook for the automated test suite; only present when the page is opened with #test
if (location.hash === '#test') window.__T = { get S() { return S; }, get positions() { return positions; }, get undoLen() { return undoStack.length; },   // getters, because these change during play
  get finishing() { return finishing; }, get current() { return current; }, get winActive() { return winActive; }, get U() { return U; }, get stats() { return stats; }, get turning() { return turning; },   // (the same)
  settings, Custom, setCustom, openCropper, finishCrop, Crop, autoTarget, cardsAt, legal, doMove, tapStock, undo, newGame, deal, dealing, layoutGeo, solvePlan, showHint, show };
})();
