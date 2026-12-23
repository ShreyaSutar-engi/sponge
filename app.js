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
const PALETTE = ['#86aee0', '#9cc3b0', '#d4b98c', '#b7a6d9', '#d9a0a8', '#8fc4cf', '#c3d0da', '#7d93ab'];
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
const DEFAULT_SETTINGS = { goalH: 4, dimAfter: 5, capSec: 60, overlay: true, facing: 'user', mirror: true };
const DEFAULT_TAGS = [
  { id: 't1', name: 'Calc', color: PALETTE[0] },
  { id: 't2', name: 'Physics', color: PALETTE[3] },
  { id: 't3', name: 'VIPER', color: PALETTE[2] },
  { id: 't4', name: 'Writing', color: PALETTE[4] },
  { id: 't5', name: 'Reading', color: PALETTE[1] },
];
const S = { ver: 0, settings: { ...DEFAULT_SETTINGS }, tags: [], sessions: [], active: null, curTag: null, tab: 'record', logMode: 'sessions', range: '7' };
const tagById = id => S.tags.find(t => t.id === id) || { id: '', name: 'Untagged', color: '#8a9aa8' };
const saveSettings = () => DB.put('kv', S.settings, 'settings');
const saveTags = () => DB.put('kv', S.tags, 'tags');

// ---------- UI primitives ----------
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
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
  $$('.view').forEach(v => v.hidden = v.dataset.view !== tab);
  document.body.classList.toggle('on-record', tab === 'record');
  if (tab === 'record') armDim(); else { disarmDim(); cancelCountdown(); }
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
    $('#camOff').hidden = true;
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
    x.save();
    if (S.settings.facing === 'user' && S.settings.mirror) { x.translate(w, 0); x.scale(-1, 1); }
    x.drawImage(video, (w - vw * k) / 2, (h - vh * k) / 2, vw * k, vh * k);
    x.restore();
    if (S.settings.overlay) {
      drawOverlay(x, w, h, sessMs(A), tagById(S.curTag));
    }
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
function drawOverlay(x, w, h, ms, tg) {
  const u = Math.min(w, h) / 100, cx = w / 2;
  const g = x.createLinearGradient(0, h * 0.62, 0, h);
  g.addColorStop(0, 'rgba(4,6,8,0)'); g.addColorStop(1, 'rgba(4,6,8,.72)');
  x.fillStyle = g; x.fillRect(0, h * 0.62, w, h * 0.38);
  x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = u * 2;
  const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60;
  const big = hh ? `${hh}h ${pad(mm)}m` : `${mm}m ${pad(s % 60)}s`;
  const yBig = h - u * 22;
  x.fillStyle = 'rgba(227,235,242,.78)';
  x.font = `600 ${u * 3.1}px -apple-system, Helvetica, Arial, sans-serif`;
  if ('letterSpacing' in x) x.letterSpacing = `${u * 0.7}px`;
  x.fillText((tg.name || '').toUpperCase(), cx, yBig - u * 13.5);
  if ('letterSpacing' in x) x.letterSpacing = '0px';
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
  if (!S.curTag) S.curTag = S.tags[0]?.id || '';
  const now = Date.now();
  S.active = { id: uid(), start: now, segments: [{ tag: S.curTag, start: now, end: null }], status: 'rec', kept: [], nextIdx: 0, interval: 1000, size: null, video: !cam.off && cam.ready, beat: now };
  lockWake(); persistActive(true); startTicking(); armDim(); syncRecordUI();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}
