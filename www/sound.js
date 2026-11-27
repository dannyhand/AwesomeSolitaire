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

  const SOUNDS = {
    // card turning over: a crisp papery "fwip"
    flip: () => make(.11, (d, n) => { const r = noise(7), h = hp(1400), l = lp(7000);
      for (let i = 0; i < n; i++) { const t = i / SR; d[i] = l(h(r())) * env(t, .004, .022) * .9 + Math.sin(2 * Math.PI * 3100 * t) * env(t, .001, .006) * .15; } }),
    // card landing: soft snap with a little body
    place: () => make(.1, (d, n) => { const r = noise(3), l = lp(2600);
      for (let i = 0; i < n; i++) { const t = i / SR, f = 165 - 60 * Math.min(1, t / .04);
        d[i] = l(r()) * env(t, .001, .014) * .8 + Math.sin(2 * Math.PI * f * t) * env(t, .002, .03) * .55; } }),
    // card sliding across the table
    slide: () => make(.17, (d, n) => { const r = noise(11);
      let y = 0; for (let i = 0; i < n; i++) { const t = i / SR, f = 900 + 2600 * (t / .17), a = Math.exp(-2 * Math.PI * f / SR);
        y = (1 - a) * r() + a * y; d[i] = y * env(t, .045, .05) * .9; } }),
    // drawing from the deck: a lighter, higher flick
    draw: () => make(.08, (d, n) => { const r = noise(19), h = hp(2400);
      for (let i = 0; i < n; i++) { const t = i / SR; d[i] = h(r()) * env(t, .002, .016) * .8; } }),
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
  const Sfx = window.Sfx = { enabled: true, play, init };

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
