/* Sponge: private study recorder. All data lives in this browser (IndexedDB). */
(() => {
'use strict';

// ---------- tiny helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = (n, w = 2) => String(n).padStart(w, '0');
const DAY = 864e5, HOUR = 36e5, MIN = 6e4;
const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const clock = ms => { ms = Math.max(0, ms); const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; };
const dur = ms => { const m = Math.round(ms / MIN); if (m < 60) return `${m}m`; const h = Math.floor(m / 60), r = m % 60; return r ? `${h}h ${r}m` : `${h}h`; };
const hrs = ms => (ms / HOUR).toFixed(ms >= 10 * HOUR ? 0 : 1) + 'h';
const tod = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayLabel = t => {
  const k = dayKey(t), today = dayKey(Date.now()), yest = dayKey(Date.now() - DAY);
  if (k === today) return 'Today'; if (k === yest) return 'Yesterday';
  return new Date(t).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
};
// Muted tag colors that sit on PandaWare navy: steel blue first, then soft companions at the same lightness.
const PALETTE = ['#86aee0', '#9cc3b0', '#d4b98c', '#b7a6d9', '#d9a0a8', '#8fc4cf', '#c3d0da', '#7d93ab', '#a9c98f', '#e0a985'];
const OLD_PALETTE = ['#E3A72F', '#D9604F', '#3E8E6A', '#2F7F8A', '#7A63C4', '#C9568E', '#A9874F', '#5E7882'];
const OLD_TO_NEW = { '#E3A72F': '#d4b98c', '#D9604F': '#d9a0a8', '#3E8E6A': '#9cc3b0', '#2F7F8A': '#86aee0', '#7A63C4': '#b7a6d9', '#C9568E': '#d9a0a8', '#A9874F': '#d4b98c', '#5E7882': '#7d93ab' };

// ---------- storage ----------
const DB = (() => {
  let dbp;
  const open = () => dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('sponge', 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('kv');
      db.createObjectStore('sessions', { keyPath: 'id' });
      db.createObjectStore('frames');
      db.createObjectStore('videos');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const tx = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode), s = t.objectStore(store);
      let out; const r = fn(s);
      if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  };
  return {
    get: (st, k) => tx(st, 'readonly', s => s.get(k)),
    put: (st, v, k) => tx(st, 'readwrite', s => k === undefined ? s.put(v) : s.put(v, k)),
    del: (st, k) => tx(st, 'readwrite', s => s.delete(k)),
    all: st => tx(st, 'readonly', s => s.getAll()),
    clear: st => tx(st, 'readwrite', s => s.clear()),
    delRange: (st, lo, hi) => tx(st, 'readwrite', s => s.delete(IDBKeyRange.bound(lo, hi))),
    keys: st => tx(st, 'readonly', s => s.getAllKeys()),
  };
})();
const frameKey = (sid, i) => `${sid}:${pad(i, 7)}`;

// ---------- state ----------
const DEFAULT_SETTINGS = { goalH: 4, dimAfter: 5, capSec: 60, overlay: true, facing: 'user', mirror: true, filter: 'none' };
const DEFAULT_TAGS = [
  { id: 't1', name: 'Calc', color: PALETTE[0] },
  { id: 't2', name: 'Physics', color: PALETTE[3] },
  { id: 't3', name: 'VIPER', color: PALETTE[2] },
  { id: 't4', name: 'Writing', color: PALETTE[4] },
  { id: 't5', name: 'Reading', color: PALETTE[1] },
];
const S = { ver: 0, settings: { ...DEFAULT_SETTINGS }, tags: [], sessions: [], active: null, curTag: null, tab: 'record', logMode: 'sessions', range: '7',
  tasks: [], events: [], goals: {}, wk: 0, wmode: 'week', calMonth: null, calDay: null };
const tagById = id => S.tags.find(t => t.id === id) || { id: '', name: 'Untagged', color: '#8a9aa8' };
const saveSettings = () => DB.put('kv', S.settings, 'settings');
const saveTags = () => DB.put('kv', S.tags, 'tags');
const saveTasks = () => DB.put('kv', S.tasks, 'tasks');
const saveEvents = () => DB.put('kv', S.events, 'events');
const saveGoals = () => DB.put('kv', S.goals, 'goals');
const taskById = id => S.tasks.find(t => t.id === id);

// ---------- UI primitives ----------
function toast(msg, ms = 2600, act) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  if (act) { const b = document.createElement('button'); b.className = 'toast-act'; b.textContent = act.label; b.onclick = () => { t.hidden = true; act.fn(); }; t.appendChild(b); }
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
function ask(msg, yes = 'OK', danger = false) {
  return new Promise(res => {
    $('#askMsg').textContent = msg; $('#askYes').textContent = yes;
    $('#askYes').className = 'btn ' + (danger ? 'danger' : 'primary');
    $('#askWrap').hidden = false; $('#askYes').focus();
    const done = v => { $('#askWrap').hidden = true; $('#askYes').onclick = $('#askNo').onclick = null; res(v); };
    $('#askYes').onclick = () => done(true); $('#askNo').onclick = () => done(false);
  });
}
function openSheet(html) { const s = $('#sheet'); s.innerHTML = html; $('#sheetWrap').hidden = false; s.scrollTop = 0; return s; }
function closeSheet() {
  $$('#sheet video').forEach(v => { if (v.src.startsWith('blob:')) URL.revokeObjectURL(v.src); });
  $('#sheetWrap').hidden = true; $('#sheet').innerHTML = '';
}

// ---------- tabs ----------
function showTab(tab) {
  S.tab = tab;
  $$('.tabs button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  // during a session the camera view stays mounted behind other tabs so capture keeps running
  const keepCam = !!S.active && (S.active.status === 'rec' || S.active.status === 'paused');
  $$('.view').forEach(v => {
    const isRec = v.dataset.view === 'record';
    v.hidden = v.dataset.view !== tab && !(isRec && keepCam);
    if (isRec) v.classList.toggle('behind', tab !== 'record');
  });
  document.body.classList.toggle('on-record', tab === 'record');
  document.body.classList.remove('peek');
  syncRecMini();
  if (tab === 'record') { armDim(); fxLoop(); } else { disarmDim(); cancelCountdown(); }
  if (tab === 'week') renderWeek();
  if (tab === 'log') renderLog();
  if (tab === 'stats') renderStats();
  if (tab === 'you') renderYou();
  window.scrollTo(0, 0);
}

// ---------- time math ----------
const segMs = sg => (sg.end ?? Date.now()) - sg.start;
const sessMs = s => s.segments.reduce((a, g) => a + segMs(g), 0);
// Walk a span, splitting at day and hour boundaries.
function splitSpan(a, b, cb) {
  let t = a;
  while (t < b) {
    const d = new Date(t); d.setMinutes(60, 0, 0); // next hour boundary (local)
    const n = Math.min(b, d.getTime());
    cb(t, n - t);
    t = n;
  }
}
function allSpans(includeActive = true) {
  const out = [];
  for (const s of S.sessions) for (const g of s.segments) out.push({ start: g.start, end: g.end, tag: g.tag, sid: s.id });
  if (includeActive && S.active) for (const g of S.active.segments) out.push({ start: g.start, end: g.end ?? Date.now(), tag: g.tag, sid: S.active.id });
  return out;
}
function dayTotals(includeActive = true) {
  const m = new Map();
  for (const sp of allSpans(includeActive)) splitSpan(sp.start, sp.end, (t, ms) => { const k = dayKey(t); m.set(k, (m.get(k) || 0) + ms); });
  return m;
}
let todayCache = { key: '', ver: -1, ms: 0 };
function todayMs() {
  const k = dayKey(Date.now());
  if (todayCache.key !== k || todayCache.ver !== S.ver) {
    let ms = 0; const d0 = startOfDay(Date.now()), d1 = d0 + DAY;
    for (const s of S.sessions) { if (s.end < d0 || s.start > d1) continue; for (const g of s.segments) ms += Math.max(0, Math.min(g.end, d1) - Math.max(g.start, d0)); }
    todayCache = { key: k, ver: S.ver, ms };
  }
  let live = 0;
  if (S.active) { const d0 = startOfDay(Date.now()); for (const g of S.active.segments) live += Math.max(0, (g.end ?? Date.now()) - Math.max(g.start, d0)); }
  return todayCache.ms + live;
}

// ---------- camera ----------
const cam = { stream: null, ready: false, off: false };
const video = $('#video');
async function startCamera() {
  stopCamera();
  try {
    cam.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: S.settings.facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
    });
    video.srcObject = cam.stream;
    video.classList.toggle('mirror', S.settings.facing === 'user' && S.settings.mirror);
    video.classList.add('live');
    await video.play().catch(() => {});
    cam.ready = true; cam.off = false;
    $('#camOff').hidden = true; applyLiveFilter();
    cam.stream.getVideoTracks()[0].addEventListener('ended', () => { cam.ready = false; });
  } catch (e) {
    cam.ready = false;
    $('#camOff').hidden = false;
    $('#camOffMsg').textContent = e && e.name === 'NotAllowedError'
      ? 'Camera permission was blocked. Allow it in your browser settings, or record without video.'
      : 'Could not open the camera. You can still record time without video.';
  }
}
function stopCamera() {
  if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
  cam.stream = null; cam.ready = false; video.srcObject = null; video.classList.remove('live');
}

// ---------- capture ----------
const cap = { timer: null, canvas: document.createElement('canvas'), busy: false, lastShot: 0 };
function frameSize() {
  const sw = window.innerWidth || 390, sh = window.innerHeight || 844, long = 960;
  const portrait = sh >= sw, ar = Math.min(sw, sh) / Math.max(sw, sh);
  const a = long, b = Math.round(long * ar / 2) * 2;
  return portrait ? [b, a] : [a, b];
}
async function captureFrame() {
  const A = S.active; if (!A || cap.busy || !cam.ready || video.readyState < 2) return;
  cap.busy = true;
  try {
    const [w, h] = A.size || (A.size = frameSize());
    const c = cap.canvas; c.width = w; c.height = h;
    const x = c.getContext('2d');
    // cover-fit camera into the fixed frame size
    const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(w / vw, h / vh);
    const F = filterDef(), face = F.face ? await faceForCapture() : null;
    x.save();
    if (S.settings.facing === 'user' && S.settings.mirror) { x.translate(w, 0); x.scale(-1, 1); }
    if (F.ops && canvasFilter()) x.filter = cssFilter(F.ops);
    x.drawImage(video, (w - vw * k) / 2, (h - vh * k) / 2, vw * k, vh * k);
    x.filter = 'none';
    if (face) { x.translate((w - vw * k) / 2, (h - vh * k) / 2); x.scale(k, k); drawFace(x, face, F.face); }
    x.restore();
    if (F.ops && !canvasFilter()) applyMatrix(x, w, h, F.ops);
    if (S.settings.overlay) drawOverlay(x, w, h, sessMs(A));
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.62));
    if (!blob || !S.active || S.active.id !== A.id) return;
    const idx = A.nextIdx++;
    await DB.put('frames', blob, frameKey(A.id, idx));
    A.kept.push(idx);
    const capN = S.settings.capSec * 30;
    if (A.kept.length >= capN) { // halve: keep every other frame, capture half as often
      const drop = A.kept.filter((_, i) => i % 2 === 1);
      A.kept = A.kept.filter((_, i) => i % 2 === 0);
      A.interval *= 2;
      for (const d of drop) DB.del('frames', frameKey(A.id, d));
    }
    persistActive();
  } catch (e) { console.warn('capture', e); }
  finally { cap.busy = false; }
}
// Latent-style caption: small tracked tag, big serif time, wordmark. Centered near the bottom.
function drawOverlay(x, w, h, ms) {
  const u = Math.min(w, h) / 100, cx = w / 2;
  const g = x.createLinearGradient(0, h * 0.62, 0, h);
  g.addColorStop(0, 'rgba(4,6,8,0)'); g.addColorStop(1, 'rgba(4,6,8,.72)');
  x.fillStyle = g; x.fillRect(0, h * 0.62, w, h * 0.38);
  x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = u * 2;
  const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60;
  const big = hh ? `${hh}h ${pad(mm)}m` : `${mm}m ${pad(s % 60)}s`;
  const yBig = h - u * 22;
  x.fillStyle = '#e3ebf2';
  x.font = `400 ${u * 13}px "Times New Roman", Times, Tinos, serif`;
  x.fillText(big, cx, yBig);
  x.font = `400 ${u * 5.2}px "Times New Roman", Times, Tinos, serif`;
  const wm = 'Sponge', ww = x.measureText(wm + '.').width;
  x.textAlign = 'left'; x.fillStyle = 'rgba(227,235,242,.9)';
  x.fillText(wm, cx - ww / 2, yBig + u * 9);
  x.fillStyle = '#86aee0'; x.fillText('.', cx - ww / 2 + x.measureText(wm).width, yBig + u * 9);
  x.shadowBlur = 0; x.textAlign = 'start';
}
function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }

// ---------- session control ----------
let wakeLock = null;
async function lockWake() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {} }
function unlockWake() { try { wakeLock && wakeLock.release(); } catch {} wakeLock = null; }
let persistT = 0;
function persistActive(force) {
  if (!S.active) return DB.del('kv', 'active');
  const now = Date.now();
  if (!force && now - persistT < 3000) return;
  persistT = now; S.active.beat = now;
  return DB.put('kv', S.active, 'active');
}
function startSession() {
  const now = Date.now();
  closeFxStrip();
  S.active = { id: uid(), start: now, segments: [{ tag: '', start: now, end: null }], status: 'rec', kept: [], nextIdx: 0, interval: 1000, size: null, video: !cam.off && cam.ready, beat: now };
  lockWake(); persistActive(true); startTicking(); armDim(); syncRecordUI();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}
function pauseSession() {
  const A = S.active; if (!A || A.status !== 'rec') return;
  const g = A.segments.at(-1); g.end = Date.now(); A.status = 'paused';
  persistActive(true); syncRecordUI(); disarmDim(); cancelCountdown(); startPreview();
}
function resumeSession() {
  const A = S.active; if (!A || A.status !== 'paused') return;
  stopPreview();
  A.segments.push({ tag: '', start: Date.now(), end: null }); A.status = 'rec';
  lockWake(); persistActive(true); startTicking(); syncRecordUI(); armDim();
}
async function finishSession() {
  const A = S.active; if (!A) return;
  if (A.status === 'rec') A.segments.at(-1).end = Date.now();
  A.status = 'stopped'; A.end = A.segments.at(-1).end;
  A.segments = A.segments.filter(g => g.end - g.start >= 1000);
  await persistActive(true);
  stopTicking(); disarmDim(); cancelCountdown(); undim(); unlockWake(); stopPreview(); syncRecordUI();
  openReview(A);
}

