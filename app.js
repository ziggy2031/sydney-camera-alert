'use strict';
// Sydney Camera Alert: warns when within a set distance of a camera.

const TYPE = {
  F: { name: 'Fixed speed camera', short: 'SPEED CAMERA', say: 'Speed camera', color: '#ff5a4e' },
  R: { name: 'Red light speed camera', short: 'RED LIGHT CAMERA', say: 'Red light camera', color: '#c77dff' },
  M: { name: 'Mobile camera site', short: 'MOBILE CAMERA AREA', say: 'Mobile camera area', color: '#ffb02e' }
};

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('camalert.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('camalert.' + k, JSON.stringify(v)); } catch { /* private mode */ } }
};

const settings = {
  radius: store.get('radius', 400),
  types: store.get('types', { F: true, R: true, M: false }),
  sound: store.get('sound', true),
  voice: store.get('voice', true),
  vibe: store.get('vibe', true)
};

let sites = [];          // [{id, t, sz, loc, sub, pts:[[lat,lon],...]}]
let map = null;
let follow = true;
let lastFix = null;      // {lat, lon, speed, heading, acc, time}
let active = null;       // site currently alerting
const passed = new Map(); // siteId -> time we left it (avoid re-alerting immediately)
let minDist = new Map();  // siteId -> closest distance seen while inside the radius

// ---------- geometry ----------
function distM(lat1, lon1, lat2, lon2) {
  const R = 6371000, toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad, dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function siteDist(s, lat, lon) {
  let best = Infinity;
  for (const [a, b] of s.pts) best = Math.min(best, distM(lat, lon, a, b));
  return best;
}
function fmtDist(m) { return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m / 10) * 10 + ' m'; }

// ---------- sound, voice, vibration ----------
let audioCtx = null;
function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { audioCtx = null; }
}
function beep(times = 3) {
  if (!settings.sound || !audioCtx) return;
  const t0 = audioCtx.currentTime + 0.02;
  for (let i = 0; i < times; i++) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'square'; o.frequency.value = 1320;
    g.gain.setValueAtTime(0, t0 + i * 0.28);
    g.gain.linearRampToValueAtTime(0.35, t0 + i * 0.28 + 0.01);
    g.gain.setValueAtTime(0.35, t0 + i * 0.28 + 0.16);
    g.gain.linearRampToValueAtTime(0, t0 + i * 0.28 + 0.18);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + i * 0.28); o.stop(t0 + i * 0.28 + 0.2);
  }
}
function speak(text) {
  if (!settings.sound || !settings.voice || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-AU'; u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch { /* no voice available */ }
}
function vibrate(pattern) { if (settings.vibe && navigator.vibrate) try { navigator.vibrate(pattern); } catch { } }

// ---------- screen wake lock ----------
let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* battery saver can refuse */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && started && !wakeLock) keepAwake(); });

// ---------- alert logic ----------
function enabledSites() { return sites.filter((s) => settings.types[s.t]); }

function showAlert(s, d) {
  $('aKind').textContent = TYPE[s.t].short;
  $('aDist').textContent = fmtDist(d);
  $('aWhere').textContent = s.loc + ' · ' + s.sub;
  $('aSz').style.display = s.sz ? 'inline-block' : 'none';
  $('alert').classList.add('show');
}
function hideAlert() { $('alert').classList.remove('show'); }

