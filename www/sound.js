// Sound effects and haptics.
// Every sound is synthesised here at start-up (noise bursts, thumps and bell tones), so there are no
// audio files and nothing to license. Haptics go through the Android app's native bridge
// (window.AndroidHaptics) when present, otherwise navigator.vibrate.
(function () {
  'use strict';
  let ctx = null, master = null;
  const buffers = {};
  const SR = 44100;

  // ---------- tiny synth toolkit (fills Float32Arrays) ----------
  const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));
  function make(dur, fill) {
    const n = Math.ceil(dur * SR), data = new Float32Array(n);
    fill(data, n);
    let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(data[i]));
    if (peak > 1) for (let i = 0; i < n; i++) data[i] /= peak;
    const b = ctx.createBuffer(1, n, SR); b.copyToChannel(data, 0); return b;
  }
  function noise(seed) { let s = seed || 1; return () => { s = (s * 16807) % 2147483647; return s / 1073741823.5 - 1; }; }
  // one-pole filters as closures
  const lp = f => { const a = Math.exp(-2 * Math.PI * f / SR); let y = 0; return x => (y = (1 - a) * x + a * y); };
  const hp = f => { const l = lp(f); return x => x - l(x); };
  // a struck bell / chime: a few inharmonic partials with their own decays
  function bell(data, start, freq, amp, decay) {
    const parts = [[1, 1, 1], [2.0, .45, .7], [3.01, .2, .45], [4.2, .08, .3]];
    const i0 = Math.floor(start * SR);
    for (let i = i0; i < data.length; i++) {
      const t = (i - i0) / SR; let v = 0;
      for (const [m, a, dk] of parts) v += a * Math.sin(2 * Math.PI * freq * m * t) * Math.exp(-t / (decay * dk));
      data[i] += amp * v * Math.min(1, t / .002);
    }
  }

  // RBJ biquad filters (much cleaner than one-pole for papery band-limited noise)
  function biquad(type, f, q) {
    const w = 2 * Math.PI * f / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q);
    let b0, b1, b2; const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
    if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; }
    else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; }
    else { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return x => { const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  }
  // a flurry of tiny clicks: the card's edge snapping off a thumb / the paper fibres flexing
  function clicks(d, start, count, span, amp, seed) {
    const r = noise(seed), h = biquad('hp', 3500, .7);
    for (let k = 0; k < count; k++) {
      const t0 = start + span * (k / count) + (r() + 1) * .0008, a = amp * (.45 + (r() + 1) * .28), i0 = Math.floor(t0 * SR);
      for (let i = 0; i < SR * .004 && i0 + i < d.length; i++) d[i0 + i] += h(r()) * a * Math.exp(-i / (SR * .00045));
    }
  }
  // shaped band-passed noise: puffs of air, the swish of a card, a dry tap on the table
  function swish(d, start, dur, f, q, amp, rise, seed) {
    const r = noise(seed), bp = biquad('bp', f, q), i0 = Math.floor(start * SR), n = Math.floor(dur * SR);
    for (let i = 0; i < n && i0 + i < d.length; i++) {
      const t = i / SR, e = t < rise ? Math.sin(Math.PI / 2 * t / rise) ** 2 : Math.exp(-(t - rise) / ((dur - rise) / 3));
      d[i0 + i] += bp(r()) * amp * e;
    }
  }
  function tap(d, start, f, decay, amp, seed) {
    const r = noise(seed), bp = biquad('bp', f, .9), l = biquad('lp', 5000, .7), i0 = Math.floor(start * SR);
    for (let i = 0; i < SR * decay * 6 && i0 + i < d.length; i++) d[i0 + i] += l(bp(r())) * amp * Math.exp(-i / (SR * decay));
  }

  const SOUNDS = {
    // card turned over: a short swish of air, the edge flicking off the thumb, a light papery landing
    flip: () => make(.1, d => { swish(d, 0, .06, 2600, .8, .55, .02, 7); clicks(d, .016, 6, .007, .9, 5); tap(d, .052, 1700, .0035, .5, 9); }),
    // card set down on the table: a dry, quick tap with a smaller settle right after (no drum body)
    place: () => make(.06, d => { tap(d, 0, 1300, .0028, 1, 3); tap(d, .0007, 3200, .0016, .45, 4); tap(d, .009, 1500, .0022, .28, 6); swish(d, 0, .03, 900, .7, .12, .002, 8); }),
    // card sliding across the felt: a soft, textured hiss that ends in a light tap
    slide: () => make(.18, d => { swish(d, 0, .15, 3000, 1.3, .5, .045, 11); swish(d, 0, .15, 5500, 2, .2, .05, 12); tap(d, .14, 1500, .0025, .45, 13); }),
    // drawing from the deck: a thumb flick and a quick swish
    draw: () => make(.07, d => { clicks(d, 0, 5, .005, .85, 19); swish(d, .002, .045, 3400, 1, .4, .012, 20); }),
    // a move that isn't allowed: a soft double bump
    invalid: () => make(.22, (d, n) => { for (let i = 0; i < n; i++) { const t = i / SR, t2 = t - .1;
      d[i] = Math.sin(2 * Math.PI * (210 - 70 * t) * t) * env(t, .003, .03) * .6 + (t2 > 0 ? Math.sin(2 * Math.PI * 170 * t2) * env(t2, .003, .035) * .5 : 0); } }),
    // UI buttons
    tap: () => make(.04, (d, n) => { for (let i = 0; i < n; i++) { const t = i / SR; d[i] = Math.sin(2 * Math.PI * 1900 * t) * env(t, .001, .006) * .5; } }),
    // the twinkle on a freshly turned card
    glint: () => make(.6, d => { bell(d, 0, 2637, .18, .35); bell(d, .07, 3520, .12, .3); }),
    // Hot Streak: a rising shimmer of chimes over sparkling noise
    hot: () => make(1.6, (d, n) => {
      const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
      scale.forEach((s, k) => bell(d, k * .055, 784 * Math.pow(2, s / 12), .22, .5));
      const r = noise(23), h = hp(5000);
      for (let i = 0; i < n; i++) { const t = i / SR; d[i] += h(r()) * env(t, .3, .45) * .12 * (1 + Math.sin(t * 60)) / 2; } }),
    // winning: a bright fanfare arpeggio and chord
    win: () => make(2.4, d => {
      [0, 4, 7, 12, 16].forEach((s, k) => bell(d, k * .11, 523 * Math.pow(2, s / 12), .3, .7));
      [12, 16, 19, 24].forEach(s => bell(d, .62, 523 * Math.pow(2, s / 12), .2, 1.1)); }),
  };
  // callout chimes rise in pitch with the streak ("3 in a row", "4 in a row", ...)
  function chime(level) {
    const key = 'chime' + level;
    if (!buffers[key]) {
      const base = 659 * Math.pow(2, Math.min(level, 8) * 2 / 12);
      buffers[key] = make(1.0, d => { [0, 4, 7].forEach((s, k) => bell(d, k * .07, base * Math.pow(2, s / 12), .28, .45)); });
    }
    return buffers[key];
  }

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = new AC({ latencyHint: 'interactive' });
    master = ctx.createGain(); master.gain.value = .8; master.connect(ctx.destination);
    for (const k in SOUNDS) buffers[k] = SOUNDS[k]();
  }
  // audio can only start after a touch
  ['pointerdown', 'touchstart', 'keydown'].forEach(ev => addEventListener(ev, init, { capture: true, passive: true }));

  let lastAt = {};
  function play(name, opts) {
    if (!Sfx.enabled || !ctx || ctx.state !== 'running') return;
    opts = opts || {};
    const now = ctx.currentTime;
    if (opts.throttle && lastAt[name] && now - lastAt[name] < opts.throttle) return;
    lastAt[name] = now;
    const buf = name === 'chime' ? chime(opts.level || 3) : buffers[name]; if (!buf) return;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; src.playbackRate.value = (opts.rate || 1) * (1 + (Math.random() - .5) * (opts.vary || .06));
    g.gain.value = opts.gain == null ? 1 : opts.gain;
    src.connect(g); g.connect(master); src.start(now + (opts.delay || 0));
  }
  const Sfx = window.Sfx = { enabled: true, play, init, _buffers: buffers };

  // ---------- haptics ----------
  // patterns: [on, off, on, ...] in ms, with a strength 1-255 per pulse
  const PATTERNS = {
    tap: [[8], [40]], place: [[12], [70]], flip: [[9], [45]], invalid: [[28, 45, 28], [140, 0, 110]],
    streak: [[16, 50, 22], [120, 0, 170]], hot: [[22, 45, 22, 45, 22, 45, 70], [150, 0, 180, 0, 210, 0, 255]],
    win: [[40, 70, 40, 70, 40, 90, 160], [160, 0, 190, 0, 220, 0, 255]],
  };
  function buzz(kind) {
    if (!Haptic.enabled) return;
    const p = PATTERNS[kind]; if (!p) return;
    const [times, amps] = p;
    try {
      if (window.AndroidHaptics) {
        // waveform: leading 0ms delay, then on/off pairs
        window.AndroidHaptics.pattern([0, ...times].join(','), [0, ...amps].join(','));
      } else if (navigator.vibrate) navigator.vibrate(times);
    } catch (e) {}
  }
  const Haptic = window.Haptic = { enabled: true, buzz };
})();
