'use strict';
/* =====================================================================
   The car screen (Android Auto) and its link to the phone
   ---------------------------------------------------------------------
   The Android app shows this page twice: on the phone (the full app, which owns the one adapter connection) and
   on the car's screen (index.html?car). The car copy never connects or polls: the phone sends it the car's
   values, its GPS fixes and its mode through the app (NativeBridge.toCar → CarLink → window.__leafFromPhone),
   a few times a second, and the car copy draws the Drive screen from them. Both copies share the phone's map
   data (offline maps and remembered areas), so the car copy draws the road itself.

   Car screen states:
     phone app not open, or no word from it for 4 s → "Open Leaf Dash on your phone"
     phone disconnected / connecting                  → "Connect to the adapter on the phone"
     phone in Demo                                    → the car screen runs its own Demo
     phone live                                       → mirrors the phone
   The car layout (body.car-screen) is made for small, wide screens like 800 × 480: big speed and gear, the
   power reading beside its bar, no widgets, and the tabs behind a ☰ button (Debug never shows on the car).
   ===================================================================== */

const CAR = {
  isCar: new URLSearchParams(location.search).has('car'),
  // index.html?car&demo: the car screen on its own, running its own Demo (for checking the layout in a browser
  // sized like the car's screen, e.g. 800 × 480, with no phone)
  alone: new URLSearchParams(location.search).has('car') && new URLSearchParams(location.search).has('demo'),
  phoneAt: 0, phoneMode: null, live: false, menu: false,
};

/* ---------------- on the phone: send to the car screen ---------------- */
if (!CAR.isCar && typeof window.LeafNative?.toCar === 'function') {
  const send = m => { try { window.LeafNative.toCar(JSON.stringify(m)); } catch {} };
  const carOn = () => { try { return !!window.LeafNative.carOn(); } catch { return false; } };
  let last = {}, lastFull = 0, lastSent = 0, lastHb = 0, lastX = '';
  const hb = () => {
    lastHb = Date.now();
    try { window.LeafNative.carMode?.(S.mode, SET.carZoom || 'normal'); } catch {}   // the app repeats it if the page is held back
    send({ k: 'hb', mode: S.mode, zoom: SET.carZoom || 'normal' });
  };
  const flush = () => {
    if (!carOn()) { last = {}; return; }
    const now = Date.now(), full = now - lastFull > 5000, d = {};
    lastSent = now;
    for (const [k, v] of Object.entries(S.data)) {
      const j = JSON.stringify(v);                          // the cells too, for the Cells tab (they change every few seconds)
      if (full || last[k] !== j) { d[k] = v; last[k] = j; }
    }
    if (full) lastFull = now;
    // what the phone works out beside the raw values, so the car screen shows the same: the lamps (headlights,
    // fog, indicators, brake…, from readings kept outside S.data) and the trip totals for the Energy tab
    const x = { lights: carLights(S.data), trip: { used: T.used, regen: T.regen, peak: T.peak, peakRegen: T.peakRegen, since: T.since, miles: T.miles || 0 } };
    const xj = JSON.stringify(x);
    const msg = { k: 'd', mode: S.mode, d };
    if (full || xj !== lastX) { msg.x = x; lastX = xj; }
    if (Object.keys(d).length || msg.x) send(msg);
    if (now - lastHb > 1000) hb();
  };
  // Sent as the data arrives (at most five times a second), not on a timer: timers are held back while the app
  // is in the background, and the car screen would think the phone had gone.
  LeafDash.on('data', () => { if (Date.now() - lastSent >= 200) flush(); });
  // the car screen has just (re)loaded and has nothing: send everything now (from the app, so not held back)
  window.__leafCarHello = () => { last = {}; lastFull = 0; lastX = ''; flush(); };
  // real fixes; in Demo, the demo route's made-up ones too (the car screen draws the same made-up map)
  LeafDash.on('gps', g => { if ((!g.fake || (S.mode === 'demo' && !S.replay)) && carOn()) send({ k: 'gps', lat: g.lat, lon: g.lon, hdg: g.hdg, spd: g.spd, fake: !!g.fake }); });
  LeafDash.on('mode', m => { last = {}; lastFull = 0; try { window.LeafNative.carMode?.(m, SET.carZoom || 'normal'); } catch {} if (carOn()) send({ k: 'mode', mode: m }); });
  setInterval(() => { if (carOn() && Date.now() - lastHb > 900) hb(); }, 1000);   // while nothing is coming in
  try { window.LeafNative.carMode?.(S.mode, SET.carZoom || 'normal'); } catch {}
}