// ---------- ticking + record UI ----------
let tickT = null;
function startTicking() {
  stopTicking();
  tickT = setInterval(() => {
    const A = S.active; if (!A) return;
    if (A.status === 'rec') {
      if (A.video && Date.now() - cap.lastShot >= A.interval) { cap.lastShot = Date.now(); captureFrame(); }
      persistActive();
    }
    paintClock();
  }, 250);
}
function stopTicking() { clearInterval(tickT); tickT = null; }
function paintClock() {
  const A = S.active, ms = A ? sessMs(A) : 0;
  $('#timer').textContent = clock(ms);
  if (!$('#dim').hidden) { $('#dimTime').textContent = clock(ms); }
  if (!$('#recMini').hidden) $('#recMiniTime').textContent = clock(ms);
  paintToday();
}
function syncRecMini() {
  const A = S.active, on = !!A && (A.status === 'rec' || A.status === 'paused') && S.tab !== 'record';
  const m = $('#recMini'); m.hidden = !on;
  if (on) { m.classList.toggle('paused', A.status === 'paused'); $('.lbl', m).textContent = A.status === 'paused' ? 'Paused' : 'Recording'; $('#recMiniTime').textContent = clock(sessMs(A)); }
  if (!on && S.tab !== 'record') $('#view-record').hidden = true;
}
// tap the record screen while recording: the tab bar shows for a few seconds
let peekT = null;
function peek() {
  document.body.classList.add('peek'); clearTimeout(peekT);
  peekT = setTimeout(() => document.body.classList.remove('peek'), 4000);
}
function paintToday() {
  const t = todayMs(), goal = S.settings.goalH * HOUR;
  $('#todayChip').textContent = `${dur(t)} today`;
  $('#todayPill').textContent = `${dur(t)} of ${S.settings.goalH}h today`;
  const f = Math.min(1, t / goal), C = 289.03;
  $('#goalArc').setAttribute('stroke-dasharray', `${(C * f).toFixed(1)} ${C}`);
}
function syncRecordUI() {
  const A = S.active, st = A?.status;
  const live = st === 'rec', paused = st === 'paused';
  const sh = $('#shutter');
  sh.classList.toggle('live', live); sh.classList.toggle('paused', paused);
  sh.setAttribute('aria-label', live ? 'Pause session' : paused ? 'Resume session' : st === 'stopped' ? 'Review session' : 'Start session');
  $('#finish').hidden = !(live || paused);
  $('#fxBtn').hidden = !!(live || paused);
  document.body.classList.toggle('rec-live', live);
  syncRecMini();
  $('#dimBtn').hidden = !live;
  $('#recBadge').hidden = !(live || paused);
  $('#recBadge').classList.toggle('paused', paused);
  $('#recBadgeText').textContent = paused ? 'Paused' : (A?.video ? 'Recording timelapse' : 'Timing');
  $('#flip').disabled = !!(live || paused);
  $('#kicker').textContent = live ? 'Recording' : paused ? 'Paused' : st === 'stopped' ? 'Unsaved session' : 'Ready';
  $('#dimTag').textContent = '';
  paintClock();
}

// ---------- dim ----------
let dimT = null, dimMoveT = null;
let cdT = null;
function armDim() {
  disarmDim(); const s = S.settings.dimAfter;
  if (s > 0 && S.active?.status === 'rec' && S.tab === 'record' && $('#dim').hidden) dimT = setTimeout(startCountdown, s * 1000);
}
function disarmDim() { clearTimeout(dimT); dimT = null; }
function startCountdown() {
  if (S.active?.status !== 'rec' || S.tab !== 'record' || !$('#sheetWrap').hidden || !$('#askWrap').hidden) return;
  let n = 3; const box = $('#countdown'), num = $('#countNum');
  const show = () => { num.textContent = n; num.classList.remove('tick'); void num.offsetWidth; num.classList.add('tick'); };
  box.hidden = false; show();
  clearInterval(cdT);
  cdT = setInterval(() => { n--; if (n <= 0) { cancelCountdown(); dim(); } else show(); }, 1000);
}
function cancelCountdown() { clearInterval(cdT); cdT = null; $('#countdown').hidden = true; }
function dim() {
  cancelCountdown(); disarmDim();
  if (S.active?.status !== 'rec' || !$('#sheetWrap').hidden) return;
  $('#dim').hidden = false; moveDimClock(); paintClock();
  clearInterval(dimMoveT); dimMoveT = setInterval(moveDimClock, 60000); // drift to avoid burn-in
}
function undim() { $('#dim').hidden = true; clearInterval(dimMoveT); fxLoop(); }
function moveDimClock() {
  const c = $('#dimClock');
  c.style.left = (10 + Math.random() * 55) + 'vw'; c.style.top = (15 + Math.random() * 60) + 'vh';
}


// ---------- pause preview: play the timelapse so far ----------
const pv = { on: false, list: [], idx: 0, queue: [], loading: false, timer: null, sid: null, gen: 0 };
function startPreview() {
  const A = S.active; stopPreview();
  if (!A || A.kept.length < 2) return;
  const n = A.kept.length, step = Math.max(1, Math.ceil(n / 450));
  pv.list = A.kept.filter((_, i) => i % step === 0); pv.idx = 0; pv.queue = []; pv.sid = A.id; pv.on = true; const gen = ++pv.gen;
  const c = $('#preview'); c.hidden = false; $('#previewPill').hidden = false;
  const x = c.getContext('2d');
  const fill = async () => {
    if (pv.loading) return; pv.loading = true;
    try {
      while (pv.on && gen === pv.gen && pv.queue.length < 8) {
        const i = pv.idx; pv.idx = (pv.idx + 1) % pv.list.length;
        const b = await DB.get('frames', frameKey(pv.sid, pv.list[i]));
        if (b) pv.queue.push({ bmp: await createImageBitmap(b), last: i === pv.list.length - 1 });
      }
    } finally { pv.loading = false; }
  };
  let hold = 0;
  const tick = () => {
    if (!pv.on || gen !== pv.gen) return;
    const f = pv.queue.shift();
    if (f) {
      if (c.width !== f.bmp.width) { c.width = f.bmp.width; c.height = f.bmp.height; }
      x.drawImage(f.bmp, 0, 0); f.bmp.close();
      hold = f.last ? 700 : 0;
    }
    fill();
    pv.timer = setTimeout(tick, hold || 1000 / 24);
  };
  fill().then(tick);
}
function stopPreview() {
  pv.on = false; pv.gen++; clearTimeout(pv.timer);
  for (const f of pv.queue) f.bmp.close(); pv.queue = [];
  $('#preview').hidden = true; $('#previewPill').hidden = true;
}

// ---------- filters ----------
const FILTERS = [
  { id: 'none', name: 'Normal' },
  { id: 'warm', name: 'Warm', ops: [['sepia', .22], ['saturate', 1.25], ['contrast', 1.05], ['brightness', 1.03]] },
  { id: 'cool', name: 'Cool', ops: [['saturate', .85], ['hue-rotate', -14], ['contrast', 1.06], ['brightness', 1.02]] },
  { id: 'mono', name: 'Mono', ops: [['grayscale', 1], ['contrast', 1.18]] },
  { id: 'film', name: 'Film', ops: [['sepia', .35], ['contrast', .9], ['brightness', 1.07], ['saturate', .85]] },
  { id: 'dream', name: 'Dreamy', ops: [['saturate', 1.35], ['brightness', 1.08], ['contrast', .88], ['hue-rotate', -8]] },
  { id: 'dalmatian', name: 'Dalmatian', face: 'dalmatian' },
  { id: 'sparkle', name: 'Sparkle', face: 'sparkle' },
  { id: 'puppy', name: 'Puppy', face: 'puppy' },
  { id: 'bunny', name: 'Bunny', face: 'bunny' },
  { id: 'bear', name: 'Bear', face: 'bear' },
  { id: 'kitty', name: 'Kitty', face: 'kitty' },
];
const filterDef = () => FILTERS.find(f => f.id === S.settings.filter) || FILTERS[0];
const cssFilter = ops => ops.map(([n, v]) => `${n}(${v}${n === 'hue-rotate' ? 'deg' : ''})`).join(' ');
let _canF = null;
function canvasFilter() { // real support check: draw red through grayscale and read it back
  if (_canF !== null) return _canF;
  try { const c = document.createElement('canvas'); c.width = c.height = 2; const x = c.getContext('2d', { willReadFrequently: true });
    x.filter = 'grayscale(1)'; x.fillStyle = '#f00'; x.fillRect(0, 0, 2, 2); const d = x.getImageData(0, 0, 1, 1).data; _canF = Math.abs(d[0] - d[1]) < 20;
  } catch { _canF = false; }
  return _canF;
}
function opMatrix(n, v) { // 3x4 affine color matrices from the Filter Effects spec
  const id = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
  if (n === 'brightness') return [[v, 0, 0, 0], [0, v, 0, 0], [0, 0, v, 0]];
  if (n === 'contrast') { const o = (0.5 - 0.5 * v) * 255; return [[v, 0, 0, o], [0, v, 0, o], [0, 0, v, o]]; }
  if (n === 'grayscale') { const g = 1 - v; return [[.2126 + .7874 * g, .7152 - .7152 * g, .0722 - .0722 * g, 0], [.2126 - .2126 * g, .7152 + .2848 * g, .0722 - .0722 * g, 0], [.2126 - .2126 * g, .7152 - .7152 * g, .0722 + .9278 * g, 0]]; }
  if (n === 'sepia') { const g = 1 - v; return [[.393 + .607 * g, .769 - .769 * g, .189 - .189 * g, 0], [.349 - .349 * g, .686 + .314 * g, .168 - .168 * g, 0], [.272 - .272 * g, .534 - .534 * g, .131 + .869 * g, 0]]; }
  if (n === 'saturate') return [[.213 + .787 * v, .715 - .715 * v, .072 - .072 * v, 0], [.213 - .213 * v, .715 + .285 * v, .072 - .072 * v, 0], [.213 - .213 * v, .715 - .715 * v, .072 + .928 * v, 0]];
  if (n === 'hue-rotate') { const a = v * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [[.213 + c * .787 - s * .213, .715 - c * .715 - s * .715, .072 - c * .072 + s * .928, 0], [.213 - c * .213 + s * .143, .715 + c * .285 + s * .140, .072 - c * .072 - s * .283, 0], [.213 - c * .213 - s * .787, .715 - c * .715 + s * .715, .072 + c * .928 + s * .072, 0]]; }
  return id;
}
function composeOps(ops) {
  let M = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
  for (const [n, v] of ops) { const A = opMatrix(n, v); M = A.map(r => [0, 1, 2, 3].map(j => r[0] * M[0][j] + r[1] * M[1][j] + r[2] * M[2][j] + (j === 3 ? r[3] : 0))); }
  return M;
}
function applyMatrix(x, w, h, ops) {
  const M = composeOps(ops), img = x.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    d[i] = M[0][0] * r + M[0][1] * g + M[0][2] * b + M[0][3];
    d[i + 1] = M[1][0] * r + M[1][1] * g + M[1][2] * b + M[1][3];
    d[i + 2] = M[2][0] * r + M[2][1] * g + M[2][2] * b + M[2][3];
  }
  x.putImageData(img, 0, 0);
}
function applyLiveFilter() {
  const F = filterDef();
  video.style.filter = F.ops ? cssFilter(F.ops) : '';
  if (F.face) loadFace(); else clearFx();
  fxLoop();
}
function renderFxStrip() {
  const icon = id => id === 'puppy' ? '<svg viewBox="0 0 32 32"><path d="M6 9c2-4 6-4 7-1l-1 9c-3 1-6-2-6-8zM26 9c-2-4-6-4-7-1l1 9c3 1 6-2 6-8z" fill="#9a6a48"/><ellipse cx="16" cy="20" rx="4" ry="3" fill="#1b1b1b"/><path d="M14 24c0 4 4 4 4 0z" fill="#e88a9a"/></svg>'
    : id === 'dalmatian' ? '<svg viewBox="0 0 32 32"><circle cx="16" cy="17" r="9" fill="#e7a3b4"/><path d="M5 8c3-4 7-3 8 0l-2 6C8 15 5 13 5 8zM27 8c-3-4-7-3-8 0l2 6c3 1 6-1 6-6z" fill="#fff"/><circle cx="8" cy="9" r="1.6" fill="#111"/><circle cx="24" cy="10" r="1.4" fill="#111"/><ellipse cx="16" cy="21" rx="5" ry="3.5" fill="#fff"/><ellipse cx="16" cy="19.5" rx="2.6" ry="1.8" fill="#111"/></svg>'
    : id === 'sparkle' ? '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="10" fill="#e7a3b4"/><path d="M11 10l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1zM21 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" fill="#fff"/></svg>'
    : id === 'bunny' ? '<svg viewBox="0 0 32 32"><path d="M10 15C8 9 9 3 11 3s3 6 2 12zM22 15c2-6 1-12-1-12s-3 6-2 12z" fill="#f4f1f2"/><path d="M11 13c-1-4-.5-8 0-8s1.2 4 .8 8zM21 13c1-4 .5-8 0-8s-1.2 4-.8 8z" fill="#ef9fb0"/><path d="M14.5 21h3L16 23z" fill="#ef8fa1"/></svg>'
    : id === 'bear' ? '<svg viewBox="0 0 32 32"><circle cx="8" cy="9" r="4.5" fill="#8b5a3c"/><circle cx="24" cy="9" r="4.5" fill="#8b5a3c"/><circle cx="8" cy="9" r="2.2" fill="#c9906a"/><circle cx="24" cy="9" r="2.2" fill="#c9906a"/><ellipse cx="16" cy="21" rx="5.5" ry="4" fill="#c9906a"/><ellipse cx="16" cy="19.5" rx="2.4" ry="1.7" fill="#2a1d17"/></svg>'
    : id === 'kitty' ? '<svg viewBox="0 0 32 32"><path d="M7 14L9 4l7 6zM25 14L23 4l-7 6z" fill="#5d6670"/><path d="M14.5 19h3l-1.5 2z" fill="#e88a9a"/><path d="M12 20H4M12 22l-7 2M20 20h8M20 22l7 2" stroke="#e3ebf2" stroke-width="1" stroke-linecap="round"/></svg>' : '';
  $('#fxStrip').innerHTML = FILTERS.map(f => `<button class="fxchip" role="radio" aria-checked="${f.id === S.settings.filter}" data-fx="${f.id}"><span class="sw" ${f.ops ? `style="filter:${cssFilter(f.ops)}"` : ''}>${f.face ? icon(f.id) : f.id === 'none' ? 'Aa' : '<i></i>'}</span>${f.name}</button>`).join('');
}
function toggleFxStrip() {
  const open = $('#fxStrip').hidden; $('#fxStrip').hidden = !open; $('#fxBtn').setAttribute('aria-expanded', open);
  if (open) renderFxStrip();
}
function closeFxStrip() { $('#fxStrip').hidden = true; $('#fxBtn').setAttribute('aria-expanded', 'false'); }