function pauseSession() {
  const A = S.active; if (!A || A.status !== 'rec') return;
  const g = A.segments.at(-1); g.end = Date.now(); A.status = 'paused';
  persistActive(true); syncRecordUI(); disarmDim(); cancelCountdown();
}
function resumeSession() {
  const A = S.active; if (!A || A.status !== 'paused') return;
  A.segments.push({ tag: S.curTag, start: Date.now(), end: null }); A.status = 'rec';
  lockWake(); persistActive(true); startTicking(); syncRecordUI(); armDim();
}
function switchTag(id) {
  S.curTag = id; DB.put('kv', id, 'curTag');
  const A = S.active;
  if (A && A.status === 'rec') {
    const g = A.segments.at(-1), now = Date.now();
    if (now - g.start < 20000) g.tag = id; // just started: retag instead of splitting
    else if (g.tag !== id) { g.end = now; A.segments.push({ tag: id, start: now, end: null }); }
    persistActive(true);
  }
  renderTagbar(); syncRecordUI();
}
async function finishSession() {
  const A = S.active; if (!A) return;
  if (A.status === 'rec') A.segments.at(-1).end = Date.now();
  A.status = 'stopped'; A.end = A.segments.at(-1).end;
  A.segments = A.segments.filter(g => g.end - g.start >= 1000);
  await persistActive(true);
  stopTicking(); disarmDim(); cancelCountdown(); undim(); unlockWake(); syncRecordUI();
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
  paintToday();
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
  $('#finish').disabled = !(live || paused);
  $('#dimBtn').hidden = !live;
  $('#recBadge').hidden = !(live || paused);
  $('#recBadge').classList.toggle('paused', paused);
  $('#recBadgeText').textContent = paused ? 'Paused' : (A?.video ? 'Recording timelapse' : 'Timing');
  $('#flip').disabled = !!(live || paused);
  const tg = tagById(S.curTag);
  $('#kicker').textContent = live ? tg.name : paused ? `Paused · ${tg.name}` : st === 'stopped' ? 'Unsaved session' : tg.name;
  $('#dimTag').textContent = tg.name;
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
function undim() { $('#dim').hidden = true; clearInterval(dimMoveT); }
function moveDimClock() {
  const c = $('#dimClock');
  c.style.left = (10 + Math.random() * 55) + 'vw'; c.style.top = (15 + Math.random() * 60) + 'vh';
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
    <div class="total-line"><strong id="edTotal">${dur(sessMs(s))}</strong><span class="sess-time">What was each block for?</span></div>
    <div class="segs" id="segs">${segRows(s.segments)}</div>
    <label class="field"><span>Note</span><textarea id="edNote" placeholder="What did you get done?">${esc(s.note || '')}</textarea></label>
    <div class="sheet-foot">
      ${isNew === 'review' ? '<button class="btn danger" data-act="discard">Discard</button>' : isNew === 'manual' ? '<span></span>' : '<button class="btn danger" data-act="delete">Delete session</button>'}
      <button class="btn primary" data-act="save">Save</button>
    </div>`;
}
function wireEditor(sheet, s, { onSave, onDiscard, onDelete }) {
  const refresh = () => { $('#segs', sheet).innerHTML = segRows(s.segments); $('#edTotal', sheet).textContent = dur(sessMs(s)); };
  sheet.addEventListener('change', e => {
    const row = e.target.closest('.segrow'); if (!row) { if (e.target.id === 'edDate') { const [Y, Mo, D] = e.target.value.split('-').map(Number); const shift = new Date(Y, Mo - 1, D).getTime() - startOfDay(s.segments[0].start); s.segments.forEach(g => { g.start += shift; g.end += shift; }); refresh(); } return; }
    const g = s.segments[+row.dataset.i], f = e.target.dataset.f;
    if (f === 'tag') g.tag = e.target.value;
    if (f === 'start' && e.target.value) { const len = g.end - g.start; g.start = fromTime(g.start, e.target.value); if (g.end <= g.start) g.end = g.start + len; }
    if (f === 'end' && e.target.value) g.end = fromTime(g.start, e.target.value, g.start + 1);
    s.segments.sort((a, b) => a.start - b.start);
    refresh();
  });
  sheet.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act, row = b.closest('.segrow'), i = row ? +row.dataset.i : -1;
    if (act === 'close') { if (onDiscard && !(await ask('Close without saving? This session will be kept so you can save it later.', 'Keep for later'))) return; closeSheet(); return; }
    if (act === 'split') { const g = s.segments[i], mid = Math.round((g.start + g.end) / 2 / MIN) * MIN; s.segments.splice(i + 1, 0, { tag: g.tag, start: mid, end: g.end }); g.end = mid; refresh(); }
    if (act === 'rm') { s.segments.splice(i, 1); refresh(); }
    if (act === 'save') { s.note = $('#edNote', sheet).value.trim(); s.segments = s.segments.filter(g => g.end > g.start); if (!s.segments.length) { toast('Add at least one block of time'); return; } s.start = s.segments[0].start; s.end = s.segments.at(-1).end; await onSave(s); closeSheet(); }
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
  wireEditor(sheet, s, {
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
function videoHTML(blob, id) {
  const url = URL.createObjectURL(blob);
  return `<video src="${url}" controls playsinline loop autoplay muted></video>
    <div class="row" style="margin-top:10px"><button class="btn ghost sm" data-act="download">Download</button>${navigator.canShare ? '<button class="btn ghost sm" data-act="share">Share</button>' : ''}<span class="sess-time">${(blob.size / 1048576).toFixed(1)} MB</span></div>`;
}
async function saveSession(s, A) {
  const rec = { id: s.id, start: s.start, end: s.end, segments: s.segments.map(g => ({ tag: g.tag, start: g.start, end: g.end })), note: s.note || '', video: !!(await DB.get('videos', s.id)), manual: !!s.manual };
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

// ---------- tag bar ----------
function renderTagbar() {
  const bar = $('#tagbar');
  bar.innerHTML = S.tags.map(t => `<button class="chip" role="radio" aria-checked="${t.id === S.curTag}" data-tag="${t.id}" style="--c:${t.color}"><span class="sw"></span>${esc(t.name)}</button>`).join('')
    + `<button class="chip add" data-addtag>+ Tag</button>`;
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
      <div class="row"><button class="btn ghost sm" data-act="export">Export backup</button><label class="btn ghost sm" style="cursor:pointer">Import backup<input type="file" accept="application/json" id="importFile" hidden></label></div>
      <p class="sub">${esc(est)}. Backups include sessions and tags, not videos.</p>
      <div class="row" style="margin-top:12px"><button class="btn danger sm" data-act="wipe">Erase everything</button></div>
    </div>`;
}
function openColorPicker(tid) {
  const t = S.tags.find(x => x.id === tid);
  const sheet = openSheet(`<div class="sheet-head"><h2 id="sheetTitle">Color for ${esc(t.name)}</h2><button class="link" data-close>Done</button></div>
    <div class="swatches">${PALETTE.map(c => `<button class="swatch" style="--c:${c}" aria-pressed="${c === t.color}" data-c="${c}" aria-label="${c}"></button>`).join('')}</div>`);
  sheet.onclick = e => { const b = e.target.closest('[data-c]'); if (b) { t.color = b.dataset.c; saveTags(); $$('.swatch', sheet).forEach(s => s.setAttribute('aria-pressed', s === b)); renderTagbar(); renderYou(); } if (e.target.closest('[data-close]')) { sheet.onclick = null; closeSheet(); } };
}
async function exportData() {
  const data = { app: 'sponge', version: 1, exported: new Date().toISOString(), settings: S.settings, tags: S.tags, sessions: S.sessions };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `sponge-backup-${dayKey(Date.now())}.json`; document.body.appendChild(a); a.click(); a.remove();
}
async function importData(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'sponge' || !Array.isArray(d.sessions)) throw new Error('bad');
    for (const t of d.tags || []) if (!S.tags.some(x => x.id === t.id)) S.tags.push(t);
    let n = 0;
    for (const s of d.sessions) if (!S.sessions.some(x => x.id === s.id)) { s.video = false; await DB.put('sessions', s); S.sessions.push(s); n++; }
    S.sessions.sort((a, b) => b.start - a.start); S.ver++; await saveTags(); renderTagbar(); paintToday(); renderYou();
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
  $('#dim').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); undim(); armDim(); });
  $('#countdown').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); cancelCountdown(); armDim(); });
  document.addEventListener('pointerdown', e => { if (S.active?.status === 'rec' && !e.target.closest('#dim,#countdown')) armDim(); }, { passive: true });
  $('#tagbar').addEventListener('click', async e => {
    const c = e.target.closest('[data-tag]'); if (c) { switchTag(c.dataset.tag); return; }
    if (e.target.closest('[data-addtag]')) { showTab('you'); setTimeout(() => $('[data-act=newtag]')?.click(), 50); }
  });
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
    if (e.target.dataset.act === 'rename') { const t = S.tags.find(x => x.id === e.target.closest('[data-tid]').dataset.tid); t.name = e.target.value.trim() || t.name; saveTags(); renderTagbar(); syncRecordUI(); }
    saveSettings(); paintToday();
  });
  you.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return; const act = b.dataset.act, tid = b.closest('[data-tid]')?.dataset.tid;
    if (act === 'color') openColorPicker(tid);
    if (act === 'newtag') { const t = { id: uid(), name: 'New tag', color: PALETTE[S.tags.length % PALETTE.length] }; S.tags.push(t); await saveTags(); renderTagbar(); await renderYou(); const inp = $(`[data-tid="${t.id}"] input`); inp?.focus(); inp?.select(); }
    if (act === 'deltag') { const t = S.tags.find(x => x.id === tid); if (await ask(`Delete the tag "${t.name}"? Past time with it will show as Untagged.`, 'Delete', true)) { S.tags = S.tags.filter(x => x.id !== tid); if (S.curTag === tid) S.curTag = S.tags[0]?.id || ''; await saveTags(); renderTagbar(); renderYou(); syncRecordUI(); } }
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
    const act = await DB.get('kv', 'active');
    if (act) {
      S.active = act; act._recovered = true;
      if (act.status === 'rec') { const g = act.segments.at(-1); if (g.end == null) g.end = Math.max(g.start, act.beat || g.start); act.status = 'paused'; await DB.put('kv', act, 'active'); }
    }
  } catch (e) {
    console.error(e); toast('Storage is unavailable in this browser mode, so nothing will be saved.', 6000);
  }
  renderTagbar(); syncRecordUI(); renderRecover();
  if (navigator.mediaDevices?.getUserMedia == null) { $('#camOffMsg').textContent = 'This browser cannot open the camera here. Open Sponge over https in Safari or Chrome.'; $('#camOn').hidden = true; }
  else if (navigator.permissions?.query) {
    try { const p = await navigator.permissions.query({ name: 'camera' }); if (p.state === 'granted') startCamera(); } catch {}
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  setInterval(() => { if (!S.active) paintToday(); }, 30000);
}
boot();
})();
