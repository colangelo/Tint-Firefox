// Regression checks for background.js without a browser: readable text on every window colour, and a theme usage count
// that matches the open windows. Loads the scripts the manifest lists, in order. Run: node tests/theme-logic.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const painted = new Map();   // windowId -> colours of the last theme.update
const on = {};               // event name -> listener
const event = (name) => ({ addListener: (fn) => { on[name] = fn; } });
const context = vm.createContext({
  setTimeout, clearTimeout,
  browser: {
    theme: { update: async (id, theme) => { painted.set(id, theme.colors); }, onUpdated: event('themeUpdated') },
    sessions: { setWindowValue: async () => {}, removeWindowValue: async () => {}, getWindowValue: async () => {} },
    runtime: { onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed') },
    windows: { onCreated: event('created'), onRemoved: event('removed'), getAll: async () => [] },
    idle: { onStateChanged: event('idle') },
  },
});
for (const file of JSON.parse(read('manifest.json')).background.scripts) {
  vm.runInContext(read(file), context, { filename: file });
}
const themes = vm.runInContext('themeManager.themes', context);
const inUse = () => themes.reduce((sum, theme) => sum + theme.usage, 0);

// WCAG 2 contrast ratio, written out here so the check does not trust the code it checks
const luminance = (hex) => [1, 3, 5]
  .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

(async () => {
  // Every colour named in the popup, and a grid over all custom colours
  const colours = new Set(read('popup.js').match(/#[0-9a-f]{6}\b/gi));
  assert.ok(colours.size >= 60, `found only ${colours.size} preset colours`);
  for (let i = 0; i < 18 ** 3; i++) {
    const channels = [i % 18, Math.floor(i / 18) % 18, Math.floor(i / 324)].map((n) => n * 15);
    colours.add('#' + channels.map((n) => n.toString(16).padStart(2, '0')).join(''));
  }
  const unreadable = [];
  for (const color of colours) {
    await on.message({ action: 'setWindowColor', windowId: 1, color });
    const text = painted.get(1).toolbar_text;
    if (contrast(color, text) < 4.5) unreadable.push(`${text} on ${color}`);
  }
  assert.equal(unreadable.length, 0, `text under 4.5:1 on ${unreadable.length} colours, e.g. ${unreadable.slice(0, 5)}`);
  on.removed(1);

  // Pick and reset, then close: only open windows on an automatic colour count
  await on.created({ id: 2 });
  for (let i = 0; i < 3; i++) {
    await on.message({ action: 'setWindowColor', windowId: 2, color: '#ffffff' });
    assert.equal(inUse(), 0, 'a window with a picked colour still holds an automatic one');
    await on.message({ action: 'resetWindowColor', windowId: 2 });
    assert.equal(inUse(), 1, 'one window on an automatic colour must count once');
  }
  on.removed(2);
  assert.equal(inUse(), 0, 'a closed window still holds a colour');
  console.log(`PASS: readable text on ${colours.size} colours; theme count follows the windows`);
})().catch((error) => { console.error('FAIL:', error.message); process.exit(1); });