// ---------- face stickers (on-device, face-api tiny models) ----------
const fx = { lib: null, loading: null, last: null, lastT: 0, raf: 0, busy: false, lastDet: 0 };
function loadFace() {
  if (fx.lib) return Promise.resolve(fx.lib);
  if (fx.loading) return fx.loading;
  fx.loading = new Promise((res, rej) => {
    const sc = document.createElement('script'); sc.src = 'vendor/faceapi/face-api.js';
    sc.onload = async () => {
      try {
        const F = window.faceapi;
        await F.nets.tinyFaceDetector.loadFromUri('vendor/faceapi');
        await F.nets.faceLandmark68Net.loadFromUri('vendor/faceapi');
        fx.lib = F; res(F); fxLoop();
      } catch (e) { fx.loading = null; rej(e); }
    };
    sc.onerror = () => { fx.loading = null; rej(new Error('face-api load failed')); };
    document.head.appendChild(sc);
  });
  fx.loading.catch(e => { console.warn(e); toast('Face filters could not load on this device.'); });
  return fx.loading;
}
async function detectFace() {
  if (!fx.lib || !cam.ready || video.readyState < 2) return null;
  const F = fx.lib;
  try {
    const r = await F.detectSingleFace(video, new F.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.4 })).withFaceLandmarks();
    if (!r) return null;
    const pts = r.landmarks.positions.map(p => ({ x: p.x, y: p.y }));
    if (fx.last && Date.now() - fx.lastT < 400) pts.forEach((p, i) => { p.x = fx.last[i].x * 0.45 + p.x * 0.55; p.y = fx.last[i].y * 0.45 + p.y * 0.55; });
    fx.last = pts; fx.lastT = Date.now();
    return pts;
  } catch (e) { return null; }
}
async function faceForCapture() {
  if (!fx.lib) { try { await loadFace(); } catch { return null; } }
  if (fx.last && Date.now() - fx.lastT < 350) return fx.last;
  return (await detectFace()) || (fx.last && Date.now() - fx.lastT < 1500 ? fx.last : null);
}
function clearFx() { const c = $('#fx'); c.getContext('2d').clearRect(0, 0, c.width, c.height); fx.last = null; }
function fxLoop() {
  cancelAnimationFrame(fx.raf);
  const F = filterDef();
  if (!F.face || !fx.lib) return;
  const c = $('#fx'), x = c.getContext('2d');
  const step = async () => {
    if (filterDef().face !== F.face || S.tab !== 'record' || !$('#dim').hidden || document.hidden || !cam.ready) { x.clearRect(0, 0, c.width, c.height); return; }
    const W = c.clientWidth, H = c.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    if (!fx.busy && Date.now() - fx.lastDet > 70) { fx.busy = true; fx.lastDet = Date.now(); detectFace().finally(() => { fx.busy = false; }); }
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height);
    const pts = fx.last && Date.now() - fx.lastT < 600 ? fx.last : null;
    if (pts && video.videoWidth) {
      const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(W / vw, H / vh);
      x.scale(dpr, dpr);
      if (S.settings.facing === 'user' && S.settings.mirror) { x.translate(W, 0); x.scale(-1, 1); }
      x.translate((W - vw * k) / 2, (H - vh * k) / 2); x.scale(k, k);
      drawFace(x, pts, F.face);
    }
    fx.raf = requestAnimationFrame(step);
  };
  fx.raf = requestAnimationFrame(step);
}
const avgPt = (P, a, b) => { let x = 0, y = 0; for (let i = a; i <= b; i++) { x += P[i].x; y += P[i].y; } const n = b - a + 1; return { x: x / n, y: y / n }; };

// glitter: a tile of tiny sparkles, kept in device pixels so it looks the same at any face size
let _glit = null;
function glitterTile() {
  if (_glit) return _glit;
  const c = document.createElement('canvas'); c.width = c.height = 96; const g = c.getContext('2d');
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) {
    const x = rnd() * 96, y = rnd() * 96, r = rnd(), a = .2 + rnd() * .7;
    g.fillStyle = r < .8 ? `rgba(255,255,255,${a})` : `rgba(235,240,255,${a})`;
    const sz = rnd() < .12 ? 1.6 : rnd() < .5 ? 1 : .6; g.fillRect(x, y, sz, sz);
  }
  for (let i = 0; i < 10; i++) { // a few cross-shaped glints
    const x = rnd() * 96, y = rnd() * 96; g.fillStyle = 'rgba(255,255,255,.95)';
    g.fillRect(x - 2, y - .4, 4, .8); g.fillRect(x - .4, y - 2, .8, 4);
  }
  return (_glit = c);
}
function facePath(L, P, x) { // face outline (jaw + raised brow line), with eyes and lips cut out
  const pts = [];
  for (let i = 0; i <= 16; i++) pts.push(L(P[i]));
  for (let i = 26; i >= 17; i--) { const p = L(P[i]); const t = (i - 17) / 9, lift = .2 + .12 * Math.sin(t * Math.PI); pts.push({ x: p.x * 1.04, y: p.y - lift }); }
  const path = new Path2D(); const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  let m = mid(pts.at(-1), pts[0]); path.moveTo(m.x, m.y);
  for (let i = 0; i < pts.length; i++) { const n = mid(pts[i], pts[(i + 1) % pts.length]); path.quadraticCurveTo(pts[i].x, pts[i].y, n.x, n.y); }
  path.closePath();
  const hole = (a, b, grow) => { const ps = []; for (let i = a; i <= b; i++) ps.push(L(P[i])); const cx = ps.reduce((s, p) => s + p.x, 0) / ps.length, cy = ps.reduce((s, p) => s + p.y, 0) / ps.length;
    ps.forEach((p, i) => { const q = { x: cx + (p.x - cx) * grow, y: cy + (p.y - cy) * grow * 1.35 }; i ? path.lineTo(q.x, q.y) : path.moveTo(q.x, q.y); }); path.closePath(); };
  hole(36, 41, 1.45); hole(42, 47, 1.45); hole(48, 59, 1.08);
  return path;
}
function drawGlitter(x, L, P) {
  const path = facePath(L, P, x);
  x.save();
  // soft white sheen that fades out toward the edge of the face, so there's no hard outline
  const sheen = x.createRadialGradient(0, .3, .05, 0, .25, .62);
  sheen.addColorStop(0, 'rgba(255,255,255,.14)'); sheen.addColorStop(.7, 'rgba(255,255,255,.08)'); sheen.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = sheen; x.fill(path, 'evenodd');
  x.globalAlpha = .65;
  const pat = x.createPattern(glitterTile(), 'repeat');
  if (pat && pat.setTransform && x.getTransform) {
    const j = Math.floor(Date.now() / 140) % 8; // shimmer
    pat.setTransform(x.getTransform().inverse().translate(j * 13, j * 7));
    x.fillStyle = pat; x.fill(path, 'evenodd');
  }
  x.restore();
}
function blush(x, nose) {
  for (const sgn of [-1, 1]) {
    const cx = sgn * .29, cy = nose.y * .62, g = x.createRadialGradient(cx, cy, 0, cx, cy, .13);
    g.addColorStop(0, 'rgba(244,120,150,.42)'); g.addColorStop(1, 'rgba(244,120,150,0)');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, .13, 0, Math.PI * 2); x.fill();
  }
}
function earPath(x) { // the floppy ear shape, in ear space
  x.beginPath(); x.moveTo(.18, -.62);
  x.bezierCurveTo(.42, -.82, .74, -.66, .70, -.30);
  x.bezierCurveTo(.68, -.02, .60, .16, .50, .14);
  x.bezierCurveTo(.40, .12, .38, -.10, .36, -.30);
  x.bezierCurveTo(.33, -.46, .26, -.52, .18, -.62); x.closePath();
}
function snout(x, nose, lip, color, shade) {
  const cy = (nose.y + lip.y) / 2 + .01;
  x.fillStyle = color; x.beginPath(); x.ellipse(nose.x - .075, cy, .12, .1, 0, 0, Math.PI * 2); x.ellipse(nose.x + .075, cy, .12, .1, 0, 0, Math.PI * 2); x.fill();
  if (shade) { x.strokeStyle = shade; x.lineWidth = .008; x.beginPath(); x.moveTo(nose.x, nose.y + .03); x.lineTo(nose.x, cy + .05); x.stroke(); }
}
function bigNose(x, nx, ny, s = 1) {
  x.beginPath(); x.moveTo(nx - .1 * s, ny - .03 * s);
  x.bezierCurveTo(nx - .1 * s, ny - .09 * s, nx + .1 * s, ny - .09 * s, nx + .1 * s, ny - .03 * s);
  x.bezierCurveTo(nx + .1 * s, ny + .03 * s, nx + .03 * s, ny + .07 * s, nx, ny + .07 * s);
  x.bezierCurveTo(nx - .03 * s, ny + .07 * s, nx - .1 * s, ny + .03 * s, nx - .1 * s, ny - .03 * s); x.closePath();
  x.fillStyle = '#1b1918'; x.fill();
  x.beginPath(); x.ellipse(nx - .035 * s, ny - .045 * s, .03 * s, .015 * s, -.2, 0, Math.PI * 2); x.fillStyle = 'rgba(255,255,255,.6)'; x.fill();
}