function evaluate(fix) {
  const R = settings.radius;
  const now = Date.now();
  let nearest = null, nearestD = Infinity;
  const inside = [];
  for (const s of enabledSites()) {
    const d = siteDist(s, fix.lat, fix.lon);
    if (d < nearestD) { nearestD = d; nearest = s; }
    if (d <= R) inside.push([s, d]);
  }

  // status bar
  if (nearest) $('nearest').textContent = TYPE[nearest.t].name + ' · ' + fmtDist(nearestD) + ' · ' + nearest.loc;
  else $('nearest').textContent = 'No camera types switched on';

  // track sites we are inside; a site counts as passed once we're 40 m further than our closest approach
  const insideIds = new Set(inside.map(([s]) => s.id));
  for (const id of [...minDist.keys()]) if (!insideIds.has(id)) { minDist.delete(id); passed.set(id, now); }
  let candidate = null, candD = Infinity;
  for (const [s, d] of inside) {
    const prev = minDist.has(s.id) ? minDist.get(s.id) : Infinity;
    minDist.set(s.id, Math.min(prev, d));
    const leaving = d > Math.min(prev, d) + 40;
    if (leaving) { passed.set(s.id, now); continue; }
    if (passed.has(s.id) && now - passed.get(s.id) < 90000) continue;
    if (d < candD) { candD = d; candidate = s; }
  }
  for (const [id, t] of passed) if (now - t > 600000) passed.delete(id);

  if (candidate) {
    if (!active || active.id !== candidate.id) {
      active = candidate;
      beep(3);
      vibrate([300, 150, 300, 150, 300]);
      setTimeout(() => speak(TYPE[candidate.t].say + (candidate.sz ? ' in school zone' : '') + ', ' + Math.round(candD / 50) * 50 + ' metres'), 900);
    }
    showAlert(candidate, candD);
  } else {
    active = null;
    hideAlert();
  }
}

// ---------- GPS ----------
let watchId = null, gotFix = false, lowWatchId = null;
function gpsMsg(text, good) {
  $('gps').className = good ? 'good' : 'bad';
  $('gps').textContent = text;
}
function startGps() {
  if (!window.isSecureContext) { gpsMsg('Location needs an https:// address'); $('nearest').textContent = 'Location blocked: page is not secure'; return; }
  if (!('geolocation' in navigator)) { gpsMsg('This browser has no location support'); return; }
  gpsMsg('Asking for location… allow it if Chrome asks');
  $('nearest').textContent = 'Waiting for GPS…';
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'geolocation' }).then((st) => {
      const show = () => { if (st.state === 'denied') showDenied(); };
      show(); st.onchange = () => { show(); if (st.state === 'granted') restartGps(); };
    }).catch(() => { });
  }
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  if (lowWatchId !== null) navigator.geolocation.clearWatch(lowWatchId);
  // Precise GPS for alerts, plus a quicker rough fix (wifi/cell) so the app starts even if satellite GPS is slow.
  watchId = navigator.geolocation.watchPosition(onFix, onGpsError, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  lowWatchId = navigator.geolocation.watchPosition((p) => { if (!gotFix || p.coords.accuracy < (lastFix ? lastFix.acc : Infinity)) onFix(p, true); },
    () => { }, { enableHighAccuracy: false, maximumAge: 10000, timeout: 30000 });
  setTimeout(() => { if (!gotFix) gpsMsg('Still no location after 20 s. Tap here to retry, and check location is on.'); }, 20000);
}
function restartGps() { gotFix = false; startGps(); }
function showDenied() {
  gpsMsg('Location blocked for this site. Tap the lock icon in the address bar, then Permissions, then Location: Allow.');
  $('nearest').textContent = 'Location permission needed';
}
function onFix(p, rough) {
  const c = p.coords;
  if (!rough && lowWatchId !== null && c.accuracy <= 100) { navigator.geolocation.clearWatch(lowWatchId); lowWatchId = null; }
  gotFix = true;
  lastFix = { lat: c.latitude, lon: c.longitude, speed: c.speed, heading: c.heading, acc: c.accuracy, time: p.timestamp };
  gpsMsg('GPS ±' + Math.round(c.accuracy) + ' m' + (c.accuracy > 100 ? ' (rough, waiting for satellites)' : ''), c.accuracy <= 50);
  $('kmh').textContent = c.speed != null && !isNaN(c.speed) ? Math.round(c.speed * 3.6) : '–';
  updateMe();
  evaluate(lastFix);
}
function onGpsError(e) {
  if (e.code === 1) { showDenied(); return; }
  if (!gotFix) gpsMsg(e.code === 3 ? 'GPS is slow to respond… still trying. Tap here to retry.' : 'Location unavailable (' + (e.message || 'no signal') + '). Tap here to retry.');
}
$('gps').addEventListener('click', () => { if (started) restartGps(); });

