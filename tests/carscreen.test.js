'use strict';
/* The Android Auto car screen (index.html?car) and its link to the phone (carscreen.js).
   Car page: "Open Leaf Dash on your phone" until the phone speaks; its own Demo when the phone is in Demo; the
   phone's live values when it's connected; the ☰ menu without Debug; Android Auto's insets; never saves anything;
   back to the message when the phone goes quiet.
   Phone page: with a car screen showing, sends the car's values (cells included, for the Cells tab), its mode and
   a heartbeat. */
const { MOCK } = require('./mock-adapter.js');
const { sleep, until } = require('./helpers.js');

module.exports = async ({ browser, base, assert, note }) => {
  /* ---- the car page ---- */
  const ctx = await browser.newContext({ viewport: { width: 800, height: 480 } });
  await ctx.addInitScript(() => localStorage.setItem('leafdash.settings', JSON.stringify({ units: 'mph', voice: true, dev: true })));
  await ctx.route(/overpass/, r => r.abort());
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '?car');
  await sleep(600);
  const start = await page.evaluate(() => {
    __leafCarArea(0, 0, 0, 66);
    return { car: document.body.classList.contains('car-screen'), msg: $('carMsg').textContent, header: getComputedStyle(document.querySelector('.top')).display, mode: S.mode };
  });
  assert.ok(start.car && /Open Leaf Dash on your phone/.test(start.msg) && start.header === 'none' && start.mode === 'off', `car page at start: ${JSON.stringify(start)}`);

  // phone in Demo → the car screen follows the phone's Demo on the same made-up map (its test panel drives both)
  await page.evaluate(() => { window.__hb = 'demo'; window.__hbt = setInterval(() => __leafFromPhone(JSON.stringify({ k: 'hb', mode: __hb })), 500); });
  const demo = await until(page, () => S.mirror && CAR.demoMap && OSM.ways.size > 0 && !DRT.on && $('carMsg').classList.contains('hidden') && true, 6000);
  assert.ok(demo, 'the car screen did not follow the phone\'s Demo');
  const dmo = await page.evaluate(async () => {
    __leafFromPhone(JSON.stringify({ k: 'd', mode: 'demo', d: { speed: 32, gear: 'D', kw: 15 }, x: { lights: { low: true, tail: true } } }));
    __leafFromPhone(JSON.stringify({ k: 'gps', lat: 51.5072, lon: -0.1276, hdg: 0, spd: 9, fake: true }));
    await new Promise(r => setTimeout(r, 300));
    return { speed: S.data.speed, low: carLights(S.data).low, fix: OSM.lastFixAt > 0 };
  });
  assert.ok(dmo.speed === 32 && dmo.low && dmo.fix, `the phone's Demo values or fixes didn't reach the car screen: ${JSON.stringify(dmo)}`);

  // phone live → the car screen shows the phone's values, labelled as the car's
  await page.evaluate(() => { __hb = 'on'; __leafFromPhone(JSON.stringify({ k: 'd', mode: 'on', d: { speed: 48.3, gear: 'D', kw: 21.5, soc: 64.2 } })); });
  const live = await until(page, () => S.mirror && S.mode === 'demo' && $('spd').textContent === '30' && { spd: $('spd').textContent, src: $('spdSrc').textContent, kw: $('kw').textContent, drt: typeof DRT !== 'undefined' && DRT.on }, 4000);
  assert.ok(live && !/demo/.test(live.src) && /^2[12]$/.test(live.kw) && !live.drt, `live on the car screen: ${JSON.stringify(live) || await page.evaluate(() => $('spd').textContent)}`);
  // what the phone works out beside the raw values: lamps (headlights etc. aren't in S.data) and trip totals;
  // and the real driving history, not Demo's
  await page.evaluate(() => __leafFromPhone(JSON.stringify({ k: 'd', mode: 'on', d: { speed: 48.3 }, x: { lights: { low: true, high: false, tail: true, fog: false, brake: false, reverse: false, indL: false, indR: false }, trip: { used: 3.21, regen: 0.4, peak: 55, peakRegen: 20, since: 1 } } })));
  const extra = await page.evaluate(() => ({ low: carLights(S.data).low, tail: carLights(S.data).tail, used: T.used, hisDemo: HIS.demo }));
  assert.ok(extra.low === true && extra.tail === true && Math.abs(extra.used - 3.21) < 0.05 && extra.hisDemo === false, `lamps, trip or history not the phone's: ${JSON.stringify(extra)}`);
  await sleep(1200);                                           // the car's own demo generator must not overwrite it
  assert.strictEqual(await page.evaluate(() => $('spd').textContent), '30', 'the phone\'s speed was overwritten');

  // ☰: the tabs, without Debug; Android Auto's bottom bar kept clear
  await page.click('#carMenuBtn');
  const menu = await page.evaluate(() => ({ open: document.body.classList.contains('car-menu'), tabs: [...document.querySelectorAll('.tabs button[data-view]')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.textContent),
    sceneBottom: $('drive').getBoundingClientRect().bottom }));
  assert.ok(menu.open && menu.tabs.join() === 'Drive,Glance,Dash,Energy,Cells', `menu: ${JSON.stringify(menu)}`);
  assert.ok(menu.sceneBottom <= 480 - 66 + 1, `the drive scene runs under Android Auto's bar (bottom ${menu.sceneBottom})`);
  // Glance: six tiles filled from the phone's values
  await page.click('.tabs button[data-view="glance"]');
  const gl = await until(page, () => S.view === 'glance' && document.querySelectorAll('#view-glance .tile .g-big').length === 6 && document.querySelector('#view-glance [data-g="battery"]').textContent, 3000);
  assert.ok(gl && /64\.2/.test(gl), `Glance: ${gl}`);
  await page.click('#carMenuBtn');
  await page.click('.tabs button[data-view="dash"]');
  assert.ok(await page.evaluate(() => S.view === 'dash' && !document.body.classList.contains('car-menu')), 'a tab in the menu did not switch the view and close the menu');
  // ▲ ▼ page through a tab taller than the screen (Android Auto passes taps, not swipes)
  const pg = await until(page, () => !document.querySelector('.car-pager').classList.contains('hidden') && document.querySelector('.car-pager [data-p="-1"]').disabled && true, 3000);
  assert.ok(pg, 'no page buttons on the Dash tab');
  await page.click('.car-pager [data-p="1"]');
  assert.ok(await until(page, () => scrollY > 100, 3000), 'the ▼ button did not scroll down');
  // ☰ → "▲ ▼ buttons: off" hides them (and is remembered on this car screen); on again brings them back
  await page.click('#carMenuBtn'); await page.click('[data-car="pager"]');
  const off = await until(page, () => document.querySelector('.car-pager').classList.contains('hidden') && JSON.parse(localStorage.getItem('leafdash.carscreen')).pager === false, 2000);
  assert.ok(off, 'the page buttons did not turn off from the menu');
  await page.click('[data-car="pager"]');
  assert.ok(await until(page, () => !document.querySelector('.car-pager').classList.contains('hidden'), 2000), 'the page buttons did not come back');
  await page.evaluate(() => __leafCarMenu(false));
  await page.evaluate(() => showView('drive'));
  assert.ok(await until(page, () => document.querySelector('.car-pager').classList.contains('hidden'), 2000), 'page buttons showing on the Drive tab');

  // nothing saved, no voice of its own
  const kept = await page.evaluate(() => { try { saveSettings(); } catch {} return { voice: JSON.parse(localStorage.getItem('leafdash.settings')).voice, restoring: window.LD_RESTORING }; });
  assert.ok(kept.voice === true && kept.restoring === true, `the car page changed saved settings: ${JSON.stringify(kept)}`);

  // the phone goes quiet → back to the message
  await page.evaluate(() => clearInterval(__hbt));
  const quiet = await until(page, () => !$('carMsg').classList.contains('hidden') && /Open Leaf Dash/.test($('carMsg').textContent) && S.mode === 'off', 8000);
  assert.ok(quiet, 'no message after the phone went quiet');
  await ctx.close();

  /* ---- the phone page sending ---- */
  const pctx = await browser.newContext({ viewport: { width: 412, height: 915 } });
  await pctx.addInitScript(MOCK);
  await pctx.addInitScript(() => { window.__lat = 15; window.__sentCar = []; window.__carMode = []; window.LeafNative = { carOn: () => true, toCar: s => window.__sentCar.push(JSON.parse(s)), carMode: (m, z) => window.__carMode.push(m + ':' + z) }; });
  const ph = await pctx.newPage();
  ph.on('pageerror', e => errors.push('phone: ' + e.message));
  await ph.goto(base);
  await sleep(500);
  await ph.click('#btnConnect');
  await ph.waitForFunction(() => S.mode === 'on', null, { timeout: 15000 });
  const sent = await until(ph, () => __sentCar.some(m => m.k === 'd' && m.d.soc != null) && __sentCar.some(m => m.k === 'hb') && __sentCar, 8000);
  assert.ok(sent, 'the phone sent nothing to the car screen');
  const kinds = [...new Set(sent.map(m => m.k))].sort();
  assert.ok(kinds.includes('mode') && kinds.includes('d') && kinds.includes('hb'), `kinds sent: ${kinds}`);
  assert.ok(sent.some(m => m.k === 'd' && m.x && m.x.lights && typeof m.x.lights.tail === 'boolean' && m.x.trip), 'the phone did not send its lamps and trip totals');
  const cellsSent = await until(ph, () => __sentCar.some(m => m.k === 'd' && Array.isArray(m.d.cells) && m.d.cells.length === 96), 15000);
  assert.ok(cellsSent, 'the cells were not sent to the car screen (its Cells tab needs them)');
  assert.ok(sent.filter(m => m.k === 'd').every(m => m.mode === 'on'), 'data messages without the live mode');
  // the car screen (re)loaded: the app asks the phone for everything, unchanged values included
  const hello = await ph.evaluate(async () => {
    __sentCar.length = 0; __leafCarHello();
    const d = __sentCar.find(m => m.k === 'd');
    return d ? { gear: 'gear' in d.d, speed: 'speed' in d.d, soc: 'soc' in d.d, x: !!d.x } : null;
  });
  assert.ok(hello && hello.gear && hello.speed && hello.soc && hello.x, `a new car screen wasn't sent everything: ${JSON.stringify(hello)}`);
  // the app's own side is told the connection state (it repeats the heartbeat and keeps the app running)
  const modes = await ph.evaluate(() => [...new Set(__carMode)]);
  assert.ok(modes.includes('on:normal'), `the app wasn't told the phone is connected: ${modes}`);
  // the phone in Demo sends its values and the demo route's fixes, so the car screen can follow it
  await ph.evaluate(() => { disconnect(); __sentCar.length = 0; startDemo(); });
  const dsent = await until(ph, () => __sentCar.some(m => m.k === 'd' && m.mode === 'demo') && __sentCar.some(m => m.k === 'gps' && m.fake) && true, 8000);
  assert.ok(dsent, 'the phone in Demo did not send its values and fixes to the car screen');
  await pctx.close();

  assert.deepStrictEqual(errors, [], 'page errors');
  // index.html?car&demo: the car screen on its own, running its own Demo (for checking the layout in a browser)
  const alone = await browser.newContext({ viewport: { width: 800, height: 480 } });
  const ap = await alone.newPage(); ap.on('pageerror', e => errors.push('alone: ' + e.message));
  await ap.route(/overpass/, r => r.abort());
  await ap.goto(base + '?car&demo');
  const own = await until(ap, () => S.mode === 'demo' && DRT.on && (!$('carMsg') || $('carMsg').classList.contains('hidden')) && S.data.speed != null && true, 8000);
  assert.ok(own, 'index.html?car&demo did not run its own Demo');
  await alone.close();

  note(`car page: message → the phone's Demo (same map, its values and fixes) → phone's live values (30 mph, no demo label, its lamps and trip totals, real history) → message again; menu without Debug; ▲ ▼ page buttons; clear of AA's bar; saves nothing. ▲ ▼ page the Dash tab. A new car screen gets everything. Phone sends ${sent.length} messages (${kinds}) and the cells`);
};