// Draws in video-pixel space. Local frame: origin between the eyes, x along the eye line, 1 unit = face width.
function drawFace(x, P, kind) {
  const le = avgPt(P, 36, 41), re = avgPt(P, 42, 47);
  const c = { x: (le.x + re.x) / 2, y: (le.y + re.y) / 2 };
  const ang = Math.atan2(re.y - le.y, re.x - le.x);
  const u = 2.2 * Math.hypot(re.x - le.x, re.y - le.y) || 1; // eye spacing is steadier than the jawline
  const L = p => { const dx = p.x - c.x, dy = p.y - c.y, ca = Math.cos(-ang), sa = Math.sin(-ang); return { x: (dx * ca - dy * sa) / u, y: (dx * sa + dy * ca) / u }; };
  const nose = L(P[30]), mTop = L(P[62]), mBot = L(P[66]), chin = L(P[8]);
  const open = (mBot.y - mTop.y) / Math.max(.05, chin.y);
  x.save(); x.translate(c.x, c.y); x.rotate(ang); x.scale(u, u);
  x.lineJoin = 'round'; x.lineCap = 'round';
  const lip = L(P[51]);
  if (kind === 'dalmatian' || kind === 'sparkle') {
    drawGlitter(x, L, P);
    if (kind === 'sparkle') blush(x, nose);
    if (kind === 'dalmatian') {
      for (const sgn of [-1, 1]) { // white spotted ears that flop out to the sides
        x.save(); x.scale(sgn, 1); x.translate(.2, -.42); x.rotate(-.55); x.scale(.62, .62);
        earPath(x); x.fillStyle = '#f7f6f4'; x.fill(); x.save(); x.clip();
        x.fillStyle = '#141414';
        for (const [ex, ey, r] of [[.62, -.45, .09], [.44, -.12, .07], [.62, .02, .1], [.3, -.55, .05], [.5, -.62, .05], [.7, -.2, .05]]) { x.beginPath(); x.ellipse(ex, ey, r, r * .8, .4, 0, Math.PI * 2); x.fill(); }
        x.restore(); x.lineWidth = .012; x.strokeStyle = 'rgba(0,0,0,.25)'; earPath(x); x.stroke();
        x.restore();
      }
      snout(x, nose, lip, '#f7f6f4', 'rgba(0,0,0,.35)');
      x.fillStyle = '#141414'; for (const sgn of [-1, 1]) for (const [dx, dy] of [[.12, .05], [.16, .02], [.15, .09]]) { x.beginPath(); x.arc(nose.x + sgn * dx, (nose.y + lip.y) / 2 + dy - .02, .01, 0, Math.PI * 2); x.fill(); }
      bigNose(x, nose.x, nose.y - .01, 1.05);
    }
  } else if (kind === 'bunny') {
    blush(x, nose);
    for (const sgn of [-1, 1]) {
      x.save(); x.scale(sgn, 1); x.translate(.2, -.55); x.rotate(.16);
      x.beginPath(); x.moveTo(-.07, 0); x.bezierCurveTo(-.12, -.35, -.06, -.72, .02, -.74); x.bezierCurveTo(.1, -.72, .14, -.35, .08, 0); x.closePath();
      x.fillStyle = '#f6f3f4'; x.fill();
      x.beginPath(); x.moveTo(-.035, -.04); x.bezierCurveTo(-.07, -.33, -.03, -.62, .015, -.64); x.bezierCurveTo(.06, -.62, .08, -.33, .045, -.04); x.closePath();
      x.fillStyle = '#efa0b2'; x.fill();
      x.restore();
    }
    const nx = nose.x, ny = nose.y;
    x.beginPath(); x.moveTo(nx - .045, ny - .03); x.lineTo(nx + .045, ny - .03); x.lineTo(nx, ny + .025); x.closePath(); x.fillStyle = '#ef8fa1'; x.fill();
    x.strokeStyle = 'rgba(255,255,255,.85)'; x.lineWidth = .007;
    for (const sgn of [-1, 1]) for (const a of [-.03, .02]) { x.beginPath(); x.moveTo(nx + sgn * .08, ny + .02 + a); x.lineTo(nx + sgn * .36, ny + a * 2.2); x.stroke(); }
    if (open > .08) { x.fillStyle = '#fff'; x.fillRect(mTop.x - .045, mTop.y, .042, .06); x.fillRect(mTop.x + .003, mTop.y, .042, .06); }
  } else if (kind === 'bear') {
    blush(x, nose);
    for (const sgn of [-1, 1]) { const ex = sgn * .4, ey = -.62;
      x.fillStyle = '#7d5036'; x.beginPath(); x.arc(ex, ey, .14, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#c4916d'; x.beginPath(); x.arc(ex, ey + .01, .075, 0, Math.PI * 2); x.fill(); }
    snout(x, nose, lip, '#d2a07b', 'rgba(60,35,25,.45)');
    bigNose(x, nose.x, nose.y - .005, .85);
  } else if (kind === 'puppy') {
    for (const sgn of [-1, 1]) { // floppy ears
      x.save(); x.scale(sgn, 1); x.translate(.158, -.238); x.scale(.68, .68);
      x.beginPath(); x.moveTo(.18, -.62);
      x.bezierCurveTo(.42, -.82, .74, -.66, .70, -.30);
      x.bezierCurveTo(.68, -.02, .60, .16, .50, .14);
      x.bezierCurveTo(.40, .12, .38, -.10, .36, -.30);
      x.bezierCurveTo(.33, -.46, .26, -.52, .18, -.62); x.closePath();
      x.fillStyle = '#8b5a3c'; x.fill();
      x.beginPath(); x.moveTo(.30, -.56);
      x.bezierCurveTo(.48, -.66, .64, -.52, .61, -.28);
      x.bezierCurveTo(.59, -.08, .53, .05, .48, .04);
      x.bezierCurveTo(.43, .02, .43, -.16, .41, -.32); x.closePath();
      x.fillStyle = '#c9906a'; x.fill();
      x.restore();
    }
    if (open > .1) { // tongue
      const ty = mTop.y + (mBot.y - mTop.y) * .35, len = Math.min(.34, .1 + open * .55);
      x.beginPath(); x.moveTo(-.09, ty); x.lineTo(.09, ty);
      x.bezierCurveTo(.10, ty + len * .7, .07, ty + len, 0, ty + len);
      x.bezierCurveTo(-.07, ty + len, -.10, ty + len * .7, -.09, ty); x.closePath();
      x.fillStyle = '#ef8fa1'; x.fill();
      x.beginPath(); x.moveTo(0, ty + .02); x.lineTo(0, ty + len * .6); x.strokeStyle = '#d06c80'; x.lineWidth = .012; x.stroke();
    }
    // nose
    const nx = nose.x, ny = nose.y - .02;
    x.beginPath(); x.moveTo(nx - .1, ny - .03);
    x.bezierCurveTo(nx - .1, ny - .09, nx + .1, ny - .09, nx + .1, ny - .03);
    x.bezierCurveTo(nx + .1, ny + .03, nx + .03, ny + .07, nx, ny + .07);
    x.bezierCurveTo(nx - .03, ny + .07, nx - .1, ny + .03, nx - .1, ny - .03); x.closePath();
    x.fillStyle = '#1d1a19'; x.fill();
    x.beginPath(); x.ellipse(nx - .035, ny - .045, .03, .015, -.2, 0, Math.PI * 2); x.fillStyle = 'rgba(255,255,255,.55)'; x.fill();
    x.fillStyle = 'rgba(70,45,35,.55)';
    for (const sgn of [-1, 1]) for (const [dx, dy] of [[.14, .04], [.19, .02], [.17, .09]]) { x.beginPath(); x.arc(nx + sgn * dx, ny + dy, .012, 0, Math.PI * 2); x.fill(); }
  } else if (kind === 'kitty') {
    for (const sgn of [-1, 1]) {
      x.save(); x.scale(sgn, 1); x.translate(.06, -.2); x.scale(.72, .72);
      x.beginPath(); x.moveTo(.12, -.58); x.quadraticCurveTo(.30, -1.05, .38, -1.02); x.quadraticCurveTo(.48, -.80, .50, -.46); x.closePath();
      x.fillStyle = '#5d6670'; x.fill();
      x.beginPath(); x.moveTo(.20, -.60); x.quadraticCurveTo(.32, -.92, .37, -.90); x.quadraticCurveTo(.43, -.74, .44, -.52); x.closePath();
      x.fillStyle = '#e9a8b4'; x.fill();
      x.restore();
    }
    const nx = nose.x, ny = nose.y - .01;
    x.beginPath(); x.moveTo(nx - .05, ny - .03); x.lineTo(nx + .05, ny - .03); x.lineTo(nx, ny + .03); x.closePath(); x.fillStyle = '#e98fa0'; x.fill();
    x.strokeStyle = 'rgba(245,248,250,.9)'; x.lineWidth = .009;
    for (const sgn of [-1, 1]) for (const [a, b] of [[-.03, -.07], [.01, .01], [.05, .09]]) { x.beginPath(); x.moveTo(nx + sgn * .1, ny + a + .02); x.lineTo(nx + sgn * .5, ny + b + .02); x.stroke(); }
  }
  x.restore();
}

// ---------- timelapse render ----------
async function renderTimelapse(A, onProgress) {
  const n = A.kept.length; if (n < 2) return null;
  const first = await DB.get('frames', frameKey(A.id, A.kept[0]));
  const bmp0 = await createImageBitmap(first);
  const w = bmp0.width & ~1, h = bmp0.height & ~1; bmp0.close();
  const fps = 30;
  if ('VideoEncoder' in window && window.Mp4Muxer) {
    try { return await encodeWebCodecs(A, w, h, fps, onProgress); } catch (e) { console.warn('webcodecs failed, falling back', e); }
  }
  return encodeRecorder(A, w, h, fps, onProgress);
}
async function pickAvc(w, h) {
  for (const codec of ['avc1.42001f', 'avc1.4d001f', 'avc1.640028', 'avc1.42E01E']) {
    const cfg = { codec, width: w, height: h, bitrate: 2_500_000, framerate: 30 };
    try { const r = await VideoEncoder.isConfigSupported(cfg); if (r.supported) return cfg; } catch {}
  }
  return null;
}
async function encodeWebCodecs(A, w, h, fps, onProgress) {
  const cfg = await pickAvc(w, h); if (!cfg) throw new Error('no avc');
  const muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: w, height: h }, fastStart: 'in-memory' });
  let err = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { err = e; } });
  enc.configure(cfg);
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d');
  for (let i = 0; i < A.kept.length; i++) {
    if (err) throw err;
    const blob = await DB.get('frames', frameKey(A.id, A.kept[i])); if (!blob) continue;
    const bmp = await createImageBitmap(blob); x.drawImage(bmp, 0, 0, w, h); bmp.close();
    const vf = new VideoFrame(c, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
    enc.encode(vf, { keyFrame: i % 60 === 0 }); vf.close();
    while (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5));
    if (i % 10 === 0) onProgress?.(i / A.kept.length);
  }
  await enc.flush(); enc.close(); if (err) throw err;
  muxer.finalize();
  onProgress?.(1);
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}
async function encodeRecorder(A, w, h, fps, onProgress) {
  if (!('MediaRecorder' in window)) return null;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  const stream = c.captureStream(fps);
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 2_500_000 } : {});
  const parts = []; rec.ondataavailable = e => e.data.size && parts.push(e.data);
  const stopped = new Promise(r => rec.onstop = r);
  // preload a few frames ahead so playback timing stays smooth
  const bmps = []; let loadI = 0;
  const loadMore = async () => { while (bmps.length < 20 && loadI < A.kept.length) { const b = await DB.get('frames', frameKey(A.id, A.kept[loadI++])); if (b) bmps.push(await createImageBitmap(b)); } };
  await loadMore();
  rec.start();
  const t0 = performance.now(); let shown = 0;
  while (shown < A.kept.length) {
    const due = t0 + shown * 1000 / fps, wait = due - performance.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    const b = bmps.shift(); if (b) { x.drawImage(b, 0, 0, w, h); b.close(); }
    shown++; if (shown % 10 === 0) onProgress?.(shown / A.kept.length);
    if (bmps.length < 8) loadMore();
  }
  await new Promise(r => setTimeout(r, 200));
  rec.stop(); await stopped; stream.getTracks().forEach(t => t.stop());
  onProgress?.(1);
  return new Blob(parts, { type: rec.mimeType || 'video/webm' });
}

// ---------- review / edit sheet ----------
// open tasks for a tag near a given time (this week first, then carried over), plus the selected one
function weekKeyOf(t) { const d = startOfDay(t); return dayKey(d - ((new Date(d).getDay() + 6) % 7) * DAY); }
function tasksFor(tag, sel, when = Date.now()) {
  if (!tag) return [];
  const wk = weekKeyOf(when);
  return S.tasks.filter(t => t.tag === tag && (t.id === sel || (!t.done && t.week <= wk)))
    .sort((a, b) => (b.week === wk) - (a.week === wk) || b.week.localeCompare(a.week));
}
function taskOptions(tag, sel, when) {
  return `<option value="">No specific task</option>` + tasksFor(tag, sel, when).map(t => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.title)}</option>`).join('');
}
function tagOptions(sel) {
  const opts = S.tags.map(t => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`);
  if (!S.tags.some(t => t.id === sel)) opts.unshift(`<option value="${esc(sel)}" selected>Untagged</option>`);
  return opts.join('');
}
const toTime = t => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function fromTime(base, val, after) { // val "HH:MM" on base's day; if before `after`, roll to next day
  const [H, M] = val.split(':').map(Number); const d = new Date(base); d.setHours(H, M, 0, 0);
  let t = d.getTime(); if (after != null && t < after) t += DAY; return t;
}
function segRows(segs) {
  return segs.map((g, i) => `
    <div class="segrow" data-i="${i}">
      <select class="tagsel" data-f="tag" style="--c:${tagById(g.tag).color}" aria-label="Tag for block ${i + 1}">${tagOptions(g.tag)}</select>
      ${tasksFor(g.tag, g.task, g.start).length || g.task ? `<select class="tasksel" data-f="task" aria-label="Task for block ${i + 1}">${taskOptions(g.tag, g.task, g.start)}</select>` : ''}
      <div class="times"><input type="time" data-f="start" value="${toTime(g.start)}" aria-label="Start"> – <input type="time" data-f="end" value="${toTime(g.end)}" aria-label="End"></div>
      <div class="meta"><span class="d">${dur(g.end - g.start)}</span>
        <span class="row"><button class="btn ghost sm" data-act="split">Split</button>${segs.length > 1 ? '<button class="btn ghost sm" data-act="rm">Remove</button>' : ''}</span></div>
    </div>`).join('');
}
function editorHTML(s, { title, isNew, videoBlock = '' }) {
  return `
    <div class="sheet-head"><h2 id="sheetTitle">${title}</h2><button class="link" data-act="close">Close</button></div>
    ${videoBlock}
    ${isNew === 'manual' ? `<label class="field"><span>Date</span><input type="date" id="edDate" value="${dayKey(s.start)}"></label>` : ''}
    ${isNew === 'review' ? `<div id="alloc"></div><button class="link" data-act="exact" id="exactBtn">Edit exact times instead</button>` : ''}
    <div id="exactWrap" ${isNew === 'review' ? 'hidden' : ''}>
      <div class="total-line"><strong id="edTotal">${dur(sessMs(s))}</strong><span class="sess-time">What was each block for?</span></div>
      <div class="segs" id="segs">${segRows(s.segments)}</div>
    </div>
    <label class="field"><span>Note</span><textarea id="edNote" placeholder="What did you get done?">${esc(s.note || '')}</textarea></label>
    <div class="sheet-foot">
      ${isNew === 'review' ? '<button class="btn danger" data-act="discard">Discard</button>' : isNew === 'manual' ? '<span></span>' : '<button class="btn danger" data-act="delete">Delete session</button>'}
      <button class="btn primary" data-act="save">Save</button>
    </div>`;
}
function wireEditor(sheet, s, { onSave, onDiscard, onDelete, beforeSave }) {
  const refresh = () => { $('#segs', sheet).innerHTML = segRows(s.segments); $('#edTotal', sheet).textContent = dur(sessMs(s)); };
  sheet.addEventListener('change', e => {
    const row = e.target.closest('.segrow'); if (!row) { if (e.target.id === 'edDate') { const [Y, Mo, D] = e.target.value.split('-').map(Number); const shift = new Date(Y, Mo - 1, D).getTime() - startOfDay(s.segments[0].start); s.segments.forEach(g => { g.start += shift; g.end += shift; }); refresh(); } return; }
    const g = s.segments[+row.dataset.i], f = e.target.dataset.f;
    if (f === 'tag') { g.tag = e.target.value; g.task = ''; }
    if (f === 'task') g.task = e.target.value;
    if (f === 'start' && e.target.value) { const len = g.end - g.start; g.start = fromTime(g.start, e.target.value); if (g.end <= g.start) g.end = g.start + len; }
    if (f === 'end' && e.target.value) g.end = fromTime(g.start, e.target.value, g.start + 1);
    s.segments.sort((a, b) => a.start - b.start);
    refresh();
  });
  sheet.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act, row = b.closest('.segrow'), i = row ? +row.dataset.i : -1;
    if (act === 'close') { if (onDiscard && !(await ask('Close without saving? This session will be kept so you can save it later.', 'Keep for later'))) return; closeSheet(); return; }
    if (act === 'split') { const g = s.segments[i], mid = Math.round((g.start + g.end) / 2 / MIN) * MIN; s.segments.splice(i + 1, 0, { tag: g.tag, task: g.task, start: mid, end: g.end }); g.end = mid; refresh(); }
    if (act === 'rm') { s.segments.splice(i, 1); refresh(); }
    if (act === 'exact') { beforeSave?.(); s._exact = true; $('#alloc', sheet).hidden = true; b.hidden = true; $('#exactWrap', sheet).hidden = false; refresh(); return; }
    if (act === 'save') { if (beforeSave && !s._exact && beforeSave() === false) return; s.note = $('#edNote', sheet).value.trim(); s.segments = s.segments.filter(g => g.end > g.start); if (!s.segments.length) { toast('Add at least one block of time'); return; } s.start = s.segments[0].start; s.end = s.segments.at(-1).end; await onSave(s); closeSheet(); }
    if (act === 'discard' && onDiscard && await ask('Discard this session and its timelapse?', 'Discard', true)) { await onDiscard(); closeSheet(); }
    if (act === 'delete' && onDelete && await ask('Delete this session? Its timelapse goes too.', 'Delete', true)) { await onDelete(); closeSheet(); }
    if (act === 'download') downloadVideo(s);
    if (act === 'share') shareVideo(s);
  });
}
async function openReview(A) {
  const s = { id: A.id, start: A.start, end: A.end, segments: A.segments.map(g => ({ ...g })), note: '' };
  if (!s.segments.length) { await dropActive(A); toast('Session was under a second, so nothing was saved'); return; }
  const hasFrames = A.kept.length >= 2;
  const sheet = openSheet(editorHTML(s, { title: `Nice. ${dur(sessMs(s))} logged.`, isNew: 'review',
    videoBlock: hasFrames ? `<div id="vidSlot"><div class="render">Making your timelapse…<div class="progress"><span id="prog"></span></div></div></div>` : '' }));
  let renderP = Promise.resolve();
  const al = makeAllocator($('#alloc', sheet), s);
  wireEditor(sheet, s, {
    beforeSave: () => al.commit(),
    onSave: async ss => { const b = $('[data-act=save]', sheet); if (b) { b.disabled = true; b.textContent = 'Finishing video…'; } await renderP; await saveSession(ss, A); toast('Saved'); },
    onDiscard: async () => { await dropActive(A); toast('Discarded'); },
  });
  if (hasFrames) {
    renderP = (async () => {
      let blob = await DB.get('videos', A.id);
      if (!blob) {
        try {
          blob = await renderTimelapse(A, p => { const el = $('#prog'); if (el) el.style.width = (p * 100).toFixed(0) + '%'; });
          if (blob && S.active?.id === A.id) await DB.put('videos', blob, A.id);
        } catch (e) { console.warn('render', e); blob = null; }
      }
      const slot = $('#vidSlot'); if (!slot) return;
      slot.innerHTML = blob ? videoHTML(blob, s.id) : '<div class="render">This browser could not make a video, but your time was logged.</div>';
    })();
  }
}

