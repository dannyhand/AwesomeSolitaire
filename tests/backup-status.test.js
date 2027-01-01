// Tests for the note under the Back Up button, on the Mac and elsewhere. Run with: node --test tests/backup-status.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../www/game.js'), 'utf8');
const start = source.indexOf('function exportBackup()');
const end = source.indexOf('function importBackup()', start);
assert.ok(start >= 0 && end > start);
const exportSource = source.slice(start, end);

// exportBackup() cut out of game.js, with stand-ins for the page around it. mac: pretend to be in the Mac app.
// -> { context, notes: what the note has said so far }
function harness(mac) {
  const notes = [];
  const context = {
    window: { awesomeNativeMac: mac },
    backupData: () => ({}),   // an empty backup will do
    todayStr: () => '2026-01-01',   // the date in the file's name
    backupNote: note => notes.push(note),   // keeps what the note says
    document: {
      createElement: () => ({ click() {}, remove() {} }),   // the download link; clicking it does nothing
      body: { appendChild() {} },   // the link is never really added
    },
    URL: { createObjectURL: () => 'blob:backup', revokeObjectURL() {} },   // a made-up address for the file
    Blob,
    setTimeout() {},   // what's tidied up later isn't tested
  };
  vm.runInNewContext(exportSource, context);
  return { context, notes };
}

test('Mac backup waits for a successful save and reports cancellation', () => {
  const { context, notes } = harness(true);
  context.exportBackup();
  assert.equal(notes.at(-1), 'Choose where to save your backup.');
  context.window.onBackupSaved(false);
  assert.equal(notes.at(-1), 'Backup not saved.');
  context.window.onBackupSaved(true);
  assert.equal(notes.at(-1), 'Backup saved.');
});

test('browser and iOS backup retain their existing download message', () => {
  const { context, notes } = harness(false);
  context.exportBackup();
  assert.equal(notes.at(-1), 'Backup saved to your downloads.');
});