/* ---------------- on the car screen ---------------- */
function carMsg(text) {
  let el = $('carMsg');
  if (!el) { el = document.createElement('div'); el.id = 'carMsg'; el.className = 'car-msg'; document.body.appendChild(el); }
  el.innerHTML = text ? `<div><b>${esc(text[0])}</b><span>${esc(text[1] || '')}</span></div>` : '';
  el.classList.toggle('hidden', !text);
}

/** Follow the phone: its live values, or (demo) its Demo, on the same made-up map. */
function carGoLive(demo = false) {
  if (CAR.live && CAR.demoMap === demo) return;
  if (S.mode === 'demo' && !CAR.live && typeof stopDemo === 'function') stopDemo();
  if (typeof drtStop === 'function') drtStop();
  OSM.fixture = false; OSM.path = null; OSM.ways.clear(); OSM.nodeWays.clear(); OSM.feats.clear(); OSM.O = null; OSM.fetchAt = null;
  S.data = {};
  S.mirror = true;                  // tells the demo route not to start, and the speed it's the car's
  CAR.live = false;
  setMode('demo');                  // draws like Demo (nothing polls, nothing is saved), fed by the phone
  CAR.live = true; CAR.demoMap = demo;
  if (demo) { if (typeof drtMapOnly === 'function') drtMapOnly(); }
  else if (typeof hisLoad === 'function') hisLoad();   // the real driving history (range, costs), not Demo's
  carMsg(null);
}
function carLeaveLive() {
  if (!CAR.live) return;
  CAR.live = false; CAR.demoMap = false;
  S.mirror = false;
  if (typeof drtStop === 'function') drtStop();
  setMode('off');
}
function carStopDemo() { if (S.mode === 'demo' && !CAR.live) { stopDemo(); setMode('off'); } }

/** The phone's state decides what the car screen shows. */
function carFollow(mode) {
  CAR.phoneMode = mode; CAR.phoneAt = Date.now();
  if (mode === 'on') carGoLive(false);
  else if (mode === 'demo') { carGoLive(true); carMsg(null); }   // the phone's Demo (its test panel drives this screen too)
  else {
    carLeaveLive(); carStopDemo();
    carMsg(mode === 'busy' ? ['Connecting…', 'The phone is connecting to the adapter.'] : ['Not connected', 'Tap Connect adapter in Leaf Dash on your phone.']);
  }
}

window.__leafFromPhone = text => {
  if (!CAR.isCar || CAR.alone) return;
  let m; try { m = typeof text === 'string' ? JSON.parse(text) : text; } catch { return; }
  if (m.mode && m.mode !== CAR.phoneMode) carFollow(m.mode);
  if (m.zoom && /^(small|normal|large)$/.test(m.zoom)) SET.carZoom = m.zoom;   // Car screen road size, chosen on the phone
  CAR.phoneAt = Date.now();
  if (m.k === 'd' && CAR.live && m.d) {
    Object.assign(S.data, m.d);
    if (m.x?.lights) S.data.demoLights = m.x.lights;         // the phone's lamps, used by carLights() on this page
    if (m.x?.trip) Object.assign(T, m.x.trip);              // the phone's trip totals for the Energy tab
    S.lastUpdate = Date.now();
    render();
    LeafDash.emit('data', S.data);
  } else if (m.k === 'gps' && CAR.live && m.lat != null) {
    if (m.spd != null && !Number.isNaN(m.spd)) { SPD.mps = Math.max(0, m.spd); SPD.at = Date.now(); }
    osmOnFix(m.lat, m.lon, m.hdg ?? null, m.spd ?? null, !!CAR.demoMap);   // the made-up map only takes made-up fixes
  }
};