// ---------- "what was this for?": pick tags, drag to split the time ----------
function makeAllocator(box, s) {
  const spans = s.segments.map(g => ({ start: g.start, end: g.end })); // real recorded time, pauses excluded
  const total = spans.reduce((a, g) => a + g.end - g.start, 0);
  const stepMs = total >= 90 * MIN ? 5 * MIN : total >= 10 * MIN ? MIN : Math.max(1000, Math.round(total / 20 / 1000) * 1000);
  // start from existing tags (recovered/older sessions), otherwise nothing picked
  let parts = [];
  for (const g of s.segments) if (g.tag) { const p = parts.find(x => x.tag === g.tag); if (p) p.ms += g.end - g.start; else parts.push({ tag: g.tag, task: g.task || '', ms: g.end - g.start }); }
  const snap = v => Math.round(v / stepMs) * stepMs;
  const fixTotal = () => { if (!parts.length) return; let sum = 0; parts.forEach((p, i) => { if (i < parts.length - 1) { p.ms = Math.max(stepMs, snap(p.ms)); sum += p.ms; } }); parts.at(-1).ms = total - sum; if (parts.at(-1).ms < stepMs && parts.length > 1) { parts.forEach(p => p.ms = total / parts.length); fixTotal(); } };
  const even = () => { parts.forEach(p => p.ms = total / parts.length); fixTotal(); };
  const durS = ms => total < 10 * MIN ? (ms < MIN ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / MIN)}m ${pad(Math.round(ms % MIN / 1000))}s`) : dur(ms);
  function paint() {
    box.innerHTML = `
      <div class="forwhat"><span class="lab">What was this for?</span>
        <div class="tagpick">${S.tags.map(t => `<button class="chip" data-pick="${t.id}" aria-pressed="${parts.some(p => p.tag === t.id)}" style="--c:${t.color}"><span class="sw"></span>${esc(t.name)}</button>`).join('')}</div>
      </div>
      ${parts.length > 1 ? `
        <div class="splitbar" id="splitbar">${parts.map(p => `<div class="part" style="width:${(p.ms / total * 100).toFixed(3)}%;background:${tagById(p.tag).color}">${p.ms / total > .16 ? durS(p.ms) : ''}</div>`).join('')}
          ${parts.slice(0, -1).map((_, i) => `<div class="knob" data-k="${i}" style="left:${(parts.slice(0, i + 1).reduce((a, p) => a + p.ms, 0) / total * 100).toFixed(3)}%" role="slider" aria-label="Split between ${esc(tagById(parts[i].tag).name)} and ${esc(tagById(parts[i + 1].tag).name)}" tabindex="0"></div>`).join('')}
        </div>
        <p class="splithint">Drag the handles to split ${durS(total)}. Snaps to ${stepMs >= MIN ? dur(stepMs) : Math.round(stepMs / 1000) + 's'}.</p>` : ''}
      ${parts.length ? `<div class="allocrows">${parts.map((p, i) => `
        <div class="allocrow" data-i="${i}" style="--c:${tagById(p.tag).color}"><i></i><span class="nm">${esc(tagById(p.tag).name)}</span>
          <span class="amt">${parts.length > 1 ? `<button data-adj="-1" aria-label="Less">−</button>` : ''}<span>${durS(p.ms)}</span>${parts.length > 1 ? `<button data-adj="1" aria-label="More">+</button>` : ''}</span>
          ${tasksFor(p.tag, p.task, s.start).length ? `<select data-task aria-label="Task for ${esc(tagById(p.tag).name)}">${taskOptions(p.tag, p.task, s.start)}</select>` : ''}
        </div>`).join('')}</div>` : `<p class="splithint">Pick one or more. With more than one, you'll get a slider to split the time.</p>`}`;
    const bar = $('#splitbar', box);
    if (bar) $$('.knob', bar).forEach(k => {
      const i = +k.dataset.k;
      k.onpointerdown = e => {
        e.preventDefault(); k.setPointerCapture(e.pointerId);
        const r = bar.getBoundingClientRect();
        const before = parts.slice(0, i).reduce((a, p) => a + p.ms, 0), pair = parts[i].ms + parts[i + 1].ms;
        const move = ev => {
          const at = (ev.clientX - r.left) / r.width * total;
          const a = Math.min(pair - stepMs, Math.max(stepMs, snap(at - before)));
          if (a !== parts[i].ms) { parts[i].ms = a; parts[i + 1].ms = pair - a; partial(); }
        };
        k.onpointermove = move;
        k.onpointerup = k.onpointercancel = () => { k.onpointermove = null; paint(); };
      };
      k.onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); adj(i, e.key === 'ArrowRight' ? 1 : -1); } };
    });
  }
  function partial() { // cheap update while dragging
    const bar = $('#splitbar', box); if (!bar) return;
    let acc = 0;
    $$('.part', bar).forEach((el, j) => { el.style.width = (parts[j].ms / total * 100).toFixed(3) + '%'; el.textContent = parts[j].ms / total > .16 ? durS(parts[j].ms) : ''; });
    $$('.knob', bar).forEach((el, j) => { acc += parts[j].ms; el.style.left = (acc / total * 100).toFixed(3) + '%'; });
    $$('.allocrow .amt > span', box).forEach((el, j) => { el.textContent = durS(parts[j].ms); });
  }
  function adj(i, dir) { // +/- moves time between this tag and its neighbor
    const j = i < parts.length - 1 ? i + 1 : i - 1; if (j < 0) return;
    const d = dir * stepMs;
    if (parts[i].ms + d < stepMs || parts[j].ms - d < stepMs) return;
    parts[i].ms += d; parts[j].ms -= d; paint();
  }
  box.addEventListener('click', e => {
    const pk = e.target.closest('[data-pick]');
    if (pk) { const id = pk.dataset.pick, k = parts.findIndex(p => p.tag === id); if (k >= 0) parts.splice(k, 1); else parts.push({ tag: id, task: '', ms: 0 }); even(); paint(); return; }
    const a = e.target.closest('[data-adj]'); if (a) adj(+a.closest('[data-i]').dataset.i, +a.dataset.adj);
  });
  box.addEventListener('change', e => { if (e.target.matches('[data-task]')) parts[+e.target.closest('[data-i]').dataset.i].task = e.target.value; });
  paint();
  return {
    // turn the split into real segments by walking the recorded spans in order
    commit() {
      if (!parts.length) { toast('Pick what this session was for'); return false; }
      const out = []; let pi = 0, left = parts[0].ms;
      for (const sp of spans) {
        let t = sp.start;
        while (t < sp.end) {
          const p = parts[pi], take = pi === parts.length - 1 ? sp.end - t : Math.min(sp.end - t, left);
          if (take > 0) out.push({ tag: p.tag, task: p.task || '', start: t, end: t + take });
          t += take; left -= take;
          if (left <= 0 && pi < parts.length - 1) { pi++; left = parts[pi].ms; }
          if (take <= 0 && pi === parts.length - 1) break;
        }
      }
      s.segments = out.filter(g => g.end > g.start);
      return true;
    },
  };
}

function videoHTML(blob, id) {
  const url = URL.createObjectURL(blob);
  return `<video src="${url}" controls playsinline loop autoplay muted></video>
    <div class="row" style="margin-top:10px"><button class="btn ghost sm" data-act="download">Download</button>${navigator.canShare ? '<button class="btn ghost sm" data-act="share">Share</button>' : ''}<span class="sess-time">${(blob.size / 1048576).toFixed(1)} MB</span></div>`;
}
async function saveSession(s, A) {
  const rec = { id: s.id, start: s.start, end: s.end, segments: s.segments.map(g => ({ tag: g.tag, start: g.start, end: g.end, ...(g.task ? { task: g.task } : {}) })), note: s.note || '', video: !!(await DB.get('videos', s.id)), manual: !!s.manual };
  await DB.put('sessions', rec);
  const i = S.sessions.findIndex(x => x.id === rec.id); if (i >= 0) S.sessions[i] = rec; else S.sessions.push(rec);
  S.sessions.sort((a, b) => b.start - a.start); S.ver++;
  if (A) await dropActive(A, true);
  paintToday(); if (S.tab === 'log') renderLog(); if (S.tab === 'stats') renderStats();
}
async function dropActive(A, keepVideo) {
  if (S.active && S.active.id === A.id) S.active = null;
  await DB.del('kv', 'active');
  await DB.delRange('frames', `${A.id}:`, `${A.id}:\uffff`);
  if (!keepVideo) await DB.del('videos', A.id);
  syncRecordUI(); renderRecover();
}
async function downloadVideo(s) {
  const b = await DB.get('videos', s.id); if (!b) return;
  const a = document.createElement('a'); a.href = URL.createObjectURL(b);
  a.download = `sponge-${dayKey(s.start)}-${tod(s.start).replace(/[^0-9a-z]/gi, '')}.${b.type.includes('mp4') ? 'mp4' : 'webm'}`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function shareVideo(s) {
  const b = await DB.get('videos', s.id); if (!b) return;
  const f = new File([b], `sponge-${dayKey(s.start)}.${b.type.includes('mp4') ? 'mp4' : 'webm'}`, { type: b.type });
  try { if (navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: 'Study timelapse' }); else downloadVideo(s); } catch {}
}

// ---------- recovery ----------
function renderRecover() {
  const A = S.active, box = $('#recover');
  if (!A || !A._recovered) { box.hidden = true; return; }
  const last = A.status === 'stopped' ? A.end : A.beat;
  box.hidden = false;
  box.innerHTML = A.status === 'stopped'
    ? `<p>You have an unsaved session from ${dayLabel(A.start).toLowerCase()} at ${tod(A.start)}.</p><div class="row"><button class="btn primary sm" data-rec="review">Review and save</button></div>`
    : `<p>Your session from ${tod(A.start)} was interrupted. It's paused at ${tod(last)}, so the gap isn't counted.</p><div class="row"><button class="btn primary sm" data-rec="finish">Finish and save</button><button class="btn ghost sm" data-rec="resume">Keep going</button></div>`;
}
async function onRecover(act) {
  const A = S.active; if (!A) return;
  A._recovered = false; renderRecover();
  if (act === 'review') openReview(A);
  if (act === 'finish') await finishSession();
  if (act === 'resume') resumeSession();
}

// ---------- log ----------
async function renderLog() {
  const box = $('#logList');
  $$('[data-logmode]').forEach(b => b.setAttribute('aria-selected', b.dataset.logmode === S.logMode));
  $('#addManual').hidden = S.logMode !== 'sessions';
  if (!S.sessions.length) { box.innerHTML = `<p class="empty">No sessions yet. Record one, or add time by hand.</p>`; return; }
  if (S.logMode === 'reels') {
    const withVid = S.sessions.filter(s => s.video);
    if (!withVid.length) { box.innerHTML = `<p class="empty">Timelapses from your sessions will show up here.</p>`; return; }
    box.innerHTML = `<div class="reels">${withVid.map(s => `<figure class="reel" data-reel="${s.id}"><video muted playsinline loop preload="metadata"></video><figcaption><b>${dur(sessMs(s))}</b><span>${esc(dayLabel(s.start))}</span></figcaption></figure>`).join('')}</div>`;
    for (const s of withVid) {
      const b = await DB.get('videos', s.id), el = $(`[data-reel="${s.id}"] video`, box);
      if (b && el) { el.src = URL.createObjectURL(b); el.addEventListener('loadeddata', () => { el.currentTime = Math.min(1, el.duration / 2 || 0); }, { once: true }); }
    }
    return;
  }
  const groups = new Map();
  for (const s of S.sessions) { const k = dayKey(s.start); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
  let html = '';
  for (const [, list] of groups) {
    const tot = list.reduce((a, s) => a + sessMs(s), 0);
    html += `<div class="day"><h2>${esc(dayLabel(list[0].start))}</h2><span>${dur(tot)}</span></div>`;
    for (const s of list) {
      const ms = sessMs(s), byTag = new Map();
      s.segments.forEach(g => byTag.set(g.tag, (byTag.get(g.tag) || 0) + segMs(g)));
      html += `<button class="sess" data-sess="${s.id}">
        <div class="sess-top"><span class="sess-time">${tod(s.start)} – ${tod(s.end)}${s.manual ? ' · added by hand' : ''}</span><span class="sess-dur">${dur(ms)}</span></div>
        <div class="bar">${s.segments.map(g => `<span style="width:${(segMs(g) / ms * 100).toFixed(2)}%;background:${tagById(g.tag).color}"></span>`).join('')}</div>
        <div class="tags">${[...byTag].map(([t, v]) => `<span><i style="background:${tagById(t).color}"></i>${esc(tagById(t).name)} ${dur(v)}</span>`).join('')}${s.video ? '<span class="has-video">▶ timelapse</span>' : ''}</div>
        ${s.note ? `<p class="sess-note">${esc(s.note)}</p>` : ''}
      </button>`;
    }
  }
  box.innerHTML = html;
}
async function openEdit(id) {
  const orig = S.sessions.find(s => s.id === id); if (!orig) return;
  const s = JSON.parse(JSON.stringify(orig));
  const blob = s.video ? await DB.get('videos', id) : null;
  const sheet = openSheet(editorHTML(s, { title: `${dayLabel(s.start)}, ${tod(s.start)}`, videoBlock: blob ? videoHTML(blob, id) : '' }));
  wireEditor(sheet, s, {
    onSave: async ss => { await saveSession(ss); toast('Saved'); },
    onDelete: async () => { await DB.del('sessions', id); await DB.del('videos', id); S.sessions = S.sessions.filter(x => x.id !== id); S.ver++; paintToday(); renderLog(); toast('Deleted'); },
  });
}
function openManual() {
  const end = Math.floor(Date.now() / (5 * MIN)) * 5 * MIN, start = end - HOUR;
  const s = { id: uid(), start, end, manual: true, segments: [{ tag: S.curTag || S.tags[0]?.id || '', start, end }], note: '' };
  const sheet = openSheet(editorHTML(s, { title: 'Add time by hand', isNew: 'manual' }));
  wireEditor(sheet, s, { onSave: async ss => { ss.manual = true; await saveSession(ss); toast('Added'); } });
}

// ---------- stats ----------
function renderStats() {
  $$('[data-range]').forEach(b => b.setAttribute('aria-selected', b.dataset.range === S.range));
  const body = $('#statsBody');
  const spans = allSpans(true);
  if (!spans.length) { body.innerHTML = `<p class="empty">Stats show up after your first session.</p>`; return; }
  const now = Date.now(), today0 = startOfDay(now);
  const earliest = Math.min(...spans.map(s => s.start));
  const nDays = S.range === 'all' ? Math.max(1, Math.round((today0 - startOfDay(earliest)) / DAY) + 1) : +S.range;
  const from = today0 - (nDays - 1) * DAY;
  // aggregate
  const byDay = new Map(), byDayTag = new Map(), byTag = new Map(), byHour = new Array(24).fill(0);
  for (const sp of spans) splitSpan(sp.start, sp.end, (t, ms) => {
    const k = dayKey(t); byDay.set(k, (byDay.get(k) || 0) + ms);
    if (t >= from) {
      const dk = k + '|' + sp.tag; byDayTag.set(dk, (byDayTag.get(dk) || 0) + ms);
      byTag.set(sp.tag, (byTag.get(sp.tag) || 0) + ms);
      byHour[new Date(t).getHours()] += ms;
    }
  });
  const rangeTotal = [...byTag.values()].reduce((a, b) => a + b, 0);
  const days = []; for (let i = 0; i < nDays; i++) { const t = from + i * DAY; days.push({ t, k: dayKey(t) }); }
  const studied = days.filter(d => (byDay.get(d.k) || 0) > 0).length;
  // streaks over all history
  let cur = 0; { let t = today0; if (!(byDay.get(dayKey(t)) > 0)) t -= DAY; while (byDay.get(dayKey(t)) > 0) { cur++; t -= DAY; } }
  let best = 0, run = 0; for (let t = startOfDay(earliest); t <= today0; t += DAY) { if (byDay.get(dayKey(t)) > 0) { run++; best = Math.max(best, run); } else run = 0; }
  const sessInRange = S.sessions.filter(s => s.start >= from);
  const longest = Math.max(0, ...S.sessions.map(sessMs));
  const avgSess = sessInRange.length ? sessInRange.reduce((a, s) => a + sessMs(s), 0) / sessInRange.length : 0;
  const tMs = byDay.get(dayKey(now)) || 0, goal = S.settings.goalH * HOUR, gf = Math.min(1, tMs / goal);
  const weekStart = today0 - ((new Date(now).getDay() + 6) % 7) * DAY;
  let weekMs = 0; for (let t = weekStart; t <= today0; t += DAY) weekMs += byDay.get(dayKey(t)) || 0;
  const peakHour = byHour.indexOf(Math.max(...byHour));
  const tagsUsed = [...byTag.keys()].sort((a, b) => byTag.get(b) - byTag.get(a));

  const R = 34, C = 2 * Math.PI * R;
  body.innerHTML = `
    <div class="card hero">
      <svg viewBox="0 0 84 84" role="img" aria-label="${Math.round(gf * 100)}% of today's goal"><circle cx="42" cy="42" r="${R}" fill="none" stroke="var(--soft)" stroke-width="6"/><circle cx="42" cy="42" r="${R}" fill="none" stroke="var(--steel)" stroke-width="6" stroke-linecap="round" stroke-dasharray="${(C * gf).toFixed(1)} ${C.toFixed(1)}" ${gf > 0.01 ? '' : 'stroke-opacity="0"'} transform="rotate(-90 42 42)"/></svg>
      <div><p class="big">${dur(tMs)} of ${S.settings.goalH}h</p><p class="sub" style="margin:2px 0 0">${gf >= 1 ? 'Goal reached today.' : `${dur(goal - tMs)} to go today.`}</p></div>
    </div>
    <div class="kpis">
      <div class="kpi"><b>${hrs(rangeTotal)}</b><span>${S.range === 'all' ? 'All time' : `Last ${nDays} days`}</span></div>
      <div class="kpi"><b>${hrs(weekMs)}</b><span>This week</span></div>
      <div class="kpi"><b>${cur}d</b><span>Streak (best ${best}d)</span></div>
      <div class="kpi"><b>${studied ? dur(rangeTotal / studied) : '0m'}</b><span>Per study day</span></div>
    </div>
    <div class="card chart"><h2>Hours per day</h2>${barsSVG(days, byDayTag, tagsUsed, goal)}
      <div class="legend">${tagsUsed.map(t => `<span><i style="background:${tagById(t).color}"></i>${esc(tagById(t).name)}</span>`).join('')}</div></div>
    <div class="card"><h2>Where the time went</h2><div class="tagrows">${tagsUsed.map(t => { const v = byTag.get(t), p = rangeTotal ? v / rangeTotal : 0; return `<div class="tagrow"><span class="name">${esc(tagById(t).name)}</span><span class="val">${dur(v)} · ${Math.round(p * 100)}%</span><div class="track"><span style="width:${(p * 100).toFixed(1)}%;background:${tagById(t).color}"></span></div></div>`; }).join('')}</div></div>
    <div class="card chart"><h2>Last 26 weeks</h2>${heatSVG(byDay, today0)}</div>
    <div class="card chart"><h2>Time of day</h2>${hoursSVG(byHour)}<p class="sub">You study most around ${fmtHour(peakHour)}.</p></div>
    <div class="card"><h2>Sessions</h2><div class="facts">
      <span>Sessions in range</span><span>${sessInRange.length}</span>
      <span>Average session</span><span>${dur(avgSess)}</span>
      <span>Longest session ever</span><span>${dur(longest)}</span>
      <span>Days studied in range</span><span>${studied} of ${nDays}</span>
      <span>All-time total</span><span>${hrs([...byDay.values()].reduce((a, b) => a + b, 0))}</span>
    </div></div>`;
}
const fmtHour = h => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
function barsSVG(days, byDayTag, tags, goal) {
  const W = 360, H = 190, L = 28, B = 20, T = 8, pw = W - L - 6, ph = H - B - T;
  const totals = days.map(d => tags.reduce((a, t) => a + (byDayTag.get(d.k + '|' + t) || 0), 0));
  const maxH = Math.max(1, Math.ceil(Math.max(goal, ...totals) / HOUR));
  const step = maxH > 8 ? 2 : 1, y = ms => T + ph - ms / (maxH * HOUR) * ph;
  const bw = pw / days.length, gap = Math.min(6, bw * 0.25);
  let g = '';
  for (let hh = 0; hh <= maxH; hh += step) g += `<line x1="${L}" x2="${W - 6}" y1="${y(hh * HOUR)}" y2="${y(hh * HOUR)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 6}" y="${y(hh * HOUR) + 4}" text-anchor="end">${hh}h</text>`;
  g += `<line x1="${L}" x2="${W - 6}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--steel)" stroke-width="1.5" stroke-dasharray="4 4"/>`;
  const every = Math.ceil(days.length / 7);
  days.forEach((d, i) => {
    let acc = 0; const x = L + i * bw + gap / 2, w = Math.max(1, bw - gap);
    for (const t of tags) { const v = byDayTag.get(d.k + '|' + t) || 0; if (!v) continue; const y1 = y(acc + v), y0 = y(acc); g += `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${w.toFixed(1)}" height="${(y0 - y1).toFixed(1)}" fill="${tagById(t).color}"><title>${esc(tagById(t).name)} ${dur(v)}</title></rect>`; acc += v; }
    if (i % every === 0 || i === days.length - 1) { const dd = new Date(d.t); const lab = days.length <= 7 ? dd.toLocaleDateString([], { weekday: 'short' }) : `${dd.getMonth() + 1}/${dd.getDate()}`; const last = i === days.length - 1, first = i === 0 && days.length > 7; g += `<text x="${(last ? x + w : first ? x : x + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="${last ? 'end' : first ? 'start' : 'middle'}">${lab}</text>`; }
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Stacked bar chart of hours per day by tag">${g}</svg>`;
}
function heatSVG(byDay, today0) {
  const weeks = 26, cell = 11, gap = 3, L = 18, T = 16;
  const end = today0, endDow = (new Date(end).getDay() + 6) % 7; // Monday = 0
  const start = end - (weeks * 7 - 1 - (6 - endDow)) * DAY;
  const max = Math.max(HOUR, ...byDay.values());
  let g = '';
  ['M', '', 'W', '', 'F', '', ''].forEach((l, i) => { if (l) g += `<text x="0" y="${T + i * (cell + gap) + 10}">${l}</text>`; });
  let lastMonth = -1;
  for (let t = start, i = 0; t <= end; t += DAY, i++) {
    const col = Math.floor(i / 7), row = i % 7, v = byDay.get(dayKey(t)) || 0, d = new Date(t);
    if (row === 0 && d.getMonth() !== lastMonth) { const first = lastMonth === -1; lastMonth = d.getMonth(); if (!(first && d.getDate() > 14)) g += `<text x="${L + col * (cell + gap)}" y="11">${d.toLocaleDateString([], { month: 'short' })}</text>`; }
    const op = v ? 0.25 + 0.75 * Math.min(1, v / max) : 0;
    g += `<rect x="${L + col * (cell + gap)}" y="${T + row * (cell + gap)}" width="${cell}" height="${cell}" rx="3" fill="${v ? 'var(--steel)' : 'var(--soft)'}" fill-opacity="${v ? op.toFixed(2) : 1}"><title>${d.toLocaleDateString()} ${dur(v)}</title></rect>`;
  }
  const W = L + weeks * (cell + gap), H = T + 7 * (cell + gap);
  return `<svg class="heat" viewBox="0 0 ${W} ${H}" role="img" aria-label="Calendar heatmap of daily study time">${g}</svg>`;
}
function hoursSVG(byHour) {
  const W = 360, H = 130, B = 20, T = 6, bw = W / 24, max = Math.max(1, ...byHour);
  let g = '';
  byHour.forEach((v, h) => { const bh = v / max * (H - B - T); g += `<rect x="${(h * bw + 2).toFixed(1)}" y="${(H - B - bh).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${Math.max(v ? 2 : 0, bh).toFixed(1)}" rx="3" fill="var(--steel)"><title>${fmtHour(h)} ${dur(v)}</title></rect>`; if (h % 6 === 3) g += `<text x="${(h * bw + bw / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle">${fmtHour(h).replace(/\s/g, '').toLowerCase()}</text>`; });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Study time by hour of day">${g}</svg>`;
}


