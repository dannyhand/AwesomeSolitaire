// Sound effects and haptics.
// Sound: the CC0 card-slide sample in sound-data.js. Haptics go through the Android app's native bridge
// (window.AndroidHaptics) when present, otherwise navigator.vibrate.
(function () {
  'use strict';
  // One sound for everything: the CC0 "card-slide" sample (sound-data.js), played from different points
  // and at slightly different pitches so the snap lines up with what's happening on screen.
  let ctx = null, master = null, sample = null;
  // name -> where the snap should land after the event (s), pitch, volume
  const VOICES = {
    place: { lead: .12, rate: 1, gain: .9 },     // a card moving into place: snap as it arrives (~0.2s animation)
    flip: { lead: .1, rate: 1.06, gain: .75 },
    slide: { lead: .14, rate: .94, gain: .8 },   // undo / recycling the deck
    draw: { lead: .07, rate: 1.14, gain: .7 },
    tap: { lead: .015, rate: 1.22, gain: .45 },  // menu and buttons: snap right away
  };
  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC || !window.CARD_SOUND) return;
    ctx = new AC({ latencyHint: 'interactive' });
    master = ctx.createGain(); master.gain.value = .9; master.connect(ctx.destination);
    const bin = atob(window.CARD_SOUND.wav), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    ctx.decodeAudioData(bytes.buffer).then(b => { sample = b; }, () => {});
  }
  // audio can only start after a touch
  ['pointerdown', 'touchstart', 'keydown'].forEach(ev => addEventListener(ev, init, { capture: true, passive: true }));

  const lastAt = {};
  function play(name, opts) {
    const v = VOICES[name];
    if (!v || !Sfx.enabled || !ctx || !sample || ctx.state !== 'running') return;
    opts = opts || {};
    const now = ctx.currentTime;
    if (opts.throttle && lastAt[name] && now - lastAt[name] < opts.throttle) return;
    // a flip that comes with a draw or a move (the uncovered card) shouldn't play the sample twice
    if (name === 'flip' && now - (lastAt.any || -1) < .09) return;
    lastAt[name] = lastAt.any = now;
    const rate = v.rate * (opts.rate || 1) * (1 + (Math.random() - .5) * (opts.vary == null ? .08 : opts.vary));
    // start partway into the clip so the snap lands `lead` seconds from now (in sample time, scaled by pitch)
    const offset = Math.max(0, window.CARD_SOUND.snap - v.lead * rate);
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = sample; src.playbackRate.value = rate;
    g.gain.value = v.gain * (opts.gain == null ? 1 : opts.gain);
    src.connect(g); g.connect(master); src.start(now + (opts.delay || 0), offset);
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