/** The part of the car screen Android Auto leaves free (insets in CSS pixels), from SurfaceRenderer. */
window.__leafCarArea = (l, t, r, b) => {
  const st = document.body.style;
  st.setProperty('--car-l', `${Math.max(0, l)}px`); st.setProperty('--car-t', `${Math.max(0, t)}px`);
  st.setProperty('--car-r', `${Math.max(0, r)}px`); st.setProperty('--car-b', `${Math.max(0, b)}px`);
  if (typeof fitScene === 'function') setTimeout(fitScene, 50);
};

/** The ☰ menu: the tabs, shown over the left of the screen (from the page's button or Android Auto's). */
window.__leafCarMenu = open => {
  CAR.menu = open == null ? !CAR.menu : !!open;
  document.body.classList.toggle('car-menu', CAR.menu);
};

if (CAR.isCar) {
  document.body.classList.add('car-screen');
  window.LD_RESTORING = true;       // the car copy only shows things: it never saves over the phone's data
  SET.voice = false;                // the phone speaks; two voices would talk over each other
  SPD.watch = -1;                   // no GPS of its own: the phone's fixes come with the data
  const btn = document.createElement('button');
  btn.id = 'carMenuBtn'; btn.className = 'car-menu-btn'; btn.setAttribute('aria-label', 'Menu');
  btn.innerHTML = '<i></i><i></i><i></i>';
  btn.addEventListener('click', () => window.__leafCarMenu());
  document.body.appendChild(btn);
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => { window.__leafCarMenu(false); scrollTo(0, 0); }));
  // Glance: a car-only tab beside Drive, six big tiles for a quick look (Drive can be on the phone meanwhile)
  carGlanceSetup();

  // In the ☰ menu, under the tabs: the page buttons on or off (kept on this car screen only), and a reload
  const PREF = 'leafdash.carscreen';
  const pref = (() => { try { return JSON.parse(localStorage.getItem(PREF)) || {}; } catch { return {}; } })();
  const nav = document.querySelector('.tabs');
  const extras = document.createElement('div');
  extras.className = 'car-extras';
  extras.innerHTML = '<button data-car="pager"></button><button data-car="reload">Reload car screen</button>';
  nav.appendChild(extras);
  const showPagerPref = () => {
    extras.querySelector('[data-car=pager]').textContent = `▲ ▼ buttons: ${pref.pager === false ? 'off' : 'on'}`;
    document.body.classList.toggle('car-no-pager', pref.pager === false);
  };
  extras.addEventListener('click', e => {
    const b = e.target.closest('[data-car]'); if (!b) return;
    if (b.dataset.car === 'reload') { location.reload(); return; }   // the app then asks the phone for everything again
    pref.pager = pref.pager === false;
    try { localStorage.setItem(PREF, JSON.stringify(pref)); } catch {}
    showPagerPref();
  });
  showPagerPref();

  // ▲ ▼: page through Dash, Energy and Cells (swipes work on most cars too; the buttons can be turned off in ☰)
  const pager = document.createElement('div');
  pager.className = 'car-pager hidden';
  pager.innerHTML = '<button data-p="-1" aria-label="Up">▲</button><button data-p="1" aria-label="Down">▼</button>';
  pager.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b) scrollBy({ top: +b.dataset.p * innerHeight * 0.6, behavior: 'smooth' }); });
  document.body.appendChild(pager);
  const pagerTick = () => {
    const more = S.view !== 'drive' && pref.pager !== false && document.documentElement.scrollHeight > innerHeight + 4;
    pager.classList.toggle('hidden', !more);
    if (!more) return;
    pager.children[0].disabled = scrollY < 4;
    pager.children[1].disabled = scrollY + innerHeight >= document.documentElement.scrollHeight - 4;
  };
  setInterval(pagerTick, 400); addEventListener('scroll', pagerTick, { passive: true });
  if (!CAR.alone) carMsg(['Open Leaf Dash on your phone', 'The car screen shows what the phone app reads from the car.']);
  setInterval(() => { if (CAR.live && !CAR.demoMap && typeof hisLoad === 'function') hisLoad(); }, 60000);   // the phone keeps it up to date
  setInterval(() => {
    if (CAR.phoneMode != null && Date.now() - CAR.phoneAt > 4000) {
      CAR.phoneMode = null; carLeaveLive(); carStopDemo();
      carMsg(['Open Leaf Dash on your phone', 'The car screen shows what the phone app reads from the car.']);
    }
  }, 1000);
}