// ---------- week: goals, tasks, dates ----------
const MON = t => { const d = startOfDay(t); return d - ((new Date(d).getDay() + 6) % 7) * DAY; };
const parseDay = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
function weekRange() { const a = MON(Date.now()) + S.wk * 7 * DAY; return [a, a + 7 * DAY]; }
function msByTagIn(a, b) {
  const m = new Map();
  for (const sp of allSpans(true)) { const s0 = Math.max(a, sp.start), s1 = Math.min(b, sp.end); if (s1 > s0) m.set(sp.tag, (m.get(sp.tag) || 0) + s1 - s0); }
  return m;
}
function taskMs() {
  const m = new Map();
  for (const s of S.sessions) for (const g of s.segments) if (g.task) m.set(g.task, (m.get(g.task) || 0) + g.end - g.start);
  return m;
}
const fmtRange = (a, b) => { const A = new Date(a), B = new Date(b - DAY), sameM = A.getMonth() === B.getMonth(); return `${A.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${sameM ? B.getDate() : B.toLocaleDateString([], { month: 'short', day: 'numeric' })}`; };
function daysUntil(k) { return Math.round((parseDay(k) - startOfDay(Date.now())) / DAY); }
function whenLabel(k) { const n = daysUntil(k); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 0 ? `${-n}d ago` : n < 14 ? `in ${n} days` : `in ${Math.round(n / 7)} wks`; }
function evRow(e) {
  const d = new Date(parseDay(e.date)), c = e.tag ? tagById(e.tag).color : 'var(--mut)';
  const inner = `<span class="datechip" style="--c:${c}"><b>${d.getDate()}</b><span>${d.toLocaleDateString([], { month: 'short' })}</span></span><span class="t">${esc(e.title)}${e.approx ? ' <span class="small-muted">(approx)</span>' : ''}</span><span class="when ${daysUntil(e.date) <= 7 && daysUntil(e.date) >= 0 ? 'soon' : ''}">${whenLabel(e.date)}</span>`;
  return `<div class="ev" data-ev="${e.id}" role="button" tabindex="0">${inner}</div>`;
}
function renderWeek() {
  $$('[data-wmode]').forEach(b => b.setAttribute('aria-selected', b.dataset.wmode === S.wmode));
  if (S.wmode === 'cal') return renderCal();
  const [a, b] = weekRange(), wk = dayKey(a), cur = S.wk === 0;
  const byTag = msByTagIn(a, b), tms = taskMs();
  const goalTags = S.tags.filter(t => S.goals[t.id] > 0);
  // tasks this week + unfinished from earlier weeks (only shown on the current week)
  const tasks = S.tasks.filter(t => t.week === wk || (cur && !t.done && t.week < wk));
  const fromDay = cur ? dayKey(Date.now()) : wk, toDay = dayKey(cur ? Date.now() + 21 * DAY : b - DAY);
  const upcoming = S.events.filter(e => e.date >= fromDay && e.date <= toDay).sort((x, y) => x.date.localeCompare(y.date));
  // dates that fall in this week show up as checkable items in their tag's list (unless a task already covers them)
  const wkEnd = dayKey(b);
  const datesIn = S.events.filter(e => e.date >= wk && e.date < wkEnd && !S.tasks.some(t => t.id === 'sub-' + e.id || (t.tag === e.tag && t.title.includes(e.title)))).sort((x, y) => x.date.localeCompare(y.date));
  const OTHER = { id: '', name: 'Other', color: 'var(--mut)' };
  const tagOrder = [...S.tags.filter(t => S.goals[t.id] > 0), ...S.tags.filter(t => !(S.goals[t.id] > 0)), OTHER];
  const courses = tagOrder.filter(t => tasks.some(k => k.tag === t.id) || datesIn.some(e => (S.tags.some(x => x.id === e.tag) ? e.tag : '') === t.id) || (t.id && S.goals[t.id] > 0));
  const evTag = e => S.tags.some(x => x.id === e.tag) ? e.tag : '';
  let totalGoal = 0, totalDone = 0;
  goalTags.forEach(t => { totalGoal += S.goals[t.id] * HOUR; totalDone += Math.min(byTag.get(t.id) || 0, S.goals[t.id] * HOUR); });
  $('#weekBody').innerHTML = `
    <div class="weeknav"><button class="navbtn" data-wk="-1" aria-label="Previous week">‹</button>
      <div class="mid"><b>${fmtRange(a, b)}</b><span>${cur ? 'This week' : S.wk === 1 ? 'Next week' : S.wk === -1 ? 'Last week' : S.wk > 0 ? `In ${S.wk} weeks` : `${-S.wk} weeks ago`}</span></div>
      <button class="navbtn" data-wk="1" aria-label="Next week">›</button></div>
    <div class="card">
      <h2>Goals</h2>
      ${goalTags.length ? goalTags.map(t => { const got = byTag.get(t.id) || 0, g = S.goals[t.id] * HOUR, f = Math.min(1, got / g); return `
        <button class="goalrow ${f >= 1 ? 'met' : ''}" data-goal="${t.id}"><span>${esc(t.name)}</span><span class="val"><b>${dur(got)}</b> of ${S.goals[t.id]}h</span>
          <span class="track"><span style="width:${(f * 100).toFixed(1)}%;background:${t.color}"></span></span></button>`; }).join('')
        + `<p class="sub">${Math.round(totalGoal ? totalDone / totalGoal * 100 : 0)}% of this week's goal hours done.</p>`
      : '<p class="sub" style="margin-top:0">No weekly goals yet.</p>'}
      <div class="row" style="margin-top:10px"><button class="btn primary sm" data-act="addgoal">Add goal</button>${goalTags.length ? '<button class="btn ghost sm" data-act="goals">Edit goals</button>' : ''}</div>
    </div>
    ${upcoming.length ? `<div class="card"><h2>${cur ? 'Coming up' : 'Dates this week'}</h2><div class="upc">${upcoming.slice(0, 8).map(evRow).join('')}</div>
      ${upcoming.length > 8 ? `<button class="link" data-wmode-go="cal">${upcoming.length - 8} more in the calendar</button>` : ''}</div>` : ''}
    ${courses.map(t => { const list = tasks.filter(k => k.tag === t.id).sort((x, y) => (x.done - y.done) || x.week.localeCompare(y.week)); const got = byTag.get(t.id) || 0; return `
      <div class="card course" style="--c:${t.color}">
        <div class="course-head"><i></i><h2>${esc(t.name)}</h2><span>${dur(got)}${S.goals[t.id] ? ` / ${S.goals[t.id]}h` : ''}</span></div>
        ${list.map(k => { const lm = (tms.get(k.id) || 0) >= 30000 ? tms.get(k.id) : 0; return `
          <div class="task ${k.done ? 'done' : ''}" data-task="${k.id}">
            <input type="checkbox" class="check" ${k.done ? 'checked' : ''} aria-label="Done: ${esc(k.title)}">
            <button class="tt" data-edit-task>${esc(k.title)}</button>
            <button class="xdel" data-del-task aria-label="Delete ${esc(k.title)}"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
            ${lm || k.week < wk || k.links?.length ? `<div class="meta">${k.week < wk ? `<span class="carried">from ${new Date(parseDay(k.week)).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>` : ''}${lm ? `<span class="logged">${dur(lm)} logged</span>` : ''}${(k.links || []).map(l => `<a class="lnk" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}</div>` : ''}
          </div>`; }).join('')}
        ${datesIn.filter(e => evTag(e) === t.id).map(e => { const d = new Date(parseDay(e.date)); return `
          <div class="task ${e.done ? 'done' : ''}" data-evtask="${e.id}">
            <input type="checkbox" class="check" ${e.done ? 'checked' : ''} aria-label="Done: ${esc(e.title)}">
            <button class="tt" data-ev="${e.id}">${esc(e.title)}</button>
            <button class="xdel" data-del-ev aria-label="Delete ${esc(e.title)}"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
            <div class="meta"><span class="${daysUntil(e.date) >= 0 && daysUntil(e.date) <= 3 && !e.done ? 'carried' : ''}">${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}${e.approx ? ' (approx)' : ''}</span></div>
          </div>`; }).join('')}
        ${t.id ? `<form class="addtask" data-addtask="${t.id}"><input type="text" placeholder="Add a task" aria-label="Add a task to ${esc(t.name)}"><button class="btn ghost sm">Add</button></form>` : ''}
      </div>`; }).join('')}
    ${!courses.length ? '<p class="empty">No tasks this week. Import a plan in Settings, or add one below.</p>' : ''}
    <button class="btn ghost wide" data-act="newcourse">${courses.length ? 'Add a task for another tag' : 'Add a task'}</button>`;
}
function renderCal() {
  const now = new Date(); if (!S.calMonth) S.calMonth = dayKey(new Date(now.getFullYear(), now.getMonth(), 1).getTime());
  const m0 = parseDay(S.calMonth), M = new Date(m0), y = M.getFullYear(), mo = M.getMonth();
  const first = MON(m0), last = new Date(y, mo + 1, 0).getTime();
  const byDay = new Map(); for (const e of S.events) { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); }
  let cells = ''; const today = dayKey(Date.now());
  for (let t = first; t <= last || new Date(t).getDay() !== 1; t += DAY) {
    const k = dayKey(t), d = new Date(t), evs = byDay.get(k) || [];
    cells += `<button class="${d.getMonth() !== mo ? 'out' : ''} ${k === today ? 'today' : ''}" data-day="${k}" aria-pressed="${S.calDay === k}" aria-label="${d.toDateString()}, ${evs.length} dates">${d.getDate()}<span class="dots">${evs.slice(0, 6).map(e => `<i style="--c:${e.tag ? tagById(e.tag).color : 'var(--mut)'}"></i>`).join('')}</span></button>`;
    if (t > last + 7 * DAY) break;
  }
  const list = S.calDay ? (byDay.get(S.calDay) || []) : S.events.filter(e => { const d = new Date(parseDay(e.date)); return d.getMonth() === mo && d.getFullYear() === y; }).sort((a, b) => a.date.localeCompare(b.date));
  $('#weekBody').innerHTML = `
    <div class="weeknav"><button class="navbtn" data-mo="-1" aria-label="Previous month">‹</button>
      <div class="mid"><b>${M.toLocaleDateString([], { month: 'long', year: 'numeric' })}</b><span>${S.events.filter(e => e.date >= today).length} upcoming dates</span></div>
      <button class="navbtn" data-mo="1" aria-label="Next month">›</button></div>
    <div class="card"><div class="cal">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<span class="dow">${d}</span>`).join('')}${cells}</div></div>
    <div class="card"><h2>${S.calDay ? new Date(parseDay(S.calDay)).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }) : 'This month'}</h2>
      ${list.length ? `<div class="upc">${list.map(evRow).join('')}</div>` : '<p class="sub" style="margin-top:0">Nothing on this day.</p>'}
      <button class="btn ghost sm" data-act="newevent" style="margin-top:12px">Add a date</button></div>`;
}
function openGoals() {
  const sheet = openSheet(`<div class="sheet-head"><h2 id="sheetTitle">Weekly goals</h2><button class="link" data-close>Done</button></div>
    <p class="sub" style="margin-top:0">Hours per week for each tag. Clear a number to remove that goal. Its tasks stay.</p>
    ${S.tags.map(t => `<div class="set"><label for="g_${t.id}"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${t.color};margin-right:8px"></span>${esc(t.name)}</label><input id="g_${t.id}" data-g="${t.id}" type="number" min="0" max="60" step="0.5" value="${S.goals[t.id] || ''}" style="width:90px" inputmode="decimal"></div>`).join('')}`);
  sheet.oninput = e => { const id = e.target.dataset.g; if (!id) return; const v = parseFloat(e.target.value); if (v > 0) S.goals[id] = v; else delete S.goals[id]; saveGoals(); };
  sheet.onclick = e => { if (e.target.closest('[data-close]')) { sheet.oninput = sheet.onclick = null; closeSheet(); renderWeek(); } };
}
function openAddGoal() {
  const used = new Set(S.tags.map(t => t.color));
  let color = PALETTE.find(c => !used.has(c)) || PALETTE[S.tags.length % PALETTE.length];
  const sheet = openSheet(`<div class="sheet-head"><h2 id="sheetTitle">New goal</h2><button class="link" data-close>Cancel</button></div>
    <label class="field"><span>What is it for?</span><input type="text" id="agName" list="agTags" placeholder="e.g. Calc 3, SAT, Piano" autocomplete="off"></label>
    <datalist id="agTags">${S.tags.map(t => `<option value="${esc(t.name)}">`).join('')}</datalist>
    <label class="field"><span>Hours per week</span><input type="number" id="agHours" min="0.5" max="60" step="0.5" value="3" inputmode="decimal"></label>
    <div class="field"><span>Color</span><div class="swatches">${PALETTE.map(c => `<button class="swatch" data-c="${c}" style="--c:${c}" aria-label="Color ${c}" aria-pressed="${c === color}"></button>`).join('')}</div></div>
    <p class="sub">If the name matches a tag you already have, the goal goes on that tag. Otherwise a new tag is made, with its own task list in the Week tab.</p>
    <div class="sheet-foot"><span></span><button class="btn primary" data-act="save">Add goal</button></div>`);
  setTimeout(() => $('#agName')?.focus(), 50);
  sheet.onclick = async e => {
    if (e.target.closest('[data-close]')) { sheet.onclick = null; closeSheet(); return; }
    const sw = e.target.closest('[data-c]'); if (sw) { color = sw.dataset.c; $$('.swatch', sheet).forEach(b => b.setAttribute('aria-pressed', b.dataset.c === color)); return; }
    if (e.target.closest('[data-act=save]')) {
      const name = $('#agName').value.trim(), hrs = parseFloat($('#agHours').value);
      if (!name) { toast('Give the goal a name'); return; }
      if (!(hrs > 0)) { toast('Set the hours per week'); return; }
      let t = S.tags.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (!t) { t = { id: uid(), name, color }; S.tags.push(t); await saveTags(); }
      S.goals[t.id] = hrs; await saveGoals();
      sheet.onclick = null; closeSheet(); renderWeek();
      setTimeout(() => { const f = $(`[data-addtask="${t.id}"]`); f?.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('input', f)?.focus({ preventScroll: true }); }, 80);
      toast(`Goal added: ${hrs}h a week of ${t.name}`);
    }
  };
}
function openTask(id, newTag) {
  const t = id ? taskById(id) : { id: uid(), tag: newTag || S.tags[0]?.id, week: dayKey(weekRange()[0]), title: '', links: [], done: false };
  const lm = taskMs().get(t.id) || 0;
  const sheet = openSheet(`<div class="sheet-head"><h2 id="sheetTitle">${id ? 'Task' : 'New task'}</h2><button class="link" data-close>Close</button></div>
    <label class="field"><span>Task</span><input type="text" id="tkTitle" value="${esc(t.title)}"></label>
    <label class="field"><span>Tag</span><select id="tkTag">${tagOptions(t.tag)}</select></label>
    <label class="field"><span>Week of</span><input type="date" id="tkWeek" value="${t.week}"></label>
    <label class="field"><span>Link (optional)</span><input type="text" id="tkLink" placeholder="https://" value="${esc(t.links?.[0]?.url || '')}"></label>
    ${lm ? `<p class="sub">${dur(lm)} logged on this task.</p>` : ''}
    <div class="sheet-foot">${id ? '<button class="btn danger" data-act="del">Delete</button>' : '<span></span>'}<button class="btn primary" data-act="save">Save</button></div>`);
  sheet.onclick = async e => {
    if (e.target.closest('[data-close]')) { sheet.onclick = null; closeSheet(); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'save') {
      t.title = $('#tkTitle').value.trim(); if (!t.title) { toast('Give the task a name'); return; }
      t.tag = $('#tkTag').value; t.week = dayKey(MON(parseDay($('#tkWeek').value || t.week)));
      const url = $('#tkLink').value.trim();
      if (url && /^https?:\/\//.test(url)) { if (t.links?.[0]) t.links[0].url = url; else t.links = [{ label: 'Link', url }]; } else if (!url && t.links?.length && t.links[0].label === 'Link') t.links = t.links.slice(1);
      if (!id) S.tasks.push(t);
      await saveTasks(); sheet.onclick = null; closeSheet(); renderWeek();
    }
    if (act === 'del' && await ask(`Delete "${t.title}"? Time already logged stays logged.`, 'Delete', true)) { S.tasks = S.tasks.filter(x => x.id !== t.id); await saveTasks(); sheet.onclick = null; closeSheet(); renderWeek(); }
  };
}
function openEvent(id) {
  const e = id ? S.events.find(x => x.id === id) : { id: uid(), date: S.calDay || dayKey(Date.now()), title: '', tag: 'summer', approx: false };
  const sheet = openSheet(`<div class="sheet-head"><h2 id="sheetTitle">${id ? 'Date' : 'New date'}</h2><button class="link" data-close>Close</button></div>
    <label class="field"><span>What</span><input type="text" id="evTitle" value="${esc(e.title)}"></label>
    <label class="field"><span>Date</span><input type="date" id="evDate" value="${e.date}"></label>
    <label class="field"><span>Tag</span><select id="evTag"><option value="">None</option>${S.tags.map(t => `<option value="${t.id}" ${t.id === e.tag ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
    <div class="set"><label for="evApprox">Date is approximate</label><input id="evApprox" class="toggle" type="checkbox" ${e.approx ? 'checked' : ''}></div>
    <div class="sheet-foot">${id ? '<button class="btn danger" data-act="del">Delete</button>' : '<span></span>'}<button class="btn primary" data-act="save">Save</button></div>`);
  sheet.onclick = async ev => {
    if (ev.target.closest('[data-close]')) { sheet.onclick = null; closeSheet(); return; }
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (act === 'save') {
      e.title = $('#evTitle').value.trim(); e.date = $('#evDate').value; e.tag = $('#evTag').value; e.approx = $('#evApprox').checked;
      if (!e.title || !e.date) { toast('Add a name and a date'); return; }
      if (!id) S.events.push(e); await saveEvents(); sheet.onclick = null; closeSheet(); renderWeek();
    }
    if (act === 'del' && await ask(`Delete "${e.title}"?`, 'Delete', true)) { S.events = S.events.filter(x => x.id !== e.id); await saveEvents(); sheet.onclick = null; closeSheet(); renderWeek(); }
  };
}
function bindWeek() {
  $$('[data-wmode]').forEach(b => b.onclick = () => { S.wmode = b.dataset.wmode; renderWeek(); });
  const box = $('#weekBody');
  box.addEventListener('click', e => {
    const w = e.target.closest('[data-wk]'); if (w) { S.wk += +w.dataset.wk; renderWeek(); return; }
    const mo = e.target.closest('[data-mo]'); if (mo) { const d = new Date(parseDay(S.calMonth)); d.setMonth(d.getMonth() + +mo.dataset.mo); S.calMonth = dayKey(d.getTime()); S.calDay = null; renderCal(); return; }
    const day = e.target.closest('[data-day]'); if (day) { S.calDay = S.calDay === day.dataset.day ? null : day.dataset.day; renderCal(); return; }
    const go = e.target.closest('[data-wmode-go]'); if (go) { S.wmode = 'cal'; renderWeek(); return; }
    if (e.target.closest('[data-act=addgoal]')) { openAddGoal(); return; }
    if (e.target.closest('[data-goal]') || e.target.closest('[data-act=goals]')) { openGoals(); return; }
    const dt = e.target.closest('[data-del-task]');
    if (dt) {
      const id = dt.closest('[data-task]').dataset.task, i = S.tasks.findIndex(t => t.id === id); if (i < 0) return;
      const [gone] = S.tasks.splice(i, 1); saveTasks(); renderWeek();
      toast('Task deleted', 5000, { label: 'Undo', fn: () => { S.tasks.splice(i, 0, gone); saveTasks(); renderWeek(); } });
      return;
    }
    const de = e.target.closest('[data-del-ev]');
    if (de) {
      const id = de.closest('[data-evtask]').dataset.evtask, i = S.events.findIndex(x => x.id === id); if (i < 0) return;
      const [gone] = S.events.splice(i, 1); saveEvents(); renderWeek();
      toast('Date deleted', 5000, { label: 'Undo', fn: () => { S.events.splice(i, 0, gone); saveEvents(); renderWeek(); } });
      return;
    }
    if (e.target.closest('[data-act=newcourse]')) { openTask(null); return; }
    if (e.target.closest('[data-act=newevent]')) { openEvent(null); return; }
    const ev = e.target.closest('[data-ev]'); if (ev) { openEvent(ev.dataset.ev); return; }
    if (e.target.closest('[data-edit-task]')) { openTask(e.target.closest('[data-task]').dataset.task); return; }
  });
  box.addEventListener('change', async e => {
    if (!e.target.matches('.check')) return;
    const evRow = e.target.closest('[data-evtask]');
    if (evRow) { const ev = S.events.find(x => x.id === evRow.dataset.evtask); if (ev) { ev.done = e.target.checked; await saveEvents(); evRow.classList.toggle('done', ev.done); } return; }
    const t = taskById(e.target.closest('[data-task]').dataset.task); if (!t) return;
    t.done = e.target.checked; t.doneAt = t.done ? Date.now() : null; await saveTasks();
    e.target.closest('.task').classList.toggle('done', t.done);
  });
  box.addEventListener('submit', async e => {
    const f = e.target.closest('[data-addtask]'); if (!f) return; e.preventDefault();
    const inp = $('input', f), title = inp.value.trim(); if (!title) return;
    S.tasks.push({ id: uid(), tag: f.dataset.addtask, week: dayKey(weekRange()[0]), title, links: [], done: false });
    await saveTasks(); renderWeek();
    setTimeout(() => $(`[data-addtask="${f.dataset.addtask}"] input`)?.focus(), 0);
  });
}
// merge a plan file (imported in Settings): new tags, goals, tasks and dates; never overwrites edits.
// Plans stay on this device; they are not part of the public site.
async function mergePlan(plan) {
  try {
    for (const t of plan.tags) if (!S.tags.some(x => x.id === t.id)) S.tags.push(t);
    if (plan.removeTagIfUnused && !S.sessions.some(s => s.segments.some(g => g.tag === plan.removeTagIfUnused))) S.tags = S.tags.filter(t => t.id !== plan.removeTagIfUnused);
    for (const [k, v] of Object.entries(plan.goals)) if (!(k in S.goals) && S.tags.some(t => t.id === k)) S.goals[k] = v;
    if (plan.removeTasks?.length) { // drop outdated plan tasks, but never ones you checked off or logged time on
      const logged = taskMs(), rm = new Set(plan.removeTasks);
      S.tasks = S.tasks.filter(t => !(rm.has(t.id) && !t.done && !logged.get(t.id)));
    }
    for (const t of plan.tasks) if (!S.tasks.some(x => x.id === t.id)) S.tasks.push({ ...t, done: false });
    for (const e of plan.events) if (!S.events.some(x => x.id === e.id)) S.events.push(e);
    await Promise.all([saveTags(), saveTasks(), saveEvents(), saveGoals()]);
    return true;
  } catch (e) { console.warn('plan', e); return false; }
}

