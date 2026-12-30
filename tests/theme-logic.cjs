// Regression checks for background.js without a browser: readable text on every window colour, and a theme usage count
// that matches the open windows, also after a restart. Loads the scripts the manifest lists, in order. Run: node tests/theme-logic.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const painted = new Map();   // windowId -> colours of the last theme.update
const paints = [];           // windowId of every theme.update
const on = {};               // event name -> listener
const event = (name) => ({ addListener: (fn) => { on[name] = fn; } });
const saved = new Map();     // what Firefox keeps per window over a restart: windowId -> { key: value }
let open = [];               // ids of the open windows
const failing = new Set();   // windows for which every call fails, as for one that was just closed
let held = null;             // a promise that holds back the answer to every read of a saved value
const check = (id) => { if (failing.has(id)) throw new Error(`Invalid window ID: ${id}`); };
const browser = {
  theme: { update: async (id, theme) => { check(id); painted.set(id, theme.colors); paints.push(id); }, onUpdated: event('themeUpdated') },
  sessions: {
    setWindowValue: async (id, key, value) => { check(id); saved.set(id, { ...saved.get(id), [key]: value }); },
    getWindowValue: async (id, key) => { const value = saved.get(id)?.[key]; await held; check(id); return value; },
    removeWindowValue: async (id, key) => { delete saved.get(id)?.[key]; },
  },
  runtime: { onMessage: event('message'), onInstalled: event('installed') },
  storage: { local: { clear: async () => { stored = {}; } } },
  windows: {
    onCreated: event('created'), onRemoved: event('removed'),
    getAll: async () => { if (!open) throw new Error('no window list'); return open.map((id) => ({ id })); },
  },
  tabs: { onCreated: event('tabCreated'), onUpdated: event('tabUpdated') },
  idle: { onStateChanged: event('idle') },
};
let themes, harmony;
let stored = { window_3: '#6699cc', popupState_3: {} };   // storage.local, as 5.3.4 left it
const FAST = 10;             // the scripts' timers run this many times faster
const delays = [];           // every wait the scripts asked for, in ms
const fastTimeout = (fn, ms) => { delays.push(ms); return setTimeout(fn, ms / FAST); };
const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms / FAST + 20));
// A fresh start of the background scripts, as after a browser restart or a crash: only `saved` survives.
// Firefox sends no event for it, so none is sent here; every message waits until the start is done
function start() {
  const context = vm.createContext({ setTimeout: fastTimeout, clearTimeout, browser, console: { error() {} } });
  for (const file of JSON.parse(read('manifest.json')).background.scripts) {
    vm.runInContext(read(file), context, { filename: file });
  }
  themes = vm.runInContext('themeManager.themes', context);
  harmony = vm.runInContext('(color, type) => ColorUtils.generateHarmony(color, type)', context);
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

  // Color Harmony, by the colour wheel
  assert.deepEqual([...harmony('#ff0000', 'complementary')], ['#ff0000', '#00ffff']);
  assert.deepEqual([...harmony('#ff0000', 'triadic')], ['#ff0000', '#00ff00', '#0000ff']);
  assert.deepEqual([...harmony('#ff0000', 'analogous')], ['#ff0000', '#ff8000', '#ffff00', '#80ff00', '#00ff00']);
  assert.deepEqual([...harmony('#ff0000', 'monochromatic')], ['#ff0000', '#330000', '#990000', '#ff6666', '#ffcccc']);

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

  // Restore Previous Session into open windows: Firefox swaps the saved values, then reports a tab
  const settle = () => after(100);
  await on.message({ action: 'setWindowColor', windowId: 201, color: '#abcdef' });
  const untouched = (await colour(202)).color;
  await on.created({ id: 203 });
  const old203 = themes.find((theme) => theme.usage === 0).color;
  saved.set(201, { tintColor: '#654321', tintAutomatic: false, tintRun: 0.5 });
  saved.set(203, { tintColor: old203, tintAutomatic: true });   // saved by 5.3.2, which had no mark
  await on.message({ action: 'resetWindowColor', windowId: 200 });
  saved.set(200, { tintColor: '#654321', tintAutomatic: false, tintRun: 0.5 });
  on.tabUpdated(1, { url: 'about:blank' }, { windowId: 200 });
  for (const windowId of [201, 202, 203]) on.tabCreated({ windowId });
  await settle();
  same(await colour(200), { color: '#654321', isCustom: true }, 'a session restored into an open window must bring its picked colour');
  assert.equal(painted.get(200).frame, '#654321', 'the restored colour must be painted');
  same(await colour(201), { color: '#abcdef', isCustom: true }, 'a colour picked before the restore must win');
  assert.equal(saved.get(201).tintColor, '#abcdef', 'the colour that won must be saved again');
  same(await colour(202), { color: untouched, isCustom: false }, 'a new tab must not change the colour');
  same(await colour(203), { color: old203, isCustom: false }, 'a session restored into an open window must bring its automatic colour');
  assert.equal(inUse(), 2, 'windows with a restored automatic colour count once each');
  // Everything at once while a start is still reading the saved colours; 303 closes meanwhile
  const during = async (events) => {
    let release;
    held = new Promise((resolve) => { release = resolve; });
    painted.clear();
    paints.length = 0;
    start();
    const answers = events();
    await settle();
    release();
    return Promise.all(answers);
  };
  saved.clear();
  saved.set(300, { tintColor: '#123456', tintAutomatic: false, tintRun: 0.5 });
  saved.set(301, { tintColor: automatic, tintAutomatic: true, tintRun: 0.5 });
  open = [303, 300, 301, 302];
  failing.add(303);
  const [first] = await during(() => [
    colour(300),
    on.created({ id: 302 }),
    on.message({ action: 'setWindowColor', windowId: 301, color: '#abcdef' }),
    on.tabCreated({ windowId: 301 }),
  ]);
  same(first, { color: '#123456', isCustom: true }, 'a popup opened during the start must get the saved colour');
  same(await colour(301), { color: '#abcdef', isCustom: true }, 'a colour picked during the start must win');
  assert.equal(paints.filter((id) => id === 302).length, 1, 'a window created during the start must be coloured once');
  for (const id of [300, 301, 302]) assert.equal(painted.get(id)?.frame, saved.get(id).tintColor, 'painted and saved colour differ');
  assert.equal(inUse(), 1, 'after a start with events in between, only the new window has an automatic colour');

  // A new window, and Tint's own tab moved into it, ask for the colour at once
  paints.length = 0;
  const [, answer] = await Promise.all([on.created({ id: 304 }), colour(304)]);
  assert.equal(paints.length, 1, 'a new window must be coloured once, also when it is asked for meanwhile');
  assert.equal(answer.color, painted.get(304).frame, 'the answer must be the painted colour');
  on.removed(304);

  // Random during the start: the saved colour must not come back over the new one
  const [random] = await during(() => [on.message({ action: 'resetWindowColor', windowId: 300 })]);
  same(await colour(300), { color: random.color, isCustom: false }, 'Random during the start must win');
  assert.equal(painted.get(300).frame, random.color, 'Random during the start must be painted');

  // A start that fails as a whole: the popup still works, and still finds the saved colour
  held = null;
  open = null;
  start();
  same(await colour(301), { color: '#abcdef', isCustom: true }, 'after a failed start the popup must get the saved colour');
  same(await colour(303), { color: undefined, isCustom: false }, 'the popup must get an answer for a window that cannot be coloured');
  // Another extension's global theme, and waking up: Firefox dropped every window's colours. Tint paints them all again,
  // picked, automatic and one it has no memory of, although a window in the list has been closed
  saved.clear();
  failing.clear();
  open = [400, 401];
  start();
  await on.message({ action: 'setWindowColor', windowId: 400, color: '#2d3436' });
  await colour(401);
  saved.set(403, { tintColor: '#fedcba', tintAutomatic: false, tintRun: 0.5 });
  open = [400, 402, 401, 403];
  failing.add(402);
  const before = new Map([[400, painted.get(400)], [401, painted.get(401)]]);
  for (const [what, event, waits] of [
    ['a global theme change', () => on.themeUpdated({}), [300]],
    ['a global theme change', () => { on.themeUpdated({}); on.themeUpdated({}); }, [300, 300]],
    ['waking up', () => on.idle('active'), [2000, 200, 200, 200]],
  ]) {
    painted.clear();
    delays.length = 0;
    event();
    await after(waits.reduce((sum, ms) => sum + ms, 0));
    assert.deepEqual(delays, waits, `after ${what} the windows must be painted one after the other, with a pause only after waking up`);
    for (const [id, colours] of before) assert.deepEqual({ ...painted.get(id) }, { ...colours }, `after ${what} window ${id} must look as before`);
    assert.equal(painted.get(403)?.frame, '#fedcba', `after ${what} a window without memory must get its saved colour`);
  }
  for (const { frame, toolbar, tab_background_text: tab, toolbar_text: text } of painted.values()) {
    assert.equal(toolbar, frame, 'toolbar and frame must have the same colour');
    assert.ok(contrast(frame, tab) >= 4.5 && contrast(frame, text) >= 4.5, `unreadable text on ${frame}`);
  }
  painted.clear();
  on.themeUpdated({ windowId: 400 });
  on.idle('idle');
  await after(2000 + 200 * open.length);
  assert.equal(painted.size, 0, "a window's own theme change, or going idle, must not start a repaint");

  // A window closed at any moment while it gets its colour does not count
  const counted = inUse();
  for (let id = 500; id < 520; id++) {
    const created = on.created({ id }).catch(() => {});
    for (let tick = 500; tick < id; tick++) await null;
    failing.add(id);
    on.removed(id);
    await created;
    assert.equal(inUse(), counted, `a window closed ${id - 500} steps after it opened still holds a colour`);
  }
  // The entries of 5.3.4 and older name windows of earlier sessions
  on.installed({ reason: 'update' });
  assert.deepEqual(stored, {}, 'an update must remove what older versions left in storage.local');
  console.log(`PASS: readable text on ${colours.size} colours; theme count follows the windows, also after a restart, reopen or restore; events during the start wait for it`);
})().catch((error) => { console.error('FAIL:', error.message); process.exit(1); });