// ---------- map ----------
async function initMap() {
  class MemSource {
    constructor(buf) { this.buf = buf; }
    getKey() { return 'sydney'; }
    async getBytes(offset, length) { return { data: this.buf.slice(offset, offset + length) }; }
  }
  // The map is split into two parts to stay under Cloudflare's 25 MB per-file limit.
  const parts = await Promise.all(['map/sydney.pmtiles.part0', 'map/sydney.pmtiles.part1']
    .map(async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer())));
  const joined = new Uint8Array(parts[0].length + parts[1].length);
  joined.set(parts[0], 0); joined.set(parts[1], parts[0].length);
  const buf = joined.buffer;
  const protocol = new pmtiles.Protocol();
  protocol.add(new pmtiles.PMTiles(new MemSource(buf)));
  maplibregl.addProtocol('pmtiles', protocol.tile);

  const layers = basemaps.layers('protomaps', basemaps.namedFlavor('dark'), { lang: 'en' })
    .filter((l) => !(l.layout && l.layout['icon-image']));
  map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      glyphs: new URL('glyphs/', location.href).href + '{range}.pbf?f={fontstack}',
      sources: {
        protomaps: { type: 'vector', url: 'pmtiles://sydney', attribution: '© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a> · Protomaps · Cameras © TfNSW' },
        cams: { type: 'geojson', data: camsGeoJson() },
        me: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
      },
      layers
    },
    center: [151.05, -33.86], zoom: 10, minZoom: 8, maxZoom: 18,
    maxBounds: [[150.2, -34.45], [151.65, -33.15]],
    attributionControl: { compact: true }
  });
  map.on('dragstart', () => setFollow(false));
  map.on('load', () => {
    map.addLayer({ id: 'radius', type: 'circle', source: 'cams', filter: ['==', ['get', 'on'], true],
      paint: { 'circle-radius': radiusPx(), 'circle-color': 'rgba(255,40,40,0.08)', 'circle-stroke-color': 'rgba(255,80,80,0.35)', 'circle-stroke-width': 1 } });
    map.addLayer({ id: 'cams', type: 'circle', source: 'cams',
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 4, 15, 9], 'circle-color': ['get', 'color'],
        'circle-opacity': ['case', ['get', 'on'], 1, 0.25], 'circle-stroke-color': '#fff', 'circle-stroke-width': ['case', ['get', 'on'], 1.5, 0] } });
    map.addLayer({ id: 'cam-labels', type: 'symbol', source: 'cams', minzoom: 14, filter: ['==', ['get', 'on'], true],
      layout: { 'text-field': ['get', 'loc'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-max-width': 14, 'text-optional': true },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1.5 } });
    map.addLayer({ id: 'me-halo', type: 'circle', source: 'me', paint: { 'circle-radius': 16, 'circle-color': 'rgba(62,207,110,0.25)' } });
    map.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 8, 'circle-color': '#3ecf6e', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
    map.on('zoom', () => map.setPaintProperty('radius', 'circle-radius', radiusPx()));
    updateMe();
  });
}
// circle radius in pixels for the warning distance (approximate, Sydney latitude)
function radiusPx() {
  const mPerPx = (z) => 156543.03 * Math.cos(-33.86 * Math.PI / 180) / 2 ** z;
  return ['interpolate', ['exponential', 2], ['zoom'], 8, settings.radius / mPerPx(8), 18, settings.radius / mPerPx(18)];
}
function camsGeoJson() {
  const features = [];
  for (const s of sites) for (const [lat, lon] of s.pts) {
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: { t: s.t, loc: s.loc, color: TYPE[s.t].color, on: !!settings.types[s.t] } });
  }
  return { type: 'FeatureCollection', features };
}
function refreshCams() {
  if (map && map.getSource('cams')) { map.getSource('cams').setData(camsGeoJson()); map.setPaintProperty('radius', 'circle-radius', radiusPx()); }
}
function updateMe() {
  if (!map || !lastFix || !map.getSource('me')) return;
  map.getSource('me').setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [lastFix.lon, lastFix.lat] }, properties: {} }] });
  if (follow) map.easeTo({ center: [lastFix.lon, lastFix.lat], zoom: Math.max(map.getZoom(), 14), duration: 800 });
}
function setFollow(on) {
  follow = on;
  $('follow').classList.toggle('on', on);
  $('follow').textContent = on ? 'Following' : 'Re-centre';
  if (on) updateMe();
}