// ---------- settings ----------
async function renderYou() {
  const st = S.settings;
  let est = ''; try { const e = await navigator.storage.estimate(); est = `${(e.usage / 1048576).toFixed(1)} MB used on this device`; } catch {}
  $('#youBody').innerHTML = `
    <div class="card">
      <h2>Tags</h2>
      <div id="tagList">${S.tags.map(t => `<div class="tagedit" data-tid="${t.id}"><button class="colorbtn" style="--c:${t.color}" data-act="color" aria-label="Change color for ${esc(t.name)}"></button><input type="text" value="${esc(t.name)}" data-act="rename" aria-label="Tag name"><button class="link" data-act="deltag">Delete</button></div>`).join('')}</div>
      <button class="btn ghost sm" data-act="newtag" style="margin-top:8px">Add tag</button>
    </div>
    <div class="card">
      <h2>Recording</h2>
      <div class="set"><label for="sGoal">Daily goal (hours)</label><input id="sGoal" type="number" min="0.5" max="16" step="0.5" value="${st.goalH}" style="width:90px"></div>
      <div class="set"><label for="sDim">Dim after starting</label><select id="sDim">${[[0, 'Never'], [3, '3 seconds'], [5, '5 seconds'], [10, '10 seconds'], [30, '30 seconds'], [60, '1 minute']].map(([v, l]) => `<option value="${v}" ${v == st.dimAfter ? 'selected' : ''}>${l}</option>`).join('')}</select><small>After you start (or tap the screen), Sponge waits this long, counts down 3, 2, 1, then goes black with a faint clock. Browsers can't change your phone's brightness setting, so pure black is the closest thing: on an OLED iPhone, black pixels are switched off. Keep Sponge open, since locking the phone stops the camera.</small></div>
      <div class="set"><label for="sCap">Longest timelapse</label><select id="sCap">${[30, 60, 90].map(v => `<option value="${v}" ${v == st.capSec ? 'selected' : ''}>${v} seconds</option>`).join('')}</select><small>Long sessions speed up so the video never runs past this.</small></div>
      <div class="set"><label for="sOverlay">Show timer and tag on video</label><input id="sOverlay" class="toggle" type="checkbox" ${st.overlay ? 'checked' : ''}></div>
      <div class="set"><label for="sMirror">Mirror front camera</label><input id="sMirror" class="toggle" type="checkbox" ${st.mirror ? 'checked' : ''}></div>
    </div>
    <div class="card">
      <h2>Your data</h2>
      <p class="privacy">Sponge has no account and no server. Sessions, tags and timelapses are stored only in this browser on this device. Clearing your browser data erases them, so export a backup now and then.</p>
      <div class="row"><button class="btn ghost sm" data-act="export">Export backup</button><label class="btn ghost sm" style="cursor:pointer">Import backup or plan<input type="file" accept=".json,application/json,text/plain,text/json" id="importFile" hidden></label></div>
      <p class="sub">Version 7 (auto-update). ${esc(est)}. Backups include sessions, tags, tasks, goals and dates, not videos.</p>
      <div class="row" style="margin-top:12px"><button class="btn danger sm" data-act="wipe">Erase everything</button></div>
    </div>`;
}
function openColorPicker(tid) {
  const t = S.tags.find(x => x.id === tid);
  const sheet = openSheet(`<div class="sheet-head"><h2 id="sheetTitle">Color for ${esc(t.name)}</h2><button class="link" data-close>Done</button></div>
    <div class="swatches">${PALETTE.map(c => `<button class="swatch" style="--c:${c}" aria-pressed="${c === t.color}" data-c="${c}" aria-label="${c}"></button>`).join('')}</div>`);
  sheet.onclick = e => { const b = e.target.closest('[data-c]'); if (b) { t.color = b.dataset.c; saveTags(); $$('.swatch', sheet).forEach(s => s.setAttribute('aria-pressed', s === b)); renderYou(); } if (e.target.closest('[data-close]')) { sheet.onclick = null; closeSheet(); } };
}
async function exportData() {
  const data = { app: 'sponge', version: 2, exported: new Date().toISOString(), settings: S.settings, tags: S.tags, sessions: S.sessions, tasks: S.tasks, events: S.events, goals: S.goals };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `sponge-backup-${dayKey(Date.now())}.json`; document.body.appendChild(a); a.click(); a.remove();
}
async function importData(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app === 'sponge-plan') { if (await mergePlan(d)) { toast(`Plan added: ${d.tasks.length} tasks, ${d.events.length} dates`, 4000); showTab('week'); } else toast('Could not add that plan', 4000); return; }
    if (d.app !== 'sponge' || !Array.isArray(d.sessions)) throw new Error('bad');
    for (const t of d.tags || []) if (!S.tags.some(x => x.id === t.id)) S.tags.push(t);
    let n = 0;
    for (const s of d.sessions) if (!S.sessions.some(x => x.id === s.id)) { s.video = false; await DB.put('sessions', s); S.sessions.push(s); n++; }
    for (const t of d.tasks || []) if (!S.tasks.some(x => x.id === t.id)) S.tasks.push(t);
    for (const e of d.events || []) if (!S.events.some(x => x.id === e.id)) S.events.push(e);
    for (const [k, v] of Object.entries(d.goals || {})) if (!(k in S.goals)) S.goals[k] = v;
    S.sessions.sort((a, b) => b.start - a.start); S.ver++; await Promise.all([saveTags(), saveTasks(), saveEvents(), saveGoals()]); paintToday(); renderYou();
    toast(`Imported ${n} session${n === 1 ? '' : 's'}`);
  } catch { toast('That file is not a Sponge backup'); }
}

