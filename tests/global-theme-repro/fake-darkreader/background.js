// Mimics Dark Reader's setWindowTheme(): a GLOBAL theme.update (no windowId).
// Firefox's ext-theme.js answers that by dropping every per-window override.
// Reports per-window frame colours before and after, in result.html's hash.
const DARK = { frame: '#111111', tab_background_text: '#ffffff', toolbar: '#707070' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function frames() {
  const wins = await browser.windows.getAll({ windowTypes: ['normal'] });
  const out = {};
  for (const w of wins) {
    const t = await browser.theme.getCurrent(w.id);
    out[w.id] = t?.colors?.frame ?? null;
  }
  return out;
}

(async () => {
  await sleep(3000);                       // let Tint colour the startup window
  await browser.windows.create({});
  await sleep(2000);
  const before = await frames();
  await browser.theme.update({ colors: DARK });   // the Dark Reader call
  await sleep(2000);
  const afterUpdate = await frames();
  await browser.theme.update({ colors: DARK });   // Dark Reader re-applies on each settings change
  await browser.theme.reset();                    // ...and resets when switched off
  await sleep(2000);
  const afterReset = await frames();
  const result = { before, afterUpdate, afterReset };
  await browser.tabs.create({ url: 'result.html#' + encodeURIComponent(JSON.stringify(result)) });
})();
