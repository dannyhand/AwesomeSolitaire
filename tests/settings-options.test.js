// Tests for the Settings screen's flavor and game mode pictures, and for the star animation pausing when Stars are hidden. Run with: node --test tests/settings-options.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../www/game.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8');
const start = source.indexOf('function renderSettings()');
const end = source.indexOf('// fills in the Stats screen', start);
assert.ok(start >= 0 && end > start);

test('settings options render and update their selected artwork', () => {
  // a stand-in for one option button; art.image is the picture it shows
  const option = dataset => {
    const art = {};
    return { dataset, art, querySelector: selector => selector === '.opt-art' ? art : null };   // finds its picture
  };
  const modes = ['1', '3'].map(mode => option({ mode }));
  const flavors = ['awesome', 'lofi'].map(flavor => option({ flavor }));
  const controls = new Map();
  const row = { querySelector: () => ({ style: {} }), classList: { toggle() {} } };   // a row for your own art; not looked at
  const settings = { mode: 1, flavor: 'awesome' };
  const context = {
    settings, Custom: {}, S: null,
    $$: selector => selector === '[data-mode]' ? modes : flavors,   // finds the option buttons
    // finds anything else on the screen: the same made-up element each time it is asked for
    $: selector => {
      if (selector.startsWith('.custom-row')) return row;
      if (!controls.has(selector)) controls.set(selector, {});
      return controls.get(selector);
    },
    setBtnImg: (art, name) => { art.image = name; },   // notes the picture a button gets
  };
  vm.runInNewContext(source.slice(start, end), context);
  context.renderSettings();
  assert.deepEqual(modes.map(button => button.art.image), ['draw1-on', 'draw3-off']);
  assert.deepEqual(flavors.map(button => button.art.image), ['awesome-on', 'lofi-off']);

  settings.mode = 3;
  settings.flavor = 'lofi';
  context.renderSettings();
  assert.deepEqual(modes.map(button => button.art.image), ['draw1-off', 'draw3-on']);
  assert.deepEqual(flavors.map(button => button.art.image), ['awesome-off', 'lofi-on']);
});

test('Settings separates gameplay and app options, and Help explains hints', () => {
  const settings = html.match(/<section id="settings"[\s\S]*?<\/section>/)[0];
  const gameplay = settings.match(/<h2 class="label">Gameplay options<\/h2>([\s\S]*?)<h2 class="label">App options<\/h2>/)[1];
  const app = settings.match(/<h2 class="label">App options<\/h2>([\s\S]*)/)[1];
  // the switches in a part of the page, in order
  const ids = section => Array.from(section.matchAll(/<input type="checkbox" id="([^"]+)"/g), match => match[1]);

  assert.deepEqual(ids(gameplay), ['opt-autofinish', 'opt-winnable', 'opt-winning-hints', 'opt-baby', 'opt-debugwin']);
  assert.deepEqual(ids(app), ['opt-lefty', 'opt-stars', 'opt-sound', 'opt-haptics', 'opt-hires']);
  assert.match(html, /<div id="hint-help">\s*<h3>Hints<\/h3>/);
});

test('star loop and tilt sensor run only while stars or the menu are showing', () => {
  const from = source.indexOf('const Stars = (() => {');
  const to = source.indexOf('// The Android back button', from);
  assert.ok(from >= 0 && to > from);
  const queued = [], listeners = new Set();
  const layer = { style: {} };
  const screen = { querySelector: () => layer, querySelectorAll: () => [layer] };   // a screen whose stars are one layer
  const context = {
    current: 'game', settings: { stars: false, flavor: 'awesome' }, U: 1, innerWidth: 390, innerHeight: 844,
    document: { hidden: false }, location: { hash: '#test' }, window: {},
    $: selector => selector === '.menu-bg' ? { style: {} } : screen,   // every screen looks the same here
    requestAnimationFrame: cb => { queued.push(cb); return queued.length; },   // frames run only when tick() says so
    cancelAnimationFrame: () => { queued.length = 0; },   // at most one frame ever waits
    addEventListener: (type, fn) => { if (type === 'deviceorientation') listeners.add(fn); },   // keeps track of the tilt listener
    removeEventListener: (type, fn) => { if (type === 'deviceorientation') listeners.delete(fn); },   // and of its removal
  };
  vm.runInNewContext(source.slice(from, to) + '\nglobalThis.Stars = Stars;', context);
  const probe = context.window.__stars;
  let t = 0;
  const tick = () => { const cb = queued.shift(); if (cb) cb(t += 16); };   // runs the next frame, 16 ms on

  context.Stars.start(); tick();
  assert.equal(probe.running(), false, 'game with Stars off: no animation loop');
  assert.equal(listeners.size, 0, 'game with Stars off: no tilt listener');

  context.settings.stars = true; context.Stars.wake(); tick();
  assert.equal(probe.running(), true);
  assert.equal(listeners.size, 1);

  context.settings.flavor = 'mundane'; tick();
  assert.equal(probe.running(), false, 'Mundane hides the stars');
  assert.equal(listeners.size, 0);

  context.current = 'menu'; context.Stars.wake(); tick();
  assert.equal(probe.running(), true, 'menu keeps panning');
  assert.equal(listeners.size, 1);

  context.document.hidden = true; context.Stars.sleep();
  assert.equal(probe.running(), false, 'going to the background stops the loop without waiting for a frame');
  assert.equal(listeners.size, 0, '... and the tilt sensor');
  assert.equal(queued.length, 0);

  context.document.hidden = false; context.Stars.wake(); tick();
  assert.equal(probe.running(), true, 'coming back starts it again');
  assert.equal(listeners.size, 1);

  context.document.hidden = true; tick();
  assert.equal(probe.running(), false, 'hidden app stops the loop');
  assert.equal(listeners.size, 0);
  assert.equal(queued.length, 0);
});