/* ---------------- Glance (car screen only) ---------------- */
function carGlanceSetup() {
  const sec = document.createElement('section');
  sec.id = 'view-glance'; sec.className = 'view';
  sec.innerHTML = `<div class="glance">${['battery', 'power', 'eff', 'trip', 'temps', 'climate'].map(k => `<div class="tile g-${k}" data-g="${k}"></div>`).join('')}</div>`;
  document.querySelector('main').appendChild(sec);
  const btn = document.createElement('button');
  btn.dataset.view = 'glance'; btn.textContent = 'Glance';
  document.querySelector('.tabs button[data-view="drive"]').after(btn);
  btn.addEventListener('click', () => {
    S.view = 'glance';
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-glance'));
    window.__leafCarMenu(false); scrollTo(0, 0);
    carGlance();
  });
  LeafDash.on('data', () => { if (S.view === 'glance') carGlance(); });
  setInterval(() => { if (S.view === 'glance') carGlance(); }, 1000);
}

function carGlance() {
  const f = id => fmtMetric(id), d = S.data;
  const big = (m, cls = '') => `<div class="g-big ${cls}">${esc(m.v)}<small>${esc(m.u)}</small></div>`;
  const sub = (label, m) => `<div class="g-sub"><span>${esc(label)}</span><b>${esc(m.v)}<small>${esc(m.u)}</small></b></div>`;
  const bar = (label, v, max, colour) => `<div class="g-bar"><span>${esc(label)}</span><i><em style="width:${v == null ? 0 : Math.min(100, Math.max(0, v) / max * 100)}%;background:${colour}"></em></i><b>${v == null ? '--' : v.toFixed(1)}</b></div>`;
  const put = (k, html) => { const el = document.querySelector(`#view-glance [data-g="${k}"]`); if (el) el.innerHTML = html; };
  const soc = d.soc;
  put('battery', `<div class="label">Battery</div>${big(f('soc'))}
    <div class="g-meter"><i style="width:${soc == null ? 0 : Math.max(0, Math.min(100, soc))}%;background:${soc != null && soc < 15 ? 'var(--red)' : soc != null && soc < 25 ? 'var(--amber)' : 'var(--green)'}"></i></div>
    ${sub('Range', f('range'))}`);
  put('power', `<div class="label">Power</div>${big(f('kw'), (d.kw ?? 0) < 0 ? 'regen' : '')}
    ${bar('Motor', d.motorKw, 80, 'var(--text)')}${bar('Heater', d.heaterKw, 5, '#ff8a5c')}${bar('12V', d.auxKw, 1.5, 'var(--green)')}`);
  put('eff', `<div class="label">Efficiency</div>${big(f('effRecent'))}${sub('This trip', f('eff'))}`);
  const miles = T.miles || 0, mi = isMph() ? miles : miles * 1.609344;
  put('trip', `<div class="label">Trip</div><div class="g-big">${mi.toFixed(1)}<small>${distU()}</small></div>
    ${sub('Used', f('tripUsed'))}${sub('Regen', f('tripRegen'))}`);
  put('temps', `<div class="label">Battery temp</div>${big(f('packTemp'))}${sub('Outside', f('outside'))}`);
  const clim = climateText(d);
  put('climate', `<div class="label">Climate</div><div class="g-big g-text ${d.climateOn ? 'on' : ''}">${esc(clim ?? '--')}</div>
    ${sub('Heater', f('heaterKw'))}`);
}
