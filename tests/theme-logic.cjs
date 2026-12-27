// Regression checks for background.js without a browser: readable text on every window colour, and a theme usage count
// that matches the open windows, also after a restart. Loads the scripts the manifest lists, in order. Run: node tests/theme-logic.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const painted = new Map();   // windowId -> colours of the last theme.update
const on = {};               // event name -> listener
const event = (name) => ({ addListener: (fn) => { on[name] = fn; } });
const saved = new Map();     // what Firefox keeps per window over a restart: windowId -> { key: value }
let open = [];               // ids of the open windows
const browser = {
  theme: { update: async (id, theme) => { painted.set(id, theme.colors); }, onUpdated: event('themeUpdated') },
  sessions: {
    setWindowValue: async (id, key, value) => { saved.set(id, { ...saved.get(id), [key]: value }); },
    getWindowValue: async (id, key) => saved.get(id)?.[key],
    removeWindowValue: async (id, key) => { delete saved.get(id)?.[key]; },
  },
  runtime: { onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed') },
  windows: { onCreated: event('created'), onRemoved: event('removed'), getAll: async () => open.map((id) => ({ id })) },
  idle: { onStateChanged: event('idle') },
};
let themes;
// A fresh start of the background scripts, as after a browser restart: only `saved` survives
function start() {
  const context = vm.createContext({ setTimeout, clearTimeout, browser });
  for (const file of JSON.parse(read('manifest.json')).background.scripts) {
    vm.runInContext(read(file), context, { filename: file });
  }
  themes = vm.runInContext('themeManager.themes', context);
}
start();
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

  // Restart with an automatic window (3), a picked one (4), one saved by 5.3.1, which kept only the colour (5), and new ones
  const colour = (windowId) => on.message({ action: 'getWindowColor', windowId });
  await on.created({ id: 3 });
  const automatic = (await colour(3)).color;
  await on.message({ action: 'setWindowColor', windowId: 4, color: '#123456' });
  saved.set(5, { tintColor: themes.find((theme) => theme.color !== automatic).color });
  const old = saved.get(5).tintColor;
  open = [100, 3, 4, 5, ...Array.from({ length: 30 }, (_, i) => 101 + i)];
  start();
  await on.startup();
  const same = (actual, expected, message) => assert.deepEqual({ ...actual }, expected, message);
  same(await colour(3), { color: automatic, isCustom: false }, 'an automatic colour must still be automatic after a restart');
  same(await colour(4), { color: '#123456', isCustom: true }, 'a picked colour must still be picked after a restart');
  same(await colour(5), { color: old, isCustom: true }, 'a colour saved by 5.3.1 must stay as it is');
  assert.equal(inUse(), 32, 'after a restart every automatic window counts, and no other');
  assert.equal(Math.max(...themes.map((theme) => theme.usage)), 1, 'a new window got the colour of a restored one');

  // A reopened window has a new id and its old saved values; one that is really new has none
  [...open].forEach((id) => on.removed(id));
  saved.clear();
  saved.set(200, { tintColor: '#123456', tintAutomatic: false });
  saved.set(201, { tintColor: automatic, tintAutomatic: true });
  for (const id of [200, 201, 202]) await on.created({ id });
  same(await colour(200), { color: '#123456', isCustom: true }, 'a reopened window must keep its picked colour');
  assert.equal(painted.get(200).frame, '#123456', 'a reopened window must be painted in its picked colour');
  same(await colour(201), { color: automatic, isCustom: false }, 'a reopened window must keep its automatic colour');
  assert.notEqual((await colour(202)).color, automatic, 'a new window got the colour of a reopened one');
  assert.equal(inUse(), 2, 'reopened and new automatic windows count once each');
  console.log(`PASS: readable text on ${colours.size} colours; theme count follows the windows, also after a restart or a reopen`);
})().catch((error) => { console.error('FAIL:', error.message); process.exit(1); });