// ---------- UI ----------
function syncSettingsUi() {
  $('radius').value = String(settings.radius);
  $('tF').checked = settings.types.F; $('tR').checked = settings.types.R; $('tM').checked = settings.types.M;
  $('voice').checked = settings.voice; $('vibe').checked = settings.vibe;
  $('mute').textContent = settings.sound ? 'Sound on' : 'Muted';
  $('mute').classList.toggle('on', settings.sound);
  document.querySelector('#start p').textContent =
    `Turns the screen red, beeps and speaks when you're within ${settings.radius} m of a red light or fixed speed camera.`;
}
function saveSettings() {
  settings.radius = Number($('radius').value);
  settings.types = { F: $('tF').checked, R: $('tR').checked, M: $('tM').checked };
  settings.voice = $('voice').checked; settings.vibe = $('vibe').checked;
  for (const k of ['radius', 'types', 'voice', 'vibe']) store.set(k, settings[k]);
  syncSettingsUi(); refreshCams();
  if (lastFix) evaluate(lastFix);
}
['radius', 'tF', 'tR', 'tM', 'voice', 'vibe'].forEach((id) => $(id).addEventListener('change', saveSettings));
$('openSettings').onclick = () => $('settings').classList.add('show');
$('closeSettings').onclick = () => $('settings').classList.remove('show');
$('settings').addEventListener('click', (e) => { if (e.target.id === 'settings') $('settings').classList.remove('show'); });
$('follow').onclick = () => setFollow(true);
$('mute').onclick = () => { settings.sound = !settings.sound; store.set('sound', settings.sound); if (!settings.sound && 'speechSynthesis' in window) speechSynthesis.cancel(); syncSettingsUi(); };
$('test').onclick = () => {
  unlockAudio();
  const s = sites.find((x) => x.t === 'R') || sites[0];
  $('settings').classList.remove('show');
  showAlert(s, settings.radius); beep(3); vibrate([300, 150, 300]);
  setTimeout(() => speak('Test. ' + TYPE[s.t].say + ', ' + settings.radius + ' metres'), 900);
  setTimeout(() => { if (!active) hideAlert(); }, 4000);
};

let started = false;
$('go').onclick = async () => {
  unlockAudio();
  if ('speechSynthesis' in window) try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { }
  started = true;
  $('start').style.display = 'none';
  keepAwake();
  startGps();
};

// ---------- boot ----------
(async function boot() {
  syncSettingsUi();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
  try {
    const data = await (await fetch('data/cameras.json')).json();
    const bySite = new Map();
    for (const [id, t, sz, loc, sub, lat, lon] of data.cams) {
      if (!bySite.has(id)) bySite.set(id, { id, t, sz, loc, sub, pts: [] });
      bySite.get(id).pts.push([lat, lon]);
    }
    sites = [...bySite.values()];
  } catch (e) {
    $('startNote').textContent = 'Could not load the camera list: ' + e.message;
  }
  try { await initMap(); } catch (e) { console.error(e); }
})();

// Hook for testing in a desktop browser: window.camAlertSimulate(lat, lon, speedMs)
window.camAlertSimulate = (lat, lon, speed = 15) =>
  onFix({ coords: { latitude: lat, longitude: lon, accuracy: 8, speed, heading: null }, timestamp: Date.now() });