// ---------- events ----------
function bind() {
  $$('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#camOn').onclick = startCamera;
  $('#noCam').onclick = () => { cam.off = true; $('#camOff').hidden = true; toast('Timing only. Tap the camera button to turn video on.'); };
  $('#flip').onclick = () => { if (cam.off || !cam.ready) { startCamera(); return; } S.settings.facing = S.settings.facing === 'user' ? 'environment' : 'user'; saveSettings(); startCamera(); };
  $('#shutter').onclick = async () => {
    const A = S.active;
    if (A) { A._recovered = false; renderRecover(); }
    if (!A) { if (!cam.ready && !cam.off && navigator.mediaDevices?.getUserMedia) await startCamera(); startSession(); }
    else if (A.status === 'rec') pauseSession(); else if (A.status === 'paused') resumeSession(); else openReview(A);
  };
  $('#finish').onclick = finishSession;
  $('#dimBtn').onclick = dim;
  $('#dim').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); undim(); armDim(); if (S.active?.status === 'rec') peek(); });
  $('#countdown').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); cancelCountdown(); armDim(); });
  document.addEventListener('pointerdown', e => { if (S.active?.status === 'rec' && !e.target.closest('#dim,#countdown')) armDim(); }, { passive: true });
  $('#view-record').addEventListener('click', e => { if (S.active?.status === 'rec' && S.tab === 'record' && !e.target.closest('#shutter')) peek(); });
  $('.tabs').addEventListener('pointerdown', () => { if (document.body.classList.contains('peek')) peek(); });
  $('#recMini').onclick = () => showTab('record');
  $('#fxBtn').onclick = toggleFxStrip;
  $('#fxStrip').addEventListener('click', e => {
    const b = e.target.closest('[data-fx]'); if (!b) return;
    S.settings.filter = b.dataset.fx; saveSettings(); renderFxStrip(); applyLiveFilter();
    if (!cam.ready && !cam.off) startCamera();
  });
  bindWeek();
  $('#recover').addEventListener('click', e => { const b = e.target.closest('[data-rec]'); if (b) onRecover(b.dataset.rec); });
  $('#sheetWrap').addEventListener('click', e => { if (e.target.id === 'sheetWrap') { const c = $('[data-act=close],[data-close]', $('#sheet')); c ? c.click() : closeSheet(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheetWrap').hidden && $('#askWrap').hidden) { const c = $('[data-act=close],[data-close]', $('#sheet')); c && c.click(); } });
  // log
  $$('[data-logmode]').forEach(b => b.onclick = () => { S.logMode = b.dataset.logmode; renderLog(); });
  $('#logList').addEventListener('click', e => { const s = e.target.closest('[data-sess]'); if (s) openEdit(s.dataset.sess); const r = e.target.closest('[data-reel]'); if (r) openEdit(r.dataset.reel); });
  $('#addManual').onclick = openManual;
  // stats
  $$('[data-range]').forEach(b => b.onclick = () => { S.range = b.dataset.range; renderStats(); });
  // settings
  const you = $('#youBody');
  you.addEventListener('change', e => {
    const id = e.target.id, st = S.settings;
    if (id === 'sGoal') st.goalH = Math.max(0.5, +e.target.value || 4);
    if (id === 'sDim') { st.dimAfter = +e.target.value; armDim(); }
    if (id === 'sCap') st.capSec = +e.target.value;
    if (id === 'sOverlay') st.overlay = e.target.checked;
    if (id === 'sMirror') { st.mirror = e.target.checked; video.classList.toggle('mirror', st.facing === 'user' && st.mirror); }
    if (id === 'importFile' && e.target.files[0]) importData(e.target.files[0]);
    if (e.target.dataset.act === 'rename') { const t = S.tags.find(x => x.id === e.target.closest('[data-tid]').dataset.tid); t.name = e.target.value.trim() || t.name; saveTags(); syncRecordUI(); }
    saveSettings(); paintToday();
  });
  you.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return; const act = b.dataset.act, tid = b.closest('[data-tid]')?.dataset.tid;
    if (act === 'color') openColorPicker(tid);
    if (act === 'newtag') { const t = { id: uid(), name: 'New tag', color: PALETTE[S.tags.length % PALETTE.length] }; S.tags.push(t); await saveTags(); await renderYou(); const inp = $(`[data-tid="${t.id}"] input`); inp?.focus(); inp?.select(); }
    if (act === 'deltag') { const t = S.tags.find(x => x.id === tid); if (await ask(`Delete the tag "${t.name}"? Past time with it will show as Untagged.`, 'Delete', true)) { S.tags = S.tags.filter(x => x.id !== tid); if (S.curTag === tid) S.curTag = S.tags[0]?.id || ''; await saveTags(); renderYou(); syncRecordUI(); } }
    if (act === 'export') exportData();
    if (act === 'wipe' && await ask('Erase every session, tag and timelapse on this device? This cannot be undone.', 'Erase', true)) {
      for (const st of ['kv', 'sessions', 'frames', 'videos']) await DB.clear(st);
      location.reload();
    }
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') {
      if (S.active && (S.active.status === 'rec' || S.active.status === 'paused')) lockWake();
      if (cam.stream && !cam.stream.getVideoTracks().some(t => t.readyState === 'live')) startCamera();
      fxLoop();
    } else if (S.active) persistActive(true);
  });
  window.addEventListener('pagehide', () => { if (S.active) persistActive(true); });
}

// ---------- boot ----------
async function boot() {
  bind();
  try {
    S.settings = { ...DEFAULT_SETTINGS, ...(await DB.get('kv', 'settings') || {}) };
    S.tags = (await DB.get('kv', 'tags')) || DEFAULT_TAGS.map(t => ({ ...t }));
    let mig = false; for (const t of S.tags) if (OLD_TO_NEW[t.color]) { t.color = OLD_TO_NEW[t.color]; mig = true; }
    if (mig || !(await DB.get('kv', 'tags'))) await saveTags();
    S.sessions = (await DB.all('sessions')).sort((a, b) => b.start - a.start);
    S.curTag = (await DB.get('kv', 'curTag')) || S.tags[0]?.id || '';
    S.tasks = (await DB.get('kv', 'tasks')) || []; S.events = (await DB.get('kv', 'events')) || []; S.goals = (await DB.get('kv', 'goals')) || {};

    const act = await DB.get('kv', 'active');
    if (act) {
      S.active = act; act._recovered = true;
      if (act.status === 'rec') { const g = act.segments.at(-1); if (g.end == null) g.end = Math.max(g.start, act.beat || g.start); act.status = 'paused'; await DB.put('kv', act, 'active'); }
    }
  } catch (e) {
    console.error(e); toast('Storage is unavailable in this browser mode, so nothing will be saved.', 6000);
  }
  syncRecordUI(); renderRecover();
  if (S.active?.status === 'paused') startPreview();
  if (navigator.mediaDevices?.getUserMedia == null) { $('#camOffMsg').textContent = 'This browser cannot open the camera here. Open Sponge over https in Safari or Chrome.'; $('#camOn').hidden = true; }
  else if (navigator.permissions?.query) {
    try { const p = await navigator.permissions.query({ name: 'camera' }); if (p.state === 'granted') startCamera(); } catch {}
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // always look for a new version on open; when one takes over, reload once (unless you're mid-session)
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloaded || S.active) return; reloaded = true; location.reload(); });
  }
  setInterval(() => { if (!S.active) paintToday(); }, 30000);
}
boot();
})();
