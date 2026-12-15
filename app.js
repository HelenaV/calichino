/* Calichino – offline Spanish trainer. Plain JS, no dependencies. */
(function () {
'use strict';

const APP_VERSION = '1.12.24';
const STORE_KEY = 'calichino.state.v1';
// learning packs (v1.5): what a card IS, independent of the source file it came from.
// Caliche is not a pack, just a flag/icon on the card. Literatur = passive-only reading words.
const DECKS = {
  vokabel:     { label: 'Vokabeln' },
  wendung:     { label: 'Wendungen' },
  konjugation: { label: 'Konjugation' },
  synonym:     { label: 'Synonyme', icon: '≈' },
  literatur:   { label: 'Literatur' }
};
function kindOf(c) {
  if (c.deck === 'literatur') return 'literatur';
  return c.kind || (c.verb ? 'konjugation' : c.type === 'Wendung' ? 'wendung' : 'vokabel');
}
function passiveOnly(c) { return !!(c && (c.passiveOnly || c.deck === 'literatur')); }
// each card has two sides, tracked separately: p = passiv (ES→DE, Verstehen), a = aktiv (DE→ES, Abrufen)
const SIDES = ['p', 'a'];
const SIDE_DIR = { p: 'es_de', a: 'de_es' };
const SIDE_LABEL = { p: 'Verstehen', a: 'Abrufen' };
// v1.6: three visible stages (Neu · Festigen · Sitzt). Internally each stage has steps, so the
// interval still grows inside a stage. Swipe / right / wrong moves a card one STEP up or down.
// step: 1 Neu (1 Tag) · 2 Neu (3 Tage) · 3 Festigen (1 Woche) · 4 Festigen (2 Wochen) · 5 Sitzt (1 Monat) · 6 Sitzt (3 Monate) · 7 Sitzt (6 Monate)
const STEPS = 7;
const INTERVAL = { 1: 1, 2: 3, 3: 7, 4: 14, 5: 30, 6: 90, 7: 180 };   // days until next review when a card ENTERS a step
const STAGE_NAMES = { 1: 'Neu', 2: 'Festigen', 3: 'Sitzt' };
function stageOf(step) { return step <= 2 ? 1 : step <= 4 ? 2 : 3; }
const PULL_AHEAD_DAYS = 3;        // theme reviews pull in Festigen/Sitzt cards of the same theme due within 3 days
const MAX_PULL_AHEAD = 30;
const KONJ_PER_ROUND = 12;        // new verb forms per Konjugation round
// old 6-stage progress (state v2) -> steps. The old intervals were 1/3/7/14/30/90 days, which are exactly
// steps 1–6, so every card keeps its place and its due date. Step 7 (6 months) is new.
const V2_STAGE_TO_STEP = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 };
const DAY_CUTOFF_HOURS = 3;       // a "day" starts at 03:00 local time
const MAX_REPEATS_IN_SESSION = 3;
const TENSE_DE = {};              // tense labels come from data as-is

// ---------- state ----------
let cards = [];          // all cards (flattened from packs)
let byId = {};
let packsInfo = [];
let themes = [];         // [{id, emoji, title, focus, count}] from index.json
let state = loadState();
let session = null;

function defaultState() {
  return {
    v: 3,
    // id -> { p: side, a: side }; side = {s:step 1–7, d:dueDay, r:reps, l:lapses, nm:nearMiss, cl:clueless, x:retired(1), xd, seen:day, q:flagged}
    cards: {},
    // days: {dayNumber: {n: new session done, r: review done}}; streak counts days with n
    meta: { newDay: -1, newCount: 0, knownPacks: [], days: {}, best: 0, themePick: null },
    marks: [],  // "Wendung merken": [{id, es, de, term, t}] – independent of any rating
    settings: { newPerDay: 15, kinds: Object.keys(DECKS), slow: false }
  };
}
// v1 stored one progress object per card. v2 splits it into passive + active.
function migrate(s) {
  if (!s || typeof s !== 'object') return null;
  if (s.v === 1) {
    const cardsV2 = {};
    Object.entries(s.cards || {}).forEach(([id, o]) => {
      if (!o) return;
      const base = {};
      ['s', 'd', 'r', 'l', 'nm', 'cl', 'seen'].forEach(k => { if (o[k] != null) base[k] = o[k]; });
      const e = {};
      if (o.x) {                       // "Kenn ich sowieso" was asked passively -> only passive retired
        e.p = { x: 1, xd: o.xd || 0 };
      } else if (base.s) {             // learned / placed: copy the stage to both sides
        e.p = { ...base }; e.a = { ...base };
      } else if (o.q) {                // flagged "lernen" in placement
        e.p = { q: 1 };
      }
      if (Object.keys(e).length) cardsV2[id] = e;
    });
    s = { ...s, v: 2, cards: cardsV2 };
  }
  // v2 -> v3 (v1.6): stages 1–6 become steps 1–6 of the three visible stages; due dates stay as they are
  if (s.v === 2) {
    const cardsV3 = {};
    Object.entries(s.cards || {}).forEach(([id, e]) => {
      if (!e || typeof e !== 'object') return;
      const ne = {};
      SIDES.forEach(side => {
        const o = e[side];
        if (!o || typeof o !== 'object') return;
        const n = { ...o };
        if (n.s) n.s = V2_STAGE_TO_STEP[Math.max(1, Math.min(6, Math.round(n.s)))];
        ne[side] = n;
      });
      if (Object.keys(ne).length) cardsV3[id] = ne;
    });
    s = { ...s, v: 3, cards: cardsV3, meta: { ...(s.meta || {}), migratedFrom: 2 } };
  }
  return s.v === 3 ? s : null;
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const old = JSON.parse(raw);
    const s = migrate(old);
    if (s) {
      // keep an untouched copy of the old-format progress, just in case
      if (old && old.v < 3 && !localStorage.getItem(STORE_KEY + '.backup-v' + old.v)) {
        try { localStorage.setItem(STORE_KEY + '.backup-v' + old.v, raw); } catch (e) {}
      }
      return normalizeState(s);
    }
  } catch (e) {}
  return defaultState();
}
function normalizeState(s) {
  const d = defaultState();
  const st = { ...d, ...s, meta: { ...d.meta, ...s.meta }, settings: { ...d.settings, ...s.settings } };
  // packs (kinds) added in a later release are switched on automatically
  if (!Array.isArray(st.settings.kinds)) st.settings.kinds = Object.keys(DECKS);
  const seen = st.meta.knownKinds || [];
  Object.keys(DECKS).forEach(k => { if (!seen.includes(k) && !st.settings.kinds.includes(k)) st.settings.kinds.push(k); });
  st.meta.knownKinds = Object.keys(DECKS);
  if (!Array.isArray(st.marks)) st.marks = [];
  if (!st.meta.days || typeof st.meta.days !== 'object') st.meta.days = {};
  return st;
}
function saveState() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('Speichern fehlgeschlagen – bitte Sicherung exportieren'); }
}

function today() {
  const d = new Date(Date.now() - DAY_CUTOFF_HOURS * 3600e3);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400e3);
}
function newCountToday() {
  if (state.meta.newDay !== today()) { state.meta.newDay = today(); state.meta.newCount = 0; }
  return state.meta.newCount;
}

// ---------- data loading (pack index) ----------
async function loadData() {
  const idx = await fetch('data/index.json', { cache: 'no-cache' }).then(r => r.json());
  packsInfo = idx.packs || [];
  themes = idx.themes || [];
  const packs = await Promise.all(packsInfo.map(p =>
    fetch('data/' + p.file + '?v=' + (p.rev || 1)).then(r => r.json()).catch(() => null)));
  cards = []; byId = {};
  packs.forEach((pk, i) => {
    if (!pk) return;
    const info = packsInfo[i];
    (pk.cards || []).forEach(c => {
      c.deck = c.deck || pk.deck || info.deck;
      c.pack = info.id;
      c.source = c.source || pk.source || info.source || '';
      if (!byId[c.id]) { byId[c.id] = c; cards.push(c); }
    });
  });
  // announce new packs
  const known = state.meta.knownPacks || [];
  const fresh = packsInfo.filter(p => !known.includes(p.id));
  if (known.length && fresh.length) toast('Neu: ' + fresh.map(p => p.title).join(', '));
  state.meta.knownPacks = packsInfo.map(p => p.id);
  saveState();
  return idx;
}

// ---------- helpers ----------
const $ = id => document.getElementById(id);
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function hl(s) { return esc(s).replace(/\[\[(.+?)\]\]/g, '<span class="hl">$1</span>'); }
function gapped(s) { return esc(s).replace(/\[\[(.+?)\]\]/g, '<span class="gap">&nbsp;?&nbsp;</span>'); }
function plain(s) { return String(s).replace(/\[\[|\]\]/g, ''); }
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function show(id) { const t = document.getElementById('toast'); if (t && id !== 'session') t.classList.remove('show'); document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); window.scrollTo(0, 0); }
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
function prog(id, side) { const e = state.cards[id]; return e ? e[side] : undefined; }
function ensure(id, side) {
  const e = state.cards[id] || (state.cards[id] = {});
  return e[side] || (e[side] = { r: 0, l: 0, nm: 0, cl: 0 });
}
function isNew(id, side) { const p = prog(id, side); return !p || (!p.s && !p.x); }
function isRetired(id, side) { const p = prog(id, side); return !!(p && p.x); }
function fullyRetired(id) { return isRetired(id, 'p') && (passiveOnly(byId[id]) || isRetired(id, 'a')); }
// Konjugation has its own entry and is never part of the new / review / theme sessions
function activeCards() { const ks = state.settings.kinds; return cards.filter(c => kindOf(c) !== 'konjugation' && !c.modo && ks.includes(kindOf(c))); }   // v1.12.21: Modo packs never enter the general sessions
// v1.12.19: new forms of the general Konjugation entry come only from the general pack (no `modo`);
// due reviews include every verb form and Signalwörter card, so no learned card is ever orphaned.
function konjCards() { return cards.filter(c => kindOf(c) === 'konjugation' && c.mc && c.mc.de_es && !c.modo); }
function konjAllCards() { return cards.filter(c => (kindOf(c) === 'konjugation' && c.mc && c.mc.de_es) || kindOf(c) === 'signal'); }
function unitKey(u) { return u.id + ':' + u.side; }

// ---------- speech ----------
let esVoice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices().filter(v => /^es[-_]/i.test(v.lang) || v.lang === 'es');
  const pref = ['es-SV', 'es-MX', 'es-US', 'es-419', 'es-CO', 'es-GT'];
  esVoice = null;
  for (const p of pref) { esVoice = vs.find(v => v.lang.replace('_', '-') === p); if (esVoice) break; }
  if (!esVoice) esVoice = vs.find(v => !/es-ES/i.test(v.lang)) || vs[0] || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text, slow) {
  if (!('speechSynthesis' in window)) { toast('Vorlesen wird hier nicht unterstützt'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(plain(text));
  u.lang = esVoice ? esVoice.lang : 'es-MX';
  if (esVoice) u.voice = esVoice;
  u.rate = (slow || state.settings.slow) ? 0.6 : 0.95;
  speechSynthesis.speak(u);
}
// ---------- home ----------
function dueUnits() {
  const t = today(), out = [];
  activeCards().forEach(c => SIDES.forEach(side => {
    const p = prog(c.id, side);
    if (p && p.s && !p.x && p.d <= t) out.push({ id: c.id, side });
  }));
  return out;
}
// the active side of a card becomes "new" only after its passive side was met (learned, placed or retired)
// and not on the same day it was introduced, so you first understand a word, then learn to produce it
function activeReady(id) {
  const pp = prog(id, 'p');
  if (!pp) return false;
  if (pp.x) return true;                 // "Kenn ich sowieso" on Verstehen: Abrufen may start now
  return !!pp.s && pp.seen !== today();  // after learning, Abrufen waits until the next day
}
function newUnits(allDecks) {
  const list = [];
  (allDecks ? cards.filter(c => kindOf(c) !== 'konjugation' && kindOf(c) !== 'synonym' && kindOf(c) !== 'signal' && !c.modo) : activeCards()).forEach(c => {
    if (isNew(c.id, 'p')) list.push({ id: c.id, side: 'p', c });
    if (!passiveOnly(c) && isNew(c.id, 'a') && activeReady(c.id)) list.push({ id: c.id, side: 'a', c });
  });
  // round-robin across decks so a session mixes Verben / Wortschatz / Caliche / Wendungen
  const groups = {};
  list.forEach(u => { const k = kindOf(u.c); (groups[k] = groups[k] || []).push(u); });
  const keys = Object.keys(groups), mixed = [];
  for (let i = 0; mixed.length < list.length; i++) keys.forEach(k => { if (groups[k][i]) mixed.push(groups[k][i]); });
  // easier / more frequent cards first (rank 1 = leicht … 5 = schwer); stable sort keeps the deck mix
  mixed.sort((a, b) => (a.c.rank || 3) - (b.c.rank || 3));
  // units flagged "lernen" in placement come first
  const flagged = u => { const p = prog(u.id, u.side); return p && p.q; };
  return mixed.filter(flagged).concat(mixed.filter(u => !flagged(u))).map(u => ({ id: u.id, side: u.side }));
}
function renderHome() {
  const t = today(), rec = state.meta.days[t] || {};
  // streak
  const st = streak();
  $('streakNum').textContent = st;
  $('streakBox').title = st + (st === 1 ? ' Tag' : ' Tage') + ' in Folge' + (state.meta.best > st ? ' · Rekord ' + state.meta.best : '');
  $('streakBox').classList.toggle('lit', !!rec.n);
  let dots = '';
  for (let d = t - 6; d <= t; d++) {
    const r = state.meta.days[d] || {};
    dots += `<span class="dot ${r.n ? 'n' : ''} ${d === t ? 'today' : ''}">${r.n ? '🔥' : ''}${r.r ? '<i>✓</i>' : ''}</span>`;
  }
  $('streakDots').innerHTML = dots;
  // theme of the day + new session
  const th = themeOfDay();
  const { units, fromTheme } = newSessionUnits();
  $('themeEmoji').textContent = th ? th.emoji : '✨';
  $('themeTitle').textContent = th ? th.title : 'Neue Karten';
  $('themeFocus').textContent = th ? th.focus : '';
  const doneNew = !!rec.n;
  $('newStatus').textContent = doneNew ? '✓ Geschafft' :
    units.length ? units.length + ' Karten · ~20 Min.' + (fromTheme < units.length ? ' · teils gemischt' : '') : '';
  $('startBtn').disabled = !units.length;
  $('startBtn').textContent = units.length ? (doneNew ? 'Noch eine Runde' : 'Los geht’s') : 'Alles gelernt ✓';
  $('newBox').classList.toggle('done', doneNew);
  // review block
  const due = dueUnits();
  const dp = due.filter(u => u.side === 'p').length, da = due.length - dp;
  $('dueNum').textContent = due.length;
  $('dueSub').textContent = due.length ? 'fällig' : (rec.r ? 'erledigt ✓' : 'nichts fällig');
  $('reviewBtn').hidden = !due.length;
  $('reviewBox').classList.toggle('done', !due.length);
  $('newPerDay').textContent = state.settings.newPerDay;
  $('slowToggle').setAttribute('aria-pressed', state.settings.slow ? 'true' : 'false');
  const autoUpload = autoUploadEnabled();
  $('autoUploadToggle').setAttribute('aria-pressed', String(autoUpload));
  $('logHint').textContent = autoUpload
    ? 'Wird einmal täglich automatisch an Calichino geschickt, wenn du online bist.'
    : 'Wird nicht automatisch verschickt. Du kannst die Datei selbst exportieren.';
  // Konjugation block
  const kd = konjDue().length, kn = konjNew().length;
  $('konjSub').textContent = kd ? kd + ' fällig' : kn ? kn + ' neue Formen' : 'alles gelernt ✓';
  $('konjBtn').textContent = kd ? 'Wiederholen' : 'Üben';
  $('konjBtn').hidden = !kd && !kn;
  const md = MODOS.reduce((a, x) => a + modoDue(x.id).length, 0);
  $('modosSub').textContent = md ? md + ' fällig' : '';
  // deck chips (Konjugation is separate, see its own block)
  const chips = $('deckChips'); chips.innerHTML = '';
  Object.keys(DECKS).filter(k => k !== 'konjugation').forEach(k => {
    const n = cards.filter(c => kindOf(c) === k && !c.modo && !fullyRetired(c.id)).length;
    const b = document.createElement('button');
    b.className = 'chip' + (state.settings.kinds.includes(k) ? ' on' : '');
    b.innerHTML = (DECKS[k].icon ? '<span class="chip-ic" aria-hidden="true">' + DECKS[k].icon + '</span> ' : '') + esc(DECKS[k].label) + ' <small>' + n + '</small>';
    b.onclick = () => {
      const ds = state.settings.kinds;
      if (ds.includes(k)) { if (ds.length > 1) ds.splice(ds.indexOf(k), 1); else toast('Mindestens ein Stapel'); }
      else ds.push(k);
      saveState(); renderHome();
    };
    chips.appendChild(b);
  });
  // stats: one row per side (Verstehen / Abrufen)
  const ac = activeCards();
  const rows = SIDES.map(side => {
    const counts = { N: 0, 1: 0, 2: 0, 3: 0 };
    ac.forEach(c => { if (side === 'a' && passiveOnly(c)) return; const p = prog(c.id, side); if (p && p.x) return; counts[p && p.s ? stageOf(p.s) : 'N']++; });
    return { side, counts };
  });
  const max = Math.max(1, ...rows.flatMap(r => Object.values(r.counts)));
  $('stats').innerHTML = rows.map(r => `<div class="stats-row"><div class="stats-label">${SIDE_LABEL[r.side]}</div><div class="stats">` +
    ['N', 1, 2, 3].map(k =>
      `<div class="stat"><div class="n">${r.counts[k]}</div><div class="bar s${k}" style="height:${Math.round(34 * r.counts[k] / max)}px"></div><div class="sl">${k === 'N' ? 'Ungesehen' : STAGE_NAMES[k]}</div></div>`).join('') + '</div></div>').join('');
  $('retiredCount').textContent = retiredUnits().length;
  renderMarks();
  $('footer').textContent = 'Calichino ' + APP_VERSION + ' · ' + cards.length + ' Karten · offline bereit';
  updateLogStats();
}
function renderThemeList(cur) {
  const list = $('themeList');
  list.innerHTML = '';
  themes.forEach(t => {
    const left = themeNewUnits(t.id).filter(u => u.side === 'p').length;
    const b = document.createElement('button');
    b.className = 'theme-item' + (cur && cur.id === t.id ? ' on' : '');
    b.innerHTML = `<span class="te">${t.emoji}</span><span class="tt"><b>${esc(t.title)}</b><small>${esc(t.focus)}</small></span><span class="tc">${left ? left : '✓'}</span>`;
    b.onclick = () => { state.meta.themePick = { day: today(), id: t.id }; saveState(); renderHome(); show('home'); };
    list.appendChild(b);
  });
}
function retiredUnits() {
  const out = [];
  cards.forEach(c => SIDES.forEach(side => { if (isRetired(c.id, side)) out.push({ c, side }); }));
  return out;
}
function renderRetired() {
  const list = $('retiredList');
  const retired = retiredUnits();
  if (!retired.length) { list.innerHTML = '<div class="empty">Noch nichts aussortiert.</div>'; return; }
  list.innerHTML = '';
  retired.forEach(({ c, side }) => {
    const row = document.createElement('div'); row.className = 'item';
    row.innerHTML = `<span><b>${esc(c.term)}</b> – ${esc(c.meaning)}<br><small>${SIDE_LABEL[side]}</small></span>`;
    const b = document.createElement('button'); b.textContent = 'Zurückholen';
    b.onclick = () => { delete state.cards[c.id][side]; saveState(); renderHome(); renderRetired(); toast('Wieder neu'); };
    row.appendChild(b); list.appendChild(row);
  });
}


// ---------- usage log (local only, uploaded only to the owner's own webspace, v1.12.17) ----------
const LOG_DB_NAME = 'calichino-log';
const LOG_STORE = 'events';
const LOG_MAX_EVENTS = 50000;
const LOG_MAX_DAYS = 90;
const LOG_LS_KEY = 'calichino.log.v1';
const LOG_LS_SEQ_KEY = 'calichino.log.lsSeq';
const LOG_VER_KEY = 'calichino.lastVersion';

function localISO(d) {
  d = d instanceof Date ? d : new Date();
  const pad = (n, w) => String(n).padStart(w || 2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
    '.' + pad(d.getMilliseconds(), 3) + sign + pad(Math.floor(Math.abs(off) / 60)) + ':' + pad(Math.abs(off) % 60);
}
function newSid() {
  try { return crypto.randomUUID(); } catch (e) { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
}

let _logDb = null, _logMode = 'idb', _logQueue = [], _logWriting = false, _logPruned = false, _logLeft = false;
let _logReadyRes;
const _logReady = new Promise(r => { _logReadyRes = r; });

function logOpen() {
  try {
    if (!window.indexedDB) return logOpenLs();
    const req = indexedDB.open(LOG_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LOG_STORE)) {
        const st = db.createObjectStore(LOG_STORE, { keyPath: 'k', autoIncrement: true });
        st.createIndex('t', 't', { unique: false });
      }
    };
    req.onsuccess = () => { _logDb = req.result; _logMode = 'idb'; _logReadyRes(); logFlush(); };
    req.onerror = () => logOpenLs();
  } catch (e) { logOpenLs(); }
}
function logOpenLs() { _logMode = 'ls'; _logDb = null; _logReadyRes(); }

function logEvent(type, data) {
  try {
    if (!type) return;
    const ev = { t: localISO(), type };
    if (data && typeof data === 'object') {
      Object.keys(data).forEach(k => { if (data[k] !== undefined) ev[k] = data[k]; });
    }
    if (session && session.sid && ev.sid == null) ev.sid = session.sid;
    _logQueue.push(ev);
    logFlush();
  } catch (e) { /* never break the app */ }
}
function logFlush() {
  if (_logWriting) return;
  if (_logMode === 'idb' && !_logDb) return;
  _logWriting = true;
  Promise.resolve().then(async () => {
    try {
      while (_logQueue.length) {
        const batch = _logQueue.splice(0, 80);
        if (_logMode === 'idb' && _logDb) {
          await new Promise((res, rej) => {
            try {
              const tx = _logDb.transaction(LOG_STORE, 'readwrite');
              const st = tx.objectStore(LOG_STORE);
              batch.forEach(ev => st.add(ev));
              tx.oncomplete = res;
              tx.onerror = () => { _logQueue.unshift(...batch); rej(tx.error); };
              tx.onabort = () => { _logQueue.unshift(...batch); rej(tx.error); };
            } catch (e) { _logQueue.unshift(...batch); rej(e); }
          });
        } else {
          const arr = logLsRead();
          logStampLsSeq(arr, batch);
          arr.push(...batch);
          logLsWrite(arr);
        }
      }
      if (!_logPruned) { _logPruned = true; await logPrune(); }
    } catch (e) {
      if (_logMode === 'idb') { _logMode = 'ls'; }
    } finally {
      _logWriting = false;
      if (_logQueue.length) logFlush();
    }
  }).catch(() => { _logWriting = false; });
}
// v1.12.17: the localStorage fallback gets its own increasing number per event (like IndexedDB's key), so the upload
// high-water mark also works there. Numbering continues after the highest number already stored.
function logStampLsSeq(arr, batch) {
  let seq = 0;
  try { seq = +localStorage.getItem(LOG_LS_SEQ_KEY) || 0; } catch (e) {}
  arr.forEach(e => { if (e && typeof e.k === 'number' && e.k > seq) seq = e.k; });
  batch.forEach(e => { seq++; e.k = seq; });
  try { localStorage.setItem(LOG_LS_SEQ_KEY, String(seq)); } catch (e) {}
}
function logLsRead() {
  try {
    const arr = JSON.parse(localStorage.getItem(LOG_LS_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
function logLsWrite(arr) {
  try {
    let out = arr, raw = JSON.stringify(out);
    while (raw.length > 3500000 && out.length > 200) {
      out = out.slice(Math.floor(out.length * 0.2));
      raw = JSON.stringify(out);
    }
    localStorage.setItem(LOG_LS_KEY, raw);
  } catch (e) {
    try { localStorage.setItem(LOG_LS_KEY, JSON.stringify(arr.slice(-Math.max(50, Math.floor(arr.length / 2))))); } catch (e2) {}
  }
}
function logDayCut() {
  const d = new Date();
  d.setDate(d.getDate() - LOG_MAX_DAYS);
  return localISO(d).slice(0, 10);
}
async function logPrune() {
  try {
    const cut = logDayCut();
    if (_logMode === 'idb' && _logDb) {
      await new Promise((res, rej) => {
        const tx = _logDb.transaction(LOG_STORE, 'readwrite');
        const st = tx.objectStore(LOG_STORE);
        const req = st.openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return;
          const day = String(c.value && c.value.t || '').slice(0, 10);
          if (day && day < cut) { c.delete(); c.continue(); }
          else { /* later rows may still be older if mixed; keep scanning */ c.continue(); }
        };
        tx.oncomplete = res; tx.onerror = rej;
      });
      const n = await logCountRaw();
      if (n > LOG_MAX_EVENTS) {
        let left = n - LOG_MAX_EVENTS;
        await new Promise((res, rej) => {
          const tx = _logDb.transaction(LOG_STORE, 'readwrite');
          const req = tx.objectStore(LOG_STORE).openCursor();
          req.onsuccess = () => {
            const c = req.result;
            if (c && left > 0) { c.delete(); left--; c.continue(); }
          };
          tx.oncomplete = res; tx.onerror = rej;
        });
      }
    } else {
      let arr = logLsRead().filter(e => e && String(e.t || '').slice(0, 10) >= cut);
      if (arr.length > LOG_MAX_EVENTS) arr = arr.slice(arr.length - LOG_MAX_EVENTS);
      logLsWrite(arr);
    }
  } catch (e) {}
}
function logWaitIdle() {
  return new Promise(res => {
    const tick = () => { if (!_logWriting && !_logQueue.length) res(); else setTimeout(tick, 20); };
    tick();
  });
}
async function logAll() {
  await _logReady; await logWaitIdle();
  try {
    if (_logMode === 'idb' && _logDb) {
      return await new Promise((res, rej) => {
        const r = _logDb.transaction(LOG_STORE, 'readonly').objectStore(LOG_STORE).getAll();
        r.onsuccess = () => res(r.result || []);
        r.onerror = () => rej(r.error);
      });
    }
  } catch (e) {}
  return logLsRead();
}
async function logCountRaw() {
  try {
    if (_logMode === 'idb' && _logDb) {
      return await new Promise((res, rej) => {
        const r = _logDb.transaction(LOG_STORE, 'readonly').objectStore(LOG_STORE).count();
        r.onsuccess = () => res(r.result || 0);
        r.onerror = () => rej(r.error);
      });
    }
  } catch (e) {}
  return logLsRead().length;
}
async function logClearAll() {
  await _logReady;
  _logQueue = [];
  try {
    if (_logDb) {
      await new Promise((res, rej) => {
        const tx = _logDb.transaction(LOG_STORE, 'readwrite');
        tx.objectStore(LOG_STORE).clear();
        tx.oncomplete = res; tx.onerror = rej;
      });
    }
  } catch (e) {}
  try { localStorage.removeItem(LOG_LS_KEY); } catch (e) {}
}
function logSummary(events) {
  const answers = events.filter(e => e.type === 'answer' && e.mode !== 'place');
  const ok = answers.filter(e => e.ok).length;
  const days = new Set(events.map(e => String(e.t || '').slice(0, 10)).filter(Boolean));
  return {
    events: events.length,
    sessions: events.filter(e => e.type === 'session_start').length,
    answers: answers.length,
    correct: ok,
    accuracy: answers.length ? Math.round(1000 * ok / answers.length) / 10 : null,
    days: days.size,
    abandoned: events.filter(e => e.type === 'session_end' && e.reason && e.reason !== 'finished').length
  };
}
async function exportLogPayload() {
  const events = await logAll();
  const now = new Date();
  const day = localISO(now).slice(0, 10);
  const clean = events.map(e => { const o = Object.assign({}, e); delete o.k; return o; });
  return {
    name: 'calichino-log-' + day + '.json',
    payload: {
      app: 'calichino',
      version: APP_VERSION,
      exported: localISO(now),
      cards: cards.length,
      summary: logSummary(clean),
      events: clean
    }
  };
}
async function exportLog() {
  try {
    const { name, payload } = await exportLogPayload();
    const data = JSON.stringify(payload);
    try {
      const file = new File([data], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Calichino Log' });
        return;
      }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    toast('Log gespeichert');
  } catch (e) { toast('Export hat nicht geklappt'); }
}
function formatLogSize(n, bytes) {
  const size = bytes < 1024 ? bytes + ' B'
    : bytes < 1048576 ? (Math.round(bytes / 102.4) / 10) + ' KB'
    : (Math.round(bytes / 104857.6) / 10) + ' MB';
  const num = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return num + ' ' + (n === 1 ? 'Eintrag' : 'Einträge') + ' · ' + size;
}
async function updateLogStats() {
  try {
    const el = $('logStats');
    if (!el) return;
    const events = await logAll();
    const bytes = new Blob([JSON.stringify(events)]).size;
    el.textContent = events.length ? formatLogSize(events.length, bytes) : 'leer';
  } catch (e) { const el = $('logStats'); if (el) el.textContent = '–'; }
}
function typeLabel(c) {
  const k = kindOf(c);
  if (k === 'konjugation') return 'Konjugation';
  if (k === 'literatur') return 'Literatur';
  if (k === 'synonym') return 'Synonyme';
  if (k === 'signal') return 'Signalwörter';
  if (k === 'wendung') return 'Wendung';
  return 'Wort';
}
function dirLabel(side) { return side === 'p' ? 'ES→DE' : 'DE→ES'; }
function themeLabel(c) {
  const ids = (c && c.themes) || [];
  if (!ids.length) return '';
  const t = themes.find(x => x.id === ids[0]);
  return t ? t.title : ids[0];
}
function mixOf(queue) {
  const mix = { Neu: 0, Festigen: 0, Sitzt: 0 };
  (queue || []).forEach(u => {
    if (u.kind === 'new' || u.kind === 'place') { mix.Neu++; return; }
    const p = prog(u.id, u.side);
    const n = STAGE_NAMES[p && p.s ? stageOf(p.s) : 1] || 'Neu';
    mix[n] = (mix[n] || 0) + 1;
  });
  return mix;
}
function sessionTheme(type, queue) {
  if (type === 'konj') return 'Konjugation';
  if (type === 'place') return 'Einstufen';
  const th = themeOfDay();
  if (type === 'new' && th) return th.title;
  const cnt = {};
  (queue || []).forEach(u => {
    const lab = themeLabel(byId[u.id]) || 'Sonstiges';
    cnt[lab] = (cnt[lab] || 0) + 1;
  });
  const keys = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
  return keys[0] || (th ? th.title : '');
}
function answerMs() { return Math.max(0, Date.now() - ((session && session.shownAt) || Date.now())); }
function endSession(reason) {
  bumpRender();
  try {
    if (!session || session.loggedEnd) return;
    session.loggedEnd = true;
    const s = session.stats || {};
    logEvent('session_end', {
      mode: session.type, reason: reason || 'finished',
      done: session.pos || 0, total: session.total || 0,
      right: s.right || 0, wrong: s.wrong || 0, near: s.near || 0,
      durationMs: session.t0 ? Date.now() - session.t0 : 0
    });
  } catch (e) {}
}
function bootLog() {
  try {
    logOpen();
    let prev = null;
    try { prev = localStorage.getItem(LOG_VER_KEY); } catch (e) {}
    if (prev && prev !== APP_VERSION) logEvent('app_update', { from: prev, to: APP_VERSION });
    try { localStorage.setItem(LOG_VER_KEY, APP_VERSION); } catch (e) {}
    const onHide = () => {
      if (!session || session.loggedEnd || _logLeft) return;
      _logLeft = true;
      const s = session.stats || {};
      logEvent('session_leave', {
        mode: session.type, pos: session.pos || 0, done: session.pos || 0,
        total: session.total || 0, right: s.right || 0, wrong: s.wrong || 0,
        durationMs: session.t0 ? Date.now() - session.t0 : 0
      });
    };
    const onShow = () => {
      if (!session || session.loggedEnd) { _logLeft = false; return; }
      if (_logLeft) { _logLeft = false; logEvent('session_resume', { mode: session.type, pos: session.pos || 0 }); }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') onHide(); else onShow();
    });
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
  } catch (e) {}
}


// ---------- v1.12.17: automatic log upload to the owner's own webspace (only that URL) ----------
// At most one successful upload per local day, only when online, only log entries newer than the last
// successful upload. Fails silently. The key is write-only (the server stores only its hash).
const UPLOAD_URL = 'https://wangenrot.de/calichino/api/log.php';
const UPLOAD_KEY = 'af36a98e02ba3533013f9d68b7aa4849332726f1e6a73529';
const UP_DEVICE_KEY = 'calichino_device_id';
const UP_AUTO_KEY = 'calichino.log.autoUpload';
const UP_MARK_KEY = 'calichino.log.uploaded';      // high-water mark {mode, seq}
const UP_DAY_KEY = 'calichino.log.uploadDay';      // local day of the last successful upload
const UP_RETRY_KEY = 'calichino.log.uploadRetryAt'; // after 429: epoch ms before which we do not try again
const UP_CHUNK_BYTES = 400 * 1024;
const UP_DAY_MS = 86400000;
const _upload = { busy: false, fetch: null };

function upStore(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch (e) {} }
function upLoad(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function autoUploadEnabled() { return upLoad(UP_AUTO_KEY) !== '0'; }
function uploadDeviceId() {
  let id = upLoad(UP_DEVICE_KEY);
  if (!id || !/^[A-Za-z0-9._-]{4,100}$/.test(id)) {
    try { id = crypto.randomUUID(); } catch (e) { id = 'd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
    upStore(UP_DEVICE_KEY, id);
  }
  return id;
}
function localDay() { return localISO(new Date()).slice(0, 10); }
function uploadMark() { try { return JSON.parse(upLoad(UP_MARK_KEY) || 'null'); } catch (e) { return null; } }
// log entries in storage order, each with a comparable sequence number (IndexedDB key or localStorage counter)
function uploadEntries(all, mode) {
  if (mode === 'idb') return all.filter(e => e && typeof e.k === 'number').map(e => ({ seq: e.k, ev: e }));
  let run = 0; const out = [];
  all.forEach(e => { if (!e) return; if (typeof e.k === 'number') run = e.k; else run++; out.push({ seq: run, ev: e }); });
  return out;
}
function uploadBody(entries) {
  return JSON.stringify({ app_version: APP_VERSION, device_id: uploadDeviceId(), sent_at: localISO(), entries: entries.map(x => { const o = Object.assign({}, x.ev); delete o.k; return o; }) });
}
// split into chunks whose JSON body stays <= limit bytes (a single huge entry goes alone)
function uploadChunks(list, limit) {
  const chunks = []; let cur = [], size = 0;
  const overhead = new TextEncoder().encode(uploadBody([])).length;
  list.forEach(x => {
    const one = new TextEncoder().encode(JSON.stringify(Object.assign({}, x.ev, { k: undefined }))).length + 1;
    if (cur.length && overhead + size + one > limit) { chunks.push(cur); cur = []; size = 0; }
    cur.push(x); size += one;
  });
  if (cur.length) chunks.push(cur);
  return chunks;
}
function uploadAllowed(now) {
  if (!autoUploadEnabled()) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  // the server accepts only the app's own origin; on localhost / tests nothing is sent (no failed request, no console noise)
  if (!(location.origin === 'https://helenav.github.io' || _upload.allowLocal)) return false;
  if (upLoad(UP_DAY_KEY) === localDay()) return false;
  const retry = +upLoad(UP_RETRY_KEY) || 0;
  if (retry > now) return false;
  return true;
}
function retryAfterMs(res) {
  const h = res && res.headers && res.headers.get ? res.headers.get('Retry-After') : null;
  let ms = 0;
  if (h) { const n = Number(h); ms = isFinite(n) ? n * 1000 : (Date.parse(h) - Date.now()); }
  return Math.max(60000, isFinite(ms) ? ms : 0, 0);
}
// runs one upload round; resolves with a short status string (for tests), never throws, never shows UI
async function maybeUploadLog(reason) {
  if (!uploadAllowed(Date.now())) return 'skipped';
  if (_upload.busy) return 'busy';
  _upload.busy = true;
  try {
    const all = await logAll();
    if (!autoUploadEnabled()) return 'skipped';
    const mode = _logMode;
    const mark = uploadMark();
    const since = mark && mark.mode === mode ? mark.seq : 0;
    const fresh = uploadEntries(all, mode).filter(x => x.seq > since);
    if (!fresh.length) return 'nothing-new';
    const doFetch = _upload.fetch || ((...a) => fetch(...a));
    let sent = 0;
    for (const chunk of uploadChunks(fresh, UP_CHUNK_BYTES)) {
      let res;
      try {
        res = await doFetch(UPLOAD_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Calichino-Key': UPLOAD_KEY }, body: uploadBody(chunk), cache: 'no-store', keepalive: false });
      } catch (e) { return sent ? 'partial' : 'network'; }   // offline again: next online moment
      if (!autoUploadEnabled()) return sent ? 'partial' : 'skipped';
      if (res.status === 201) {
        upStore(UP_MARK_KEY, JSON.stringify({ mode, seq: chunk[chunk.length - 1].seq }));
        sent++;
        continue;
      }
      if (res.status === 429) { upStore(UP_RETRY_KEY, String(Date.now() + retryAfterMs(res))); return sent ? 'partial' : 'rate'; }
      return sent ? 'partial' : 'error';   // 400/401/413/...: try again on a later trigger, no tight loop
    }
    upStore(UP_DAY_KEY, localDay());
    upStore(UP_RETRY_KEY, null);
    return 'ok';
  } catch (e) { return 'error'; }
  finally { _upload.busy = false; }
}
function uploadLater(reason) { setTimeout(() => { maybeUploadLog(reason); reportUploadRun(); }, 1500); }
function wireUpload() {
  try {
    window.addEventListener('online', () => uploadLater('online'));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') uploadLater('visible'); });
  } catch (e) {}
}

// ---------- bug report queue and upload ----------
const REPORT_URL = 'https://wangenrot.de/calichino/api/report.php';
const REPORT_STORE = 'reports';
const REPORT_LS_KEY = 'calichino.reports';
const REPORT_RETRY_KEY = 'calichino.report.uploadRetryAt';
const REPORT_LIMIT = 200;
let reportDb, reportBusy = false;

function openReportDb() {
  if (!reportDb) reportDb = new Promise(resolve => {
    try {
      if (!window.indexedDB) return resolve(null);
      const req = indexedDB.open('calichino-reports', 1);
      req.onupgradeneeded = () => req.result.createObjectStore(REPORT_STORE, { keyPath: 'id' });
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); reportDb = null; };
        resolve(db);
      };
      req.onerror = req.onblocked = () => resolve(null);
    } catch (e) { resolve(null); }
  });
  return reportDb;
}
function readReportFallback(raw) {
  try {
    const all = JSON.parse(raw);
    return Array.isArray(all) ? all.filter(r => r && typeof r.id === 'string') : [];
  } catch (e) { return []; }
}
function capReports(all) {
  return all.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).slice(-REPORT_LIMIT);
}
// Commit each mutation atomically, including the cap and any reports saved while IndexedDB was down.
async function accessReports(update, removeId) {
  const db = await openReportDb();
  if (db) try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(REPORT_STORE, 'readwrite');
      const store = tx.objectStore(REPORT_STORE);
      const req = store.getAll();
      let raw, reports;
      req.onsuccess = () => {
        try {
          // Preserve insertion order when several reports share a timestamp.
          const rows = req.result.sort((a, b) => a.order - b.order);
          const stored = new Map(rows.map(row => [row.id, row]));
          const merged = new Map(rows.map(row => [row.id, row.report]));
          raw = upLoad(REPORT_LS_KEY);
          readReportFallback(raw).forEach(r => { if (!merged.has(r.id)) merged.set(r.id, r); });
          const all = [...merged.values()];
          reports = capReports(update ? update(all) : all);
          const keep = new Set(reports.map(r => r.id));
          for (const id of stored.keys()) if (!keep.has(id)) store.delete(id);
          let order = rows.length ? rows[rows.length - 1].order : 0;
          for (const report of reports) {
            const row = stored.get(report.id);
            if (row?.report !== report) store.put({ id: report.id, order: row?.order ?? ++order, report });
          }
        } catch (e) { tx.abort(); }
      };
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        if (raw != null && upLoad(REPORT_LS_KEY) === raw) upStore(REPORT_LS_KEY, null);
        resolve(update ? true : reports);
      };
    });
  } catch (e) { /* try localStorage */ }
  const all = readReportFallback(upLoad(REPORT_LS_KEY));
  if (!update) return capReports(all);
  // If an IndexedDB deletion failed, don't acknowledge a deletion from an empty fallback.
  if (db && removeId && !all.some(r => r.id === removeId)) return false;
  try {
    localStorage.setItem(REPORT_LS_KEY, JSON.stringify(capReports(update(all))));
    return true;
  } catch (e) { return false; }
}
const reportQueue = {
  all: () => accessReports(),
  add: report => accessReports(all => [...all.filter(r => r.id !== report.id), report]),
  clear: () => accessReports(() => [])
};

function reportUploadAllowed() {
  return navigator.onLine !== false && (location.origin === 'https://helenav.github.io' || _upload.allowLocal) &&
    (+upLoad(REPORT_RETRY_KEY) || 0) <= Date.now();
}
async function reportUploadRun() {
  if (reportBusy || !reportUploadAllowed()) return 'skipped';
  reportBusy = true;
  try {
    const doFetch = _upload.fetch || ((...args) => fetch(...args));
    let sent = false;
    while (reportUploadAllowed()) {
      const [report] = await reportQueue.all();
      if (!report) return sent ? 'ok' : 'empty';
      if (!reportUploadAllowed()) break;
      const body = JSON.stringify({ app_version: APP_VERSION, device_id: uploadDeviceId(), sent_at: localISO(), report_id: report.id, report });
      let res;
      try {
        res = await doFetch(REPORT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Calichino-Key': UPLOAD_KEY }, body, cache: 'no-store', keepalive: false });
      } catch (e) { return 'network'; }
      if (res.status === 429) {
        upStore(REPORT_RETRY_KEY, Date.now() + retryAfterMs(res));
        return 'rate';
      }
      if (res.status !== 201 && res.status !== 200) return 'error';
      if (!await accessReports(all => all.filter(r => r.id !== report.id), report.id)) return 'error';
      logEvent('report_sent', { id: report.id });
      toast('Meldung gesendet');
      sent = true;
    }
    return sent ? 'ok' : 'skipped';
  } catch (e) { return 'error'; }
  finally { reportBusy = false; }
}

// ---------- scheduling ----------
function setStage(id, side, stage, opts = {}) {
  const p = ensure(id, side);
  const prev = p.s || 0;
  stage = Math.max(1, Math.min(STEPS, stage));
  p.s = stage;
  let days = INTERVAL[stage];
  if (opts.factor) days = Math.max(1, Math.round(days * opts.factor));   // v1.12.15: "Fast richtig" = half the interval
  if (opts.failed) days = 1;
  p.d = today() + days;
  if (p.seen == null) p.seen = today();
  p.lr = today();   // last reviewed: never pull this unit back in today
  delete p.q;
  if (!opts.silent && prev !== stage) {
    logEvent('stage', { id, side, from: prev, to: stage, why: opts.why || (opts.failed ? 'wrong' : (prev ? 'correct' : 'new')) });
  }
  return p;
}
function rate(id, side, correct, errType, opts) {
  const p = ensure(id, side);
  p.r = (p.r || 0) + 1;
  if (!correct) { p.l = (p.l || 0) + 1; if (errType === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; }
  const s = p.s || 1;
  if (correct) setStage(id, side, s + 1, Object.assign({ why: 'correct' }, opts || {})); else setStage(id, side, s - 1, { failed: true, why: 'wrong' });
  saveState();
}
function introduce(id, side, noCount) {      // first sight of a new unit
  if (!noCount) { newCountToday(); state.meta.newCount++; }
  const p = ensure(id, side);
  p.s = 1; p.d = today() + 1; p.seen = today(); p.lr = today(); delete p.q;
  saveState();
}
function retire(id, side) {
  const p = ensure(id, side);
  const prev = p.s || 0;
  p.x = 1; p.xd = today(); delete p.q; saveState();
  logEvent('stage', { id, side, from: prev, to: 0, retired: true, why: 'retire' });
}

// ---------- session ----------
// NEW and REVIEW are strictly separate sessions.
// 1) "Neue Karten": only new units, preferably from the theme of the day (~20 min)
function themeNewUnits(tid) {
  return newUnits(true).filter(u => (byId[u.id].themes || []).includes(tid));
}
function newSessionUnits() {
  const rec = state.meta.days[today()] || {};
  // first round of the day: up to newPerDay; after it is done, each extra round offers another full batch
  const left = rec.n ? state.settings.newPerDay : Math.max(0, state.settings.newPerDay - newCountToday());
  const th = themeOfDay();
  const own = th ? themeNewUnits(th.id) : [];
  const out = own.slice(0, left);
  if (out.length < left) {   // theme used up: top up with other new cards
    const have = new Set(out.map(unitKey));
    newUnits().forEach(u => { if (out.length < left && !have.has(unitKey(u))) out.push(u); });
  }
  // never both directions of the same card in one new session (Abrufen waits until a later day)
  const seen = new Set();
  const uniq = [];
  out.forEach(u => { if (!seen.has(u.id)) { seen.add(u.id); uniq.push(u); } });
  return { units: uniq, fromTheme: Math.min(own.length, left) };
}
function startNewSession() {
  const { units } = newSessionUnits();
  if (!units.length) { toast('Heute keine neuen Karten mehr'); return; }
  const queue = units.map(u => ({ id: u.id, side: u.side, kind: 'new' }));
  beginSession(queue, 'new');
}
// 2) "Wiederholung": only due reviews
// Reviews are grouped by theme. Cards of the same theme that are almost due (Festigen/Sitzt, within
// PULL_AHEAD_DAYS) are pulled in early, so a theme is repeated together and does not drift apart.
// a unit was already seen today (answered, introduced, or staged). Also infer from a due date
// that was just set to today + this step's interval, so pre-1.9 saves are covered.
function reviewedToday(p) {
  if (!p) return false;
  if (p.lr === today()) return true;
  if (p.s && p.d === today() + (INTERVAL[p.s] || 0)) return true;
  return false;
}
// Pull-in is computed once, when a review session starts (reviewQueue is not called mid-session).
// Neu is never pulled in. A card reviewed today is never pulled in, even if its new due date
// (e.g. Neu step 1 → step 2, +3 days) sits exactly on the pull-in window.
function reviewQueue() {
  const t = today();
  const due = dueUnits();
  const ths = u => byId[u.id].themes || [];
  const cnt = {};
  due.forEach(u => ths(u).forEach(x => { cnt[x] = (cnt[x] || 0) + 1; }));
  const have = new Set(due.map(unitKey));
  const answered = session && session.doneOk ? session.doneOk : {};
  let early = [];
  activeCards().forEach(c => SIDES.forEach(side => {
    if (side === 'a' && passiveOnly(c)) return;
    const p = prog(c.id, side);
    if (!p || !p.s || p.x || p.d <= t || p.d > t + PULL_AHEAD_DAYS) return;
    if (stageOf(p.s) < 2) return;          // Neu is never pullable
    if (reviewedToday(p)) return;          // answered or introduced today
    if (have.has(c.id + ':' + side)) return;
    if (answered[c.id + ':' + side]) return;
    if ((c.themes || []).some(x => cnt[x])) early.push({ id: c.id, side, early: true });
  }));
  early = early.sort((a, b) => prog(a.id, a.side).d - prog(b.id, b.side).d).slice(0, MAX_PULL_AHEAD);
  // each unit joins the group of its theme with the most due cards; cards without a due theme go last, by pack
  const groupOf = u => { const ts = ths(u).filter(x => cnt[x]); return ts.length ? ts.sort((a, b) => cnt[b] - cnt[a])[0] : '~' + kindOf(byId[u.id]); };
  const groups = new Map();
  shuffle(due).sort((a, b) => prog(a.id, a.side).d - prog(b.id, b.side).d).concat(early).forEach(u => {
    const g = groupOf(u); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(u);
  });
  const order = [...groups.keys()].sort((a, b) => (a[0] === '~') - (b[0] === '~') || groups.get(b).length - groups.get(a).length);
  return order.flatMap(g => groups.get(g).map(u => ({ id: u.id, side: u.side, kind: 'review', group: g, early: !!u.early })));
}
function startReviewSession() {
  const queue = reviewQueue();
  if (!queue.length) { toast('Heute nichts fällig'); return; }
  beginSession(queue, 'review');
}
// 3) "Konjugation": separate. Due verb forms first (grouped by verb); if none are due, a round of new forms.
function konjDue() {
  const t = today();
  return konjAllCards().filter(c => { const p = prog(c.id, 'a'); return p && p.s && !p.x && p.d <= t; }).map(c => ({ id: c.id, side: 'a' }));
}
function konjNew() {
  return konjCards().filter(c => isNew(c.id, 'a')).sort((a, b) => (a.rank || 3) - (b.rank || 3)).map(c => ({ id: c.id, side: 'a' }));
}
function startKonjSession() {
  const due = konjDue();
  if (due.length) {
    const inf = u => byId[u.id].verb ? byId[u.id].verb.inf : '';
    const q = shuffle(due).sort((a, b) => inf(a).localeCompare(inf(b)));
    beginSession(q.map(u => ({ id: u.id, side: 'a', kind: 'review' })), 'konj');
    return;
  }
  const nu = konjNew().slice(0, KONJ_PER_ROUND);
  if (!nu.length) { toast('Alle Verbformen gelernt'); return; }
  beginSession(nu.map(u => ({ id: u.id, side: 'a', kind: 'new' })), 'konj');
}
function dedupeQueue(queue) {
  const seen = new Set();
  const out = [];
  (queue || []).forEach(u => {
    const k = unitKey(u);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(u);
  });
  return out;
}
function beginSession(queue, type, extra) {
  // freeze the queue at session start (no later pull-in) and drop duplicate id+side entries
  const frozen = dedupeQueue(queue);
  session = { type, sid: newSid(), t0: Date.now(), loggedEnd: false, revealed: {}, queue: frozen, pos: 0, total: frozen.length, shows: {}, repeats: {}, doneOk: {}, log: [], look: null, currentAnswer: null, stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0 } };
  if (extra) Object.assign(session, extra);   // v1.12.19: { modo } for the Modo packs
  logEvent('session_start', Object.assign({ mode: type, theme: sessionTheme(type, frozen), queue: frozen.length, mix: mixOf(frozen) }, session.modo ? { modo: session.modo } : {}));
  show('session'); next();
}
// ---------- theme of the day + streak ----------
function themeOfDay() {
  if (!themes.length) return null;
  const pick = state.meta.themePick;
  if (pick && pick.day === today()) { const t = themes.find(x => x.id === pick.id); if (t) return t; }
  // rotate by day; skip themes that have nothing new left
  for (let k = 0; k < themes.length; k++) {
    const t = themes[(today() + k) % themes.length];
    if (themeNewUnits(t.id).length) return t;
  }
  return themes[today() % themes.length];
}
function dayRec(d) { return state.meta.days[d] || (state.meta.days[d] = {}); }
function markDay(kind) {
  dayRec(today())[kind] = 1;
  const keys = Object.keys(state.meta.days).map(Number).sort((a, b) => a - b);
  while (keys.length > 120) delete state.meta.days[keys.shift()];   // keep ~4 months
  state.meta.best = Math.max(state.meta.best || 0, streak());
  saveState();
}
function streak() {
  const days = state.meta.days; let d = today();
  if (!(days[d] && days[d].n)) d--;      // today not done yet: streak still alive from yesterday
  let n = 0; while (days[d] && days[d].n) { n++; d--; }
  return n;
}
function requeue(item, offset, kind) {
  const key = unitKey(item);
  if (session.doneOk && session.doneOk[key]) return;  // a correct answer never comes back in this session
  const n = session.repeats[key] = (session.repeats[key] || 0) + 1;
  if (n > MAX_REPEATS_IN_SESSION) return;
  // wrong answers return at the end, after the remaining cards
  session.queue.push({ id: item.id, side: item.side, kind: kind || 'practice' });
  session.total++;
}
function sessionModeLabel(type, item) {
  if (type === 'konj') return (item && item.kind === 'review') ? 'Wiederholen' : 'Neu';
  if (type === 'place' || (session && session.placement)) return 'Einstufen';
  if (type === 'review') return 'Wiederholen';
  return 'Neu';
}
function sessionThemeTitle(item) {
  if (!session) return '';
  if (session.type === 'konj') return session.modo && modoInfo(session.modo) ? modoInfo(session.modo).title : 'Konjugation';
  if (session.type === 'place' || session.placement) return 'Einstufen';
  const card = item && byId[item.id];
  const themesOf = (card && card.themes) || [];
  const byGroup = item && item.group && item.group[0] !== '~' ? themes.find(t => t.id === item.group) : null;
  if (byGroup) return byGroup.title;
  if (session.type === 'new') {
    const tod = themeOfDay();
    if (tod && themesOf.includes(tod.id)) return tod.title;
  }
  for (const id of themesOf) { const t = themes.find(x => x.id === id); if (t) return t.title; }
  if (session.type === 'new') { const tod = themeOfDay(); if (tod) return tod.title; return 'Neue Karten'; }
  return 'Wiederholung';
}
function updateSessionHead(item) {
  const el = $('sessionHead');
  if (!el || !session) return;
  const mode = sessionModeLabel(session.type, item);
  const title = sessionThemeTitle(item);
  el.textContent = title && title !== mode ? (title + ' · ' + mode) : (title || mode);
}

let renderSeq = 0;
function bumpRender() {
  curReport = null;
  // The container survives navigation. Its reveal state belongs only to the outgoing question.
  const area = $('cardArea');
  if (area) {
    area.classList.remove('covered', 'just-revealed');
    if (area._onReveal) area.removeEventListener('click', area._onReveal);
    area._onReveal = area._uncover = null;
  }
  return ++renderSeq;
}

function next() {
  bumpRender();
  if (session.pos >= session.queue.length) return finish();
  const item = session.queue[session.pos];
  const card = byId[item.id];
  if (!card || isRetired(item.id, item.side) || (session.doneOk && session.doneOk[unitKey(item)] && item.kind === 'practice')) { session.pos++; return next(); }
  updateProgress();
  const p = prog(card.id, item.side);
  const stage = item.kind === 'new' ? 1 : (p && p.s) || 1;
  const dir = SIDE_DIR[item.side];
  const k = kindOf(card);
  session.shownAt = Date.now();
  logEvent('card_shown', {
    id: card.id, dir: dirLabel(item.side), cardType: typeLabel(card),
    stage: item.kind === 'new' ? 'Neu' : (STAGE_NAMES[stageOf(stage)] || 'Neu'),
    theme: themeLabel(card), kind: item.kind || ''
  });
  // Konjugation: always a gap sentence with 4 verb forms to tap
  if (k === 'konjugation') return renderMC(card, item, 'de_es', stage, konjSentence(card, p, item));
  // v1.12.16: "Synonyme finden" – tap every Spanish expression that fits the German one
  if (k === 'synonym') return renderSyn(card, item, stage);
  // v1.12.19: "Signalwörter Subjuntivo" – tap every sentence that needs the Subjuntivo
  if (k === 'signal') return renderSignal(card, item, stage);
  // Wendungen, Abrufen side, Neu + Festigen reviews: build the Spanish sentence from tiles
  if (k === 'wendung' && item.side === 'a' && item.kind !== 'new' && stage <= 4 && (!acceptOf(card, dir).length || card.bv)) return renderBuilder(card, item, stage);
  if (stage <= 2) renderMC(card, item, dir, stage);
  else renderFlip(card, item, dir, stage);
}
// verb cards: vary the sentence on reviews, but only with sentences whose gap is exactly the same form
function konjSentence(card, p, item) {
  if (item.kind === 'new' || !card.alts || !card.alts.length) return card.anchor;
  const ok = [card.anchor].concat(card.alts.filter(a => norm(marked(a.es)) === norm(card.mc.de_es.correct)));
  return ok[((p && p.r) || 0) % ok.length];
}
function noteAnswer(entry) {
  if (!session) return;
  session.currentAnswer = entry;
  curReport = () => ({ ...entry, card: byId[entry.item.id], view: 'answer' });
  updateBackBtn();
}
function commitAnswer() {
  if (!session || !session.currentAnswer) return;
  session.log.push(session.currentAnswer);
  session.currentAnswer = null;
  session.qv = false;
}
// v1.12.20: on an answer page the first Back shows the SAME card's question view (read-only, not graded, not logged as an answer)
function liveAnswer() { return session && session.look == null && session.currentAnswer && session.currentAnswer.pos === session.pos ? session.currentAnswer : null; }
function updateBackBtn() {
  const b = $('backBtn');
  if (!b) return;
  let can = false;
  if (session) {
    if (session.look == null) can = !!((liveAnswer() && !session.qv && liveAnswer().q) || (session.log && session.log.length));
    else can = !!((!session.qv && session.log[session.look] && session.log[session.look].q) || session.look > 0);
  }
  b.disabled = !can;
}
function goBack() {
  bumpRender();
  if (!session) return;
  if (session.look == null) {
    const live = liveAnswer();
    if (live && live.q && !session.qv) {
      session.qv = true;
      logEvent('back_arrow', { id: live.item && live.item.id, pos: live.pos, view: 'question' });
      return renderQView(live, true);
    }
    if (!session.log || !session.log.length) return;
    session.look = session.log.length - 1; session.qv = false;
  } else {
    const cur = session.log[session.look];
    if (!session.qv && cur && cur.q) {
      session.qv = true;
      logEvent('back_arrow', { id: cur.item && cur.item.id, pos: cur.pos, view: 'question' });
      return renderQView(cur, false);
    }
    if (session.look > 0) { session.look--; session.qv = false; } else return;
  }
  const entry = session.log[session.look];
  logEvent('back_arrow', { id: entry && entry.item && entry.item.id, pos: entry && entry.pos });
  renderReview(entry, false);
}
function goForward() {
  bumpRender();
  if (!session) return;
  if (session.qv) {   // from a question view back to the answer page of the same card
    session.qv = false;
    if (session.look == null) return showLive();
    return renderReview(session.log[session.look], false);
  }
  if (session.look == null) return;
  if (session.look < session.log.length - 1) {
    session.look++;
    renderReview(session.log[session.look], false);
    return;
  }
  session.look = null;
  showLive();
}
function showLive() {
  updateBackBtn();
  if (session.currentAnswer && session.currentAnswer.pos === session.pos) {
    renderReview(session.currentAnswer, true);
    return;
  }
  next();
}
function renderReview(entry, isLive) {
  const card = byId[entry.item.id];
  curCard = card;
  curReport = () => ({ ...entry, card, view: 'answer' });
  const sent = entry.sent, dir = entry.dir, stage = entry.stage, isNew = entry.isNew;
  const area = $('cardArea');
  const isSyn = entry.mode === 'syn', isSig = entry.mode === 'sig';
  const hero = entry.mode === 'builder' ? `<div class="sentence de">${hl(sent.de)}</div>` : isSig ? `<div class="sig-q">Welche Sätze brauchen den Subjuntivo?</div>` : isSyn ? `<div class="sentence">${hl('[[' + card.syn.prompt + ']]')}</div>` : dir === 'es_de'
    ? esHTML(sent.es)
    : `<div class="sentence">${hl(sent.de)}</div>` + esHTML(sent.es, 'sec filled');
  let mid = '';
  if (entry.mode === 'builder') {
    mid = entry.verdict === 'almost' && entry.builtTokens
      ? `<div class="build-line almost">${builtLineHTML(entry.builtTokens, entry.judge)}</div>`
      : `<div class="build-line ${entry.verdict === 'correct' ? 'good' : 'bad'}">${esc(entry.pick || '')}</div>`;
  }
  let optsHtml = '';
  if (entry.mode !== 'flip' && !isSig) {
    const keep = [];
    if (entry.mode !== 'builder' && entry.verdict !== 'correct' && entry.pick && entry.pick !== entry.correctText) {
      keep.push(`<button class="opt wrong" disabled>${esc(entry.pick)}</button>`);
    }
    const acc = entry.acceptText || [];
    const okTexts = entry.correctText ? [entry.correctText].concat(acc) : [];
    if (entry.mode !== 'builder') okTexts.forEach(tx => {
      const also = acc.length && tx !== entry.pick && (entry.verdict === 'correct' || tx !== entry.correctText);
      keep.push(`<button class="opt correct${also ? ' also' : ''}" disabled>${esc(tx)}</button>`);
    });
    if (keep.length) optsHtml = `<div class="opts kept ${keep.length === 1 ? 'one' : keep.length === 3 ? 'three' : 'two'}">${keep.join('')}</div>`;
  }
  const ansInner = isSig ? entry.sigHTML : isSyn ? entry.synHTML : (dir === 'es_de' ? `<div class="sentence tr">${hl(sent.de)}</div>` : '') +
    (entry.mode === 'builder' ? builderAnswerHTML(null, sent, entry.judge) : '') +
    explainHTML(card, sent, entry.showNote);
  area.innerHTML = `<div class="card ${entry.mode === 'builder' ? 'build' : isSig ? 'sig' : isSyn ? 'syn' : 'mc'} review">${topHTML(stage, isNew)}${VERDICT_SLOT}
    <div class="hero${isSig ? ' small' : ''}">${hero}</div>${mid}
    <div class="answer">${ansInner}</div></div>
    ${optsHtml}
    <div class="actions"><button class="act-next">Weiter</button></div>`;
  const root = area.querySelector('.card');
  const verd = root.querySelector('.verdict');
  if (verd) verd.innerHTML = verdictHTML(entry.verdict === 'correct' ? 'correct' : entry.verdict);
  bindCard(root, card, sent);
  fitKonjAnswer(root);
  area.querySelector('.act-next').onclick = isLive ? advance : goForward;
  updateProgress();
  updateBackBtn();
}
// v1.12.20: read-only question view of an answered card: the original options in their original order, her pick and the right
// answer marked. It never grades, never logs an answer and never touches the spaced-repetition state.
function renderQView(entry, isLive) {
  const card = byId[entry.item.id];
  curCard = card;
  curReport = () => ({ ...entry, card, view: 'question' });
  const sent = entry.sent, dir = entry.dir, stage = entry.stage, isNew = entry.isNew, q = entry.q;
  const area = $('cardArea');
  const note = '<div class="qv-note">So sah die Karte vor deiner Antwort aus – nur Ansicht, nichts wird neu gewertet.</div>';
  let cls = 'mc', hero = '', body = '', below = '';
  if (entry.mode === 'mc') {
    hero = dir === 'es_de' ? esHTML(sent.es) : `<div class="sentence">${hl(sent.de)}</div><div class="sentence sec">${gapped(sent.es)}</div>`;
    const acc = (entry.acceptText || []).length;
    below = `<div class="opts qv-opts">${q.opts.map((o, i) => {
      const c = ['opt'];
      if (o.ok) { c.push('correct'); if (i !== q.pick && acc && (entry.verdict === 'correct' || !o.main)) c.push('also'); }
      else if (i === q.pick) c.push('wrong');
      if (i === q.pick) c.push('picked');
      return `<button class="${c.join(' ')}" disabled>${esc(o.t)}</button>`;
    }).join('')}</div>`;
  } else if (entry.mode === 'builder') {
    cls = 'build';
    const { parts } = builderTiles(card, sent);
    const fixed = (t, k) => t && t.trim() ? `<span class="bfixed ${k}">${esc(t.trim())}</span>` : '';
    const br = (t, k) => t ? `<span class="bbracket ${k}">${esc(t)}</span>` : '';
    hero = `<div class="sentence de">${hl(sent.de)}</div>`;
    const used = new Set(q.picked);
    body = `<div class="build-line ${entry.verdict === 'correct' ? 'good' : entry.verdict === 'almost' ? 'almost' : 'bad'}" aria-label="Dein Satz">${fixed(parts.pre, 'pre')}${br(parts.open, 'open')}<span class="bslot">${q.picked.map(i => `<button class="tile in" disabled>${esc(q.tiles[i])}</button>`).join('')}</span>${br(parts.close, 'close')}${fixed(parts.post, 'post')}</div>`;
    below = `<div class="bank qv-bank">${q.tiles.map((t, i) => `<button class="tile${used.has(i) ? ' qv-used' : ''}" disabled>${esc(t)}</button>`).join('')}</div>`;
  } else if (entry.mode === 'sig') {
    cls = 'sig';
    const items = card.sig.items, pk = new Set(q.picked);
    hero = `<div class="sig-q">Welche Sätze brauchen den Subjuntivo?</div><div class="syn-hint">Tippe alle an, die ihn brauchen.</div>`;
    body = `<div class="sig-opts qv-sig">${q.order.map(i => `<button class="sig-item${pk.has(i) ? ' on' : ''}${!!items[i].subj !== pk.has(i) ? ' qv-bad' : pk.has(i) ? ' qv-ok' : ''}" disabled>${sigGapHTML(items[i])}</button>`).join('')}</div>`;
  } else if (entry.mode === 'syn') {
    cls = 'syn';
    const pk = new Set(q.picked);
    hero = `<div class="sentence">${hl('[[' + card.syn.prompt + ']]')}</div><div class="syn-hint">Tippe alles an, was passt (1–3)</div>`;
    below = `<div class="opts syn-opts qv-opts">${q.tiles.map((x, i) => `<button class="opt syn-tile${pk.has(i) ? ' on' : ''}${x.fit ? ' correct' : pk.has(i) ? ' wrong' : ''}" disabled>${esc(x.t.toLowerCase())}</button>`).join('')}</div>`;
  } else {   // flip card: the front side and her rating
    cls = 'flip';
    hero = dir === 'es_de' ? esHTML(sent.es) : `<div class="sentence">${hl(sent.de)}</div>`;
    body = `<div class="qv-flip ${q.knew ? 'ok' : 'bad'}">Deine Antwort: ${q.knew ? 'Gewusst' : 'Nochmal'}</div>`;
  }
  area.innerHTML = `<div class="card ${cls} review qview">${topHTML(stage, isNew)}<div class="hero${entry.mode === 'sig' ? ' small' : ''}">${hero}</div>${body}${note}</div>${below}
    <div class="actions"><button class="act-next">Weiter</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent);
  area.querySelector('.act-next').onclick = goForward;
  updateProgress();
  updateBackBtn();
}
function advance() {
  if (session.look != null) return goForward();
  commitAnswer();
  session.pos++;
  next();
}
function updateProgress() {
  if (!session) return;
  const i = (session.look != null && session.log[session.look]) ? session.log[session.look].pos : session.pos;
  $('counter').textContent = Math.min(i + 1, session.total) + '/' + session.total;
  $('progFill').style.width = (100 * session.pos / Math.max(1, session.total)) + '%';
  const it = session.look != null && session.log[session.look] ? session.log[session.look].item : session.queue[session.pos];
  if (it) updateSessionHead(it);
  updateBackBtn();
}
function finish() {
  const s = session.stats, type = session.type;
  endSession('finished');
  if (type === 'konj') {
    markDay('n');   // Konjugation rounds keep the streak too
    $('doneEmoji').textContent = '🔁'; $('doneTitle').textContent = '¡Chivo!';
    $('doneText').textContent = `${s.right} richtig · ${s.wrong} daneben`;
    $('doneReview').hidden = true; session = null; show('done'); return;
  }
  markDay('n'); if (type === 'review') markDay('r');   // v1.12.12: any finished review round earns the check, whatever is still due
  const due = dueUnits().length;
  $('doneEmoji').textContent = type === 'new' ? '🔥' : '🎉';
  $('doneTitle').textContent = '¡Chivo!';
  $('doneText').textContent = `${s.right} richtig · ${s.wrong} daneben` +
    (s.retired ? `\n${s.retired} aussortiert` : '') +
    (type === 'new' ? `\n🔥 ${streak()} ${streak() === 1 ? 'Tag' : 'Tage'} in Folge` : '');
  $('doneReview').textContent = due + ' Wiederholungen starten';
  $('doneReview').hidden = !(type === 'new' && due);
  session = null; show('done');
}
function sentenceFor(card, stage, p) {
  if (stage <= 2 || !card.alts || !card.alts.length) return card.anchor;
  return card.alts[((p && p.r) || 0) % card.alts.length];
}
// ---------- card chrome: stage pips + two quiet icons ----------
const ICON_STAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
const ICON_STAR_ON = ICON_STAR.replace('fill="none"', 'fill="currentColor"');
const ICON_REPORT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z"/><path d="M10 9.2a2 2 0 113 1.7c-.6.4-1 .8-1 1.5" stroke-linecap="round"/><circle cx="12" cy="13.6" r=".4" fill="currentColor"/></svg>';
// three pips = three visible stages; the label names the stage (Neu · Festigen · Sitzt)
function pipsHTML(step, isNew) {
  const st = isNew ? 0 : stageOf(step);
  let h = '<div class="pips" aria-label="' + (isNew ? 'Neu' : STAGE_NAMES[st]) + '">';
  for (let i = 1; i <= 3; i++) h += `<i class="${i <= st ? 'on' : ''}"></i>`;
  return h + `</div><span class="stg">${isNew ? 'Neu' : STAGE_NAMES[st]}</span>`;
}
let curCard = null;   // set by the renderers so the card chrome can show the Caliche mark
let curReport = null;
function topHTML(stage, isNew) {
  const cal = (curCard && curCard.caliche ? '<span class="cal" title="Caliche – so sagt man es in El Salvador" aria-label="Caliche">🫓</span>' : '') +
    (curCard && curCard.kind === 'synonym' ? '<span class="cal synic" title="Synonyme finden" aria-label="Synonyme">≈</span>' : '');
  return `<div class="card-top"><div class="tl">${stage == null ? '' : pipsHTML(stage, isNew)}${cal}</div><div class="icons">` +
    `<button class="ic" data-mark aria-label="Wendung merken">${ICON_STAR}</button>` +
    `<button class="ic" data-report aria-label="Fehler melden" title="Fehler melden">${ICON_REPORT}</button></div></div>`;
}
// Spanish sentence: tap = read aloud. A small speaker glyph shows only for the first few uses.
function esHTML(sentEs, cls) {
  const spk = (state.meta.spoke || 0) < 3 ? '<span class="spk"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9.5a3.5 3.5 0 010 5"/></svg></span>' : '';
  return `<div class="sentence speak ${cls || ''}" data-speak>${hl(sentEs)}${spk}</div>`;
}
function bindCard(root, card, sent) {
  root.querySelectorAll('[data-speak]').forEach(el => el.onclick = ev => {
    ev.stopPropagation();
    speak(sent.es, false);
    state.meta.spoke = (state.meta.spoke || 0) + 1; saveState();
  });
  const report = root.querySelector('[data-report]');
  if (report) report.onclick = ev => { ev.stopPropagation(); openReportSheet(); };
  bindMark(root, card, sent);
}
function reportOptions(mode, view, pick) {
  const area = $('cardArea');
  if (area.classList.contains('covered')) return [];
  if (mode === 'builder' && view === 'answer') return pick ? [pick] : [];
  const selectors = {
    mc: '.opts .opt:not(.gone)',
    builder: '.build-line .tile.in, .bank .tile:not(.used)',
    syn: view === 'answer' ? '.syn-row b, .syn-row s' : '.syn-tile',
    sig: view === 'answer' ? '.sig-s' : '.sig-item'
  };
  return selectors[mode] ? [...area.querySelectorAll(selectors[mode])].map(el => el.textContent) : [];
}
function reportComment(comment) { return String(comment ?? '').trim().slice(0, 2000).trimEnd(); }
function buildReport(comment) {
  if (!session || !curReport) return null;
  const { card, item, sent, dir, mode, stage, isNew, view = 'question', pick = null, verdict = null, correctText = null } = curReport();
  return JSON.parse(JSON.stringify({
    id: newSid(), created_at: localISO(), app_version: APP_VERSION, comment: reportComment(comment),
    pack: card.pack, card_id: card.id, card, sentence: sent, dir, side: item.side,
    mode: mode === 'mc' && session.type === 'konj' ? 'konj' : mode, session_type: session.type,
    stage, is_new: isNew, options: reportOptions(mode, view, pick), pick, verdict,
    correct_text: view === 'answer' ? correctText : null, view, device_id: uploadDeviceId()
  }));
}
function openReportSheet() {
  if ($('reportSheet')) return;
  const report = buildReport('');
  if (!report) return;
  const sheet = document.createElement('dialog');
  sheet.id = 'reportSheet';
  sheet.className = 'report-sheet';
  sheet.setAttribute('aria-labelledby', 'reportTitle');
  sheet.innerHTML = `<form>
    <h2 id="reportTitle">Fehler melden</h2>
    <textarea rows="3" maxlength="2000" aria-label="Kommentar (optional)" placeholder="Was stimmt hier nicht? (optional)"></textarea>
    <p class="report-error" role="alert" hidden>Meldung konnte nicht gespeichert werden.</p>
    <div class="report-actions"><button class="btn-secondary" type="button" autofocus>Abbrechen</button><button class="btn-primary" type="submit">Senden</button></div>
  </form>`;
  const form = sheet.querySelector('form');
  const send = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[type="button"]');
  sheet.addEventListener('close', () => sheet.remove());
  sheet.addEventListener('click', ev => { ev.stopPropagation(); if (ev.target === sheet) sheet.close(); });
  for (const type of ['keydown', 'keypress', 'keyup']) sheet.addEventListener(type, ev => ev.stopPropagation());
  cancel.onclick = () => sheet.close();
  form.onsubmit = async ev => {
    ev.preventDefault();
    ev.stopPropagation();
    if (send.disabled) return;
    send.disabled = true;
    report.comment = reportComment(form.querySelector('textarea').value);
    if (!await reportQueue.add(report)) {
      send.disabled = false;
      form.querySelector('.report-error').hidden = false;
      return;
    }
    logEvent('report_saved', { id: report.id });
    toast('Meldung gespeichert');
    sheet.close();
    reportUploadRun();
  };
  document.body.appendChild(sheet);
  sheet.showModal();
  logEvent('report_open', { id: report.id });
}
function verbHint(card) {
  if (!card.verb) return '';
  const v = card.verb;
  return `<div class="hint">${esc(v.inf)} · ${esc(v.tense)} · ${esc(v.person)}</div>`;
}
// on ES→DE verb cards: show only the person, because yo / él / usted often share one form
function personHint(card) {
  if (!card.verb || !card.verb.person || card.verb.person.includes('unpersönlich')) return '';
  return `<div class="hint">${esc(card.verb.person)}</div>`;
}
// the "term = meaning" line is skipped when it would only repeat the two highlighted parts of the sentence pair
function marked(s) { return (String(s).match(/\[\[(.+?)\]\]/g) || []).map(x => x.slice(2, -2)).join(' '); }
function norm(s) { return String(s).toLowerCase().replace(/[¡!¿?.,;:()]/g, '').replace(/\s+/g, ' ').trim(); }
const FORM_NAME = { Subjuntivo: 'Subjuntivo', Imperativo: 'Imperativo', 'Imperativo negativo': 'Imperativo verneint (no + Subjuntivo)', Condicional: 'Condicional' };
// v1.12.16: one short line naming the most common sibling expression (tools/src/synonyme.txt)
function sibHTML(card) {
  const sb = card && card.sib;
  return sb ? `<div class="sib">≈ <b>${esc(sb.form)}</b> · ${esc(sb.tag)}</div>` : '';
}
// v1.12.20: slim Konjugation answer page – "<infinitive> · <tense>" and the five forms like a poem (no pronouns, no caption, no gloss).
// Notes that repeat on several cards of one tense (e.g. "Fürs Zukünftige sagt man im Alltag oft das Präsens …") show only the first 2 times
// she meets that tense (counted in localStorage per tense); a note that belongs to one card only is always shown.
const TENSE_NOTE_KEY = 'calichino.tenseNotes', TENSE_NOTE_MAX = 2;
let _tenseNoteCache = null;
function isTenseNote(card) {
  if (!card.verb || !card.note) return false;
  if (!_tenseNoteCache) {
    _tenseNoteCache = {};
    cards.forEach(c => { if (c.verb && c.note) { const k = c.verb.tense + '|' + c.note; _tenseNoteCache[k] = (_tenseNoteCache[k] || 0) + 1; } });
  }
  return _tenseNoteCache[card.verb.tense + '|' + card.note] > 1;
}
function tenseNoteCounts() { try { return JSON.parse(localStorage.getItem(TENSE_NOTE_KEY)) || {}; } catch (e) { return {}; } }
// called once when an answer page is shown for the first time; returns whether the (tense-wide) note is shown this time
function takeTenseNote(card) {
  if (!isTenseNote(card)) return true;
  const m = tenseNoteCounts(), n = m[card.verb.tense] || 0;
  m[card.verb.tense] = n + 1;
  try { localStorage.setItem(TENSE_NOTE_KEY, JSON.stringify(m)); } catch (e) {}
  return n < TENSE_NOTE_MAX;
}
function formsHTML(verb) {
  const tb = verb.table;
  return `<div class="forms" aria-label="Formen ${esc(verb.inf)} ${esc(verb.tense)}">` +
    tb.rows.map((r, i) => `<span class="f${i === tb.hi ? ' hi' : ''}">${esc(r[1])}</span>`).join('<span class="fc">, </span>') + `</div>`;
}
function explainHTML(card, sent, showNote) {
  if (card.verb && card.verb.table) {
    let h = `<div class="verbtag">${esc(card.verb.inf)} · ${esc(card.verb.tense.toLowerCase())}</div>` + formsHTML(card.verb);
    // Im Wechsel: name the form and the signal in this sentence that points to it
    if (sent && sent.sig) h += `<div class="signal"><span class="sg-l">Signal</span> <b>${esc(sent.sig.split(' · ')[0])}</b>${sent.sig.includes(' · ') ? ' · ' + esc(sent.sig.split(' · ').slice(1).join(' · ')) : ''} → <b class="sg-f">${esc(FORM_NAME[card.verb.tense] || card.verb.tense)}</b></div>`;
    if (card.note && showNote !== false) h += `<div class="note">${esc(card.note)}</div>`;
    return h;
  }
  const same = sent && norm(marked(sent.es)) === norm(card.term) && norm(marked(sent.de)) === norm(card.meaning);
  let h = same ? '' : `<div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>`;
  if (card.tone === 'ironisch') h += `<div class="tone">😉 ironisch gemeint</div>`;
  if (card.tone === 'vulgär') h += `<div class="tone vulg">⚠️ vulgär – nur unter Freunden</div>`;
  if (card.caliche) h += `<div class="tone cal-note">🫓 Caliche – typisch salvadorianisch</div>`;
  if (card.note) h += `<div class="note">${esc(card.note)}</div>`;
  h += sibHTML(card);
  if (card.lit) h += `<div class="lit"><span class="lit-l">wörtlich</span> ${esc(card.lit)}</div>`;   // v1.12.19: Wortart + Grundbedeutung der Teile
  if (card.origin) h += `<div class="origin"><b>💡 Herleitung</b>${esc(card.origin)}</div>`;
  return h;
}
// v1.12.20: if an answer area still scrolls, shrink the notes / wörtlich line / Herleitung and the five forms stepwise (down to 11 / 12 px);
// the last step also tightens the spacing a little. The big sentences are never touched.
function fitKonjAnswer(root) {
  const ans = root && root.querySelector('.answer');
  if (!ans || !root.querySelector('.forms, .lit, .origin, .note')) return;
  // [note px, forms px, tight?] – tight 1 = ktight, tight 2 = ktight2 (v1.12.18 spacing step, restored in v1.12.20 for pages with a wörtlich line)
  const steps = [[14, 17], [13, 16], [12.5, 15], [12, 14], [11.5, 13], [11, 12], [11, 12, 1], [11, 12, 2]];
  ans.style.removeProperty('--k-note'); ans.style.removeProperty('--k-form');
  ans.classList.remove('kfit', 'ktight', 'ktight2');
  for (const [n, f, tight] of steps) {
    if (ans.scrollHeight <= ans.clientHeight + 1) break;
    ans.classList.add('kfit');
    if (tight) { ans.classList.add('ktight'); if (tight === 2) ans.classList.add('ktight2'); }
    ans.style.setProperty('--k-note', n + 'px'); ans.style.setProperty('--k-form', f + 'px');
  }
}
// ---------- "Wendung merken" ----------
function markKey(card, sent) { return card.id + '|' + plain(sent.es); }
function isMarked(card, sent) { return state.marks.some(m => m.k === markKey(card, sent)); }
function bindMark(root, card, sent) {
  const b = root.querySelector('[data-mark]');
  if (!b) return;
  const paint = () => { const on = isMarked(card, sent); b.classList.toggle('on', on); b.innerHTML = on ? ICON_STAR_ON : ICON_STAR; };
  paint();
  b.onclick = ev => {
    ev.stopPropagation();
    const k = markKey(card, sent);
    const i = state.marks.findIndex(m => m.k === k);
    if (i >= 0) { state.marks.splice(i, 1); toast('Nicht mehr gemerkt'); }
    else { state.marks.push({ k, id: card.id, es: plain(sent.es), de: plain(sent.de), term: card.term, t: Date.now() }); toast('Gemerkt ★'); }
    saveState(); paint();
  };
}
function marksText() {
  return 'Gemerkte Wendungen – bitte als Wendungskarten anlegen:\n' +
    state.marks.map((m, i) => `${i + 1}. ${m.es} (${m.de}) [Karte: ${m.term}]`).join('\n');
}
async function sendMarks() {
  if (!state.marks.length) { toast('Noch nichts gemerkt'); return; }
  const text = marksText();
  try { if (navigator.share) { await navigator.share({ text }); return; } }
  catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Kopiert'); }
  catch (e) { prompt('Kopieren:', text); }
}
function renderMarks() {
  $('marksCount').textContent = state.marks.length ? state.marks.length : '';
  const list = $('marksList');
  $('marksSend').hidden = !state.marks.length;
  if (!state.marks.length) { list.innerHTML = '<div class="empty">Noch nichts gemerkt.<br>Tippe auf einer Karte auf ☆.</div>'; return; }
  list.innerHTML = '';
  state.marks.forEach(m => {
    const row = document.createElement('div'); row.className = 'item';
    row.innerHTML = `<span><b>${esc(m.es)}</b><br><small>${esc(m.de)}</small></span>`;
    const b = document.createElement('button'); b.textContent = '✕'; b.setAttribute('aria-label', 'entfernen');
    b.onclick = () => { state.marks = state.marks.filter(x => x.k !== m.k); saveState(); renderMarks(); };
    row.appendChild(b); list.appendChild(row);
  });
}
function knownRowHTML() {
  return `<div class="known-row"><button data-k="retire">Kenn ich sowieso</button></div>`;
}
function bindKnown(root, card, item) {
  root.querySelector('[data-k="retire"]').onclick = ev => {
    ev.stopPropagation();
    newCountToday();
    retire(card.id, item.side);
    session.stats.retired++;
    toast('Aussortiert');
    const key = unitKey(item);
    session.queue = session.queue.filter((q, i) => i <= session.pos || unitKey(q) !== key);
    session.total = session.queue.length;
    advance();
  };
}

// --- verdict: big shape-coded symbol above the sentence (readable under a red night filter) ---
const VERDICT_OK = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22" fill="currentColor"/><path d="M13.5 24.5l7 7 14-15" fill="none" stroke="#14110f" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const VERDICT_NO = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M16.5 16.5l15 15M31.5 16.5l-15 15" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round"/></svg>';
function verdictHTML(kind) {
  if (kind === 'almost') return `<div class="v almost">${VERDICT_OK}<span>Fast richtig!</span></div>`;
  if (kind === 'correct') return `<div class="v good">${VERDICT_OK}<span>Richtig</span></div>`;
  return `<div class="v ${kind === 'near' ? 'near' : 'bad'}">${VERDICT_NO}<span>${kind === 'near' ? 'Knapp daneben' : 'Falsch'}</span></div>`;
}
// The sentence sits at a fixed spot (top bar, reserved verdict row, sentence). Nothing above it ever changes height,
// so answering or flipping only changes what is BELOW the sentence.
const VERDICT_SLOT = '<div class="verdict" aria-live="polite"></div>';

// DE→ES (and Konjugation): first show only the German sentence, so she can think of the
// whole Spanish sentence. A tap on the card area reveals the cloze and the options.
// No on-screen hint — once you know to tap, the text is just noise.
function armReveal(area, card, item) {
  try {
    if (!area || !session) return;
    const key = session.pos;
    if (session.revealed && session.revealed[key]) return;
    const t0 = Date.now();
    area.classList.add('covered');
    if (area._onReveal) area.removeEventListener('click', area._onReveal);
    const uncover = () => {
      if (!area.classList.contains('covered')) return;
      area.classList.remove('covered');
      area.classList.add('just-revealed');
      session.revealed = session.revealed || {};
      session.revealed[key] = 1;
      session.shownAt = Date.now();
      logEvent('reveal', {
        id: card && card.id, dir: 'DE→ES', cardType: card ? typeLabel(card) : '',
        kind: (item && item.kind) || '', thinkMs: Math.max(0, Date.now() - t0)
      });
      if (area._onReveal) { area.removeEventListener('click', area._onReveal); area._onReveal = null; }
      const clear = () => area.classList.remove('just-revealed');
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(clear));
      else setTimeout(clear, 50);
    };
    const onReveal = ev => {
      if (ev && ev.target && ev.target.closest('.ic, .opt, .tile, .act-check, .act-next, .act-yes, .act-no')) return;
      ev && ev.preventDefault && ev.preventDefault();
      uncover();
    };
    area._onReveal = onReveal;
    area._uncover = uncover;
    area.addEventListener('click', onReveal);
  } catch (e) { /* never break the app */ }
}

// --- multiple choice: sentence + 2×2 tiles; after answering only the relevant tile(s) stay ---
// v1.12.11: a card may accept further really natural options (mc.accept); any of them counts as correct
function acceptOf(card, dir) { const m = card && card.mc && card.mc[dir]; return (m && m.accept) || []; }
function renderMC(card, item, dir, stage, sentOverride) {
  curCard = card;
  const sent = sentOverride || card.anchor;
  const mc = card.mc[dir];
  const accNorm = acceptOf(card, dir).map(norm);
  const slot = (t, k) => ({ t, k: accNorm.includes(norm(t)) ? 'alt' : k });
  const opts = shuffle([
    { t: mc.correct, k: 'correct' }, slot(mc.near, 'near'),
    slot(mc.wrong, 'wrong'), slot(mc.wrong2, 'wrong')]);
  const isOk = o => o.k === 'correct' || o.k === 'alt';
  const area = $('cardArea');
  if (area._tileTimer) { clearTimeout(area._tileTimer); area._tileTimer = null; }
  const isNew = item.kind === 'new';
  curReport = () => ({ card, item, sent, dir, stage, isNew, mode: 'mc' });
  // verb / tense / person are shown only after the answer (explainHTML), never as a hint
  const hero = dir === 'es_de'
    ? esHTML(sent.es)
    : `<div class="sentence">${hl(sent.de)}</div><div class="sentence sec">${gapped(sent.es)}</div>`;
  area.innerHTML = `<div class="card mc">${topHTML(stage, isNew)}${VERDICT_SLOT}<div class="hero">${hero}</div>
    <div class="answer" hidden></div>${isNew ? knownRowHTML() : ''}</div>
    <div class="opts">${opts.map((o, i) => `<button class="opt" data-i="${i}">${esc(o.t)}</button>`).join('')}</div>
    <div class="actions" hidden><button class="act-next">Weiter</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent);
  if (isNew) bindKnown(root, card, item);
  let answered = false;
  area.querySelectorAll('.opt').forEach(btn => btn.onclick = () => {
    if (answered) return; answered = true;
    const o = opts[+btn.dataset.i];
    const correct = isOk(o);
    const kind = correct ? 'correct' : (isGenuineNear(card.mc[dir].correct, o.t, card) ? 'near' : 'wrong');
    onMCResult(card, item, correct, kind);
    const showNote = takeTenseNote(card);   // v1.12.20: tense-wide notes only the first 2 times per tense
    noteAnswer({ item, pos: session.pos, dir, stage, isNew, sent, mode: 'mc', showNote,
      verdict: correct ? 'correct' : (isGenuineNear(card.mc[dir].correct, o.t, card) ? 'near' : 'wrong'),
      pick: o.t, correctText: card.mc[dir].correct, acceptText: acceptOf(card, dir),
      q: { opts: opts.map(x => ({ t: x.t, ok: isOk(x), main: x.k === 'correct' })), pick: +btn.dataset.i } });
    logEvent('answer', {
      id: card.id, dir: dirLabel(item.side), cardType: typeLabel(card),
      stage: isNew ? 'Neu' : (STAGE_NAMES[stageOf(stage)] || 'Neu'),
      theme: themeLabel(card), kind: item.kind || '',
      chosen: o.t, correct: card.mc[dir].correct, ok: correct, near: kind === 'near',
      accepted: acceptOf(card, dir).length ? o.k === 'alt' : undefined,
      ms: answerMs(), order: opts.map(x => x.t), mode: 'mc'
    });
    // 1) the verdict: big, above the sentence, in its reserved row
    root.querySelector('.verdict').innerHTML = verdictHTML(correct ? 'correct' : (isGenuineNear(card.mc[dir].correct, o.t, card) ? 'near' : 'wrong'));
    const kr = root.querySelector('.known-row'); if (kr) kr.remove();
    // 2) tiles: keep the right one (and her pick if it was wrong), the rest fade out
    const boxes = area.querySelectorAll('.opt');
    // every accepted option turns green; the ones she did not tap carry a small "auch richtig" label
    const mainI = opts.findIndex(x => x.k === 'correct');
    boxes.forEach((b, i) => {
      if (isOk(opts[i])) {
        b.classList.add('correct');
        if (b !== btn && (correct || i !== mainI) && accNorm.length) b.classList.add('also');
      } else if (b === btn) b.classList.add('wrong'); else b.classList.add('gone');
    });
    // 3) below the sentence: translation + explanation fade in (the sentence itself never moves)
    if (dir === 'de_es') {
      const sec = root.querySelector('.sentence.sec');
      if (sec) { sec.outerHTML = esHTML(sent.es, 'sec filled'); }
    }
    const ans = root.querySelector('.answer');
    ans.innerHTML = (dir === 'es_de' ? `<div class="sentence tr">${hl(sent.de)}</div>` : '') + explainHTML(card, sent, showNote);
    ans.hidden = false;
    fitKonjAnswer(root);
    bindCard(root, card, sent);
    const seq = renderSeq;
    if (area._tileTimer) clearTimeout(area._tileTimer);
    area._tileTimer = setTimeout(() => {
      area._tileTimer = null;
      // A later card or a quit must not inherit this shrink; the nodes belong to the answered card.
      // v1.12.14: fit the Konjugation answer even if the session ended or the kept options were not rearranged
      if (seq === renderSeq) fitKonjAnswer(root);
      if (seq !== renderSeq || !session) return;
      const keep = [...boxes].filter(b => b.isConnected && !b.classList.contains('gone'));
      if (!keep.length) return;
      const optsEl = area.querySelector('.opts');
      if (!optsEl || !keep.every(b => optsEl.contains(b) || area.contains(b))) return;
      // her wrong pick first, then the right one, so the row reads "you said X · right is Y"
      keep.sort((x, y) => (x.classList.contains('wrong') ? -1 : 0) - (y.classList.contains('wrong') ? -1 : 0));
      optsEl.innerHTML = ''; keep.forEach(b => optsEl.appendChild(b));
      optsEl.classList.add('kept', keep.length === 1 ? 'one' : keep.length === 3 ? 'three' : 'two');
      fitKonjAnswer(root);   // v1.12.14: the kept options change the free height
      const act = area.querySelector('.actions');
      if (!act) return;
      act.hidden = false;
      const nxt = act.querySelector('.act-next');
      if (nxt) nxt.onclick = advance;
      if (seq === renderSeq) fitKonjAnswer(root);   // v1.12.14: after "Weiter" appears and takes its space
    }, 220);
  });
  if (dir === 'de_es') armReveal(area, card, item);
}
function onMCResult(card, item, correct, kind, rateOpts) {
  const st = session.stats;
  if (correct) st.right++; else { st.wrong++; if (kind === 'near') st.near++; }
  if (rateOpts && rateOpts.why === 'almost') st.almost = (st.almost || 0) + 1;
  const err = kind === 'near' ? 'near' : 'clueless';
  if (correct) session.doneOk[unitKey(item)] = 1;
  if (item.kind === 'new') {
    introduce(card.id, item.side, kindOf(card) === 'konjugation' || kindOf(card) === 'signal');
    const p = prog(card.id, item.side);
    if (!correct) { p.l = (p.l || 0) + 1; if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
    if (!correct) requeue(item, 0, 'practice');
  } else if (item.kind === 'review') {
    rate(card.id, item.side, correct, err, rateOpts || null);
    if (!correct) requeue(item, 0, 'practice');
  } else {
    if (!correct) {
      const p = prog(card.id, item.side); if (p) { if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
      requeue(item, 0, 'practice');
    }
  }
}

// --- sentence builder (Wendungen, Abrufen): tap the Spanish words into order; 2–4 tricky extra tiles ---
const PUNCT = /[¡!¿?.,;:()«»"…]/g;
function bare(w) { return String(w).toLowerCase().replace(PUNCT, ''); }
// small swaps for typical traps: preposition, article, ser/estar, pronoun, person
const SWAPS = { de: ['a', 'en'], a: ['en', 'de'], en: ['a', 'de'], por: ['para'], para: ['por'], con: ['sin', 'de'], sin: ['con'],
  el: ['la'], la: ['el'], los: ['las'], las: ['los'], un: ['una'], una: ['un'], del: ['de'], al: ['a'],
  lo: ['le'], le: ['lo'], les: ['los'], se: ['te'], me: ['te'], te: ['me'], mi: ['me'],
  es: ['está'], está: ['es'], son: ['están'], están: ['son'], estoy: ['soy'], soy: ['estoy'], hay: ['ahí'],
  tiene: ['tienes'], tengo: ['tiene'], va: ['vas'], voy: ['va'], hace: ['haces'], da: ['das'], dé: ['da'],
  que: ['qué'], qué: ['que'], muy: ['mucho'], mucho: ['muy'], nada: ['nadie'], nadie: ['nada'] };
const SPELL_KNOWN = { cocodrilo: 'crocodilo', armadillo: 'armadiyo', mantequilla: 'mantequila', elefante: 'elephante', guitarra: 'gitarra', botella: 'botela', toalla: 'toala', pollo: 'poyo', llave: 'yave', lluvia: 'yuvia', calle: 'caye', caballo: 'cabayo', relámpago: 'relampago', hipopótamo: 'hipopotamo' };
function spellingVariants(w) {
  const src = String(w || '');
  const low = src.toLowerCase();
  if (low.length < 4) return [];
  const out = [];
  const keepCase = x => src[0] === src[0].toUpperCase() ? x.charAt(0).toUpperCase() + x.slice(1) : x;
  const add = x => { if (x && x !== low && !out.includes(x)) out.push(keepCase(x)); };
  if (SPELL_KNOWN[low]) add(SPELL_KNOWN[low]);
  if (low.includes('ll')) { add(low.replace('ll', 'l')); add(low.replace('ll', 'y')); }
  if (low.includes('rr')) add(low.replace('rr', 'r'));
  if (low.includes('qu')) add(low.replace('qu', 'k'));
  return out;
}
const NEAR_STOP = { der:1,die:1,das:1,den:1,dem:1,des:1,ein:1,eine:1,einen:1,einem:1,einer:1,
  el:1,la:1,los:1,las:1,un:1,una:1,de:1,del:1,al:1,von:1,im:1,in:1,am:1,zu:1,zum:1,zur:1,
  und:1,oder:1,mein:1,meine:1,meiner:1,meinem:1,meinen:1,meines:1,ihr:1,ihre:1,sein:1,seine:1,
  the:1,and:1,mit:1,für:1,auf:1,aus:1,nach:1,bei:1,ist:1,sind:1 };
function editDist(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0]; dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const tmp = dp[i];
      dp[i] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
      prev = tmp;
    }
  }
  return dp[m];
}
// "Knapp daneben" only for a spelling trap or a very close form, never just because a pick is in mc.near
function isGenuineNear(correct, pick, card) {
  const a = norm(correct), b = norm(pick);
  if (!a || !b || a === b) return false;
  const compact = s => s.replace(/[^a-z0-9áéíóúüñäöüß]/g, '');
  const ta = compact(a), tb = compact(b);
  const toks = s => s.split(/\s+/).filter(Boolean);
  for (const w of toks(a)) {
    if (spellingVariants(w).some(v => toks(b).map(norm).includes(norm(v)) || norm(v) === b)) return true;
  }
  if (ta.length >= 4 && tb.length >= 4 && Math.abs(ta.length - tb.length) <= 2 && editDist(ta, tb) <= 2) return true;
  const content = s => toks(s).map(norm).filter(t => t.length >= 4 && !NEAR_STOP[t]);
  const A = content(a), B = content(b);
  for (const x of A) for (const y of B) {
    if (x === y && x.length >= 5) return true;
    if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) return true;
  }
  // Konjugation: the declared near is a competing tense of the same verb
  if (card && (card.kind === 'konjugation' || card.verb)) {
    const n = card.mc && card.mc.de_es && card.mc.de_es.near;
    if (n && norm(n) === b) return true;
  }
  return false;
}

// v1.12.15: the sentence follows the level. Early reviews (Neu, steps 1-2) use the short sentences of the card;
// from step 3 on (or step 2 on a hard card, rank 4-5) the builder takes the long B: sentences (6-10 tiles),
// or - if a card has none - the sentence with the longest build target.
function builderSentences(card) { return [card.anchor].concat(card.alts || [], card.build || []); }
function builderLevel(card, stage) { return (stage || 1) + ((card.rank || 3) >= 4 ? 1 : 0); }
function builderSentence(card, p, stage) {
  const base = [card.anchor].concat(card.alts || []);
  const len = x => builderParts(x).words.length;
  const fit = base.filter(x => len(x) <= 12);
  const short = fit.length ? fit : [base.slice().sort((a, b) => len(a) - len(b))[0]];
  const r = (p && p.r) || 0;
  if (builderLevel(card, stage) <= 2) return short[r % short.length];
  if (card.build && card.build.length) return card.build[r % card.build.length];
  const mx = Math.max.apply(null, short.map(len));
  const longest = short.filter(x => len(x) === mx);
  return longest[r % longest.length];
}
// v1.12.13: the highlighted part of the sentence is exactly what has to be built.
// Everything outside the highlight is shown as fixed text (normal spelling) around the tile slot.
const TILE_PUNCT = /[¡!¿?.,;:()«»"“”„…–—]/g;
function tileKey(w) { return String(w).toLowerCase().replace(TILE_PUNCT, '').normalize('NFC'); }
function builderParts(sent) {
  const es = String(sent.es);
  const a = es.indexOf('[['), b = es.lastIndexOf(']]');
  let pre = es.slice(0, a), tgt = es.slice(a + 2, b).replace(/\[\[|\]\]/g, ''), post = es.slice(b + 2);
  // opening ¿ / ¡ directly before the highlight belong to the slot's bracket
  const m = pre.match(/[¿¡]\s*$/);
  let open = '';
  if (m) { open = m[0].trim(); pre = pre.slice(0, m.index); }
  else { const m2 = tgt.match(/^\s*[¿¡]/); if (m2) { open = m2[0].trim(); tgt = tgt.slice(m2[0].length); } }
  // closing ? / ! directly after the highlight (or at the end of it)
  let close = '';
  const m3 = post.match(/^\s*[?!]/);
  if (m3) { close = m3[0].trim(); post = post.slice(m3[0].length); }
  else { const m4 = tgt.match(/[?!]\s*$/); if (m4) { close = m4[0].trim(); tgt = tgt.slice(0, m4.index); } }
  const clean = s => s.replace(/[«»"“”„.,;:]/g, '');   // quotes, commas and periods appear only in the solution
  const words = tgt.split(/\s+/).map(tileKey).filter(Boolean);
  return { pre: clean(pre), post: clean(post), open, close, words, target: tgt };
}
// v1.12.15: accepted versions of the built part. sent.v lists variants (replacement text of the highlight).
function withTarget(sent, tgt) {
  const es = String(sent.es), a = es.indexOf('[['), b = es.lastIndexOf(']]');
  return { es: es.slice(0, a) + '[[' + tgt + ']]' + es.slice(b + 2) };
}
function plainSentence(sent) { return String(sent.es).replace(/\[\[|\]\]/g, ''); }
function builderAccepted(sent) {
  const out = [{ words: builderParts(sent).words, text: null }];
  (sent.v || []).forEach(v => {
    const w = builderParts(withTarget(sent, v)).words;
    if (w.length && !out.some(o => o.words.length === w.length && o.words.every((x, i) => x === w[i]))) out.push({ words: w, text: v });
  });
  return out;
}
// Damerau-style distance on tiles: wrong, missing, extra tile or one adjacent swap each count 1
function tokDist(a, b) {
  const n = a.length, m = b.length, d = [];
  for (let i = 0; i <= n; i++) { d.push([i]); }
  for (let j = 1; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[n][m];
}
// where is the one difference (distance 1)? kind: swap | wrong | extra | missing
function nearSpot(a, t) {
  if (a.length === t.length) {
    let i = 0; while (i < a.length && a[i] === t[i]) i++;
    if (i + 1 < a.length && a[i] === t[i + 1] && a[i + 1] === t[i] && a.slice(i + 2).join(' ') === t.slice(i + 2).join(' ')) return { spot: 'swap', marks: [i, i + 1], gap: -1 };
    return { spot: 'wrong', marks: [i], gap: -1 };
  }
  if (a.length > t.length) { let i = 0; while (i < t.length && a[i] === t[i]) i++; return { spot: 'extra', marks: [i], gap: -1 }; }
  let i = 0; while (i < a.length && a[i] === t[i]) i++;
  return { spot: 'missing', marks: [], gap: i, word: t[i] };
}
const NEAR_MIN_TILES = 3;   // a 1- or 2-tile target has no "almost": one wrong tile there is simply wrong
function builderJudge(builtTokens, sent) {
  const a = builtTokens.map(tileKey).filter(Boolean);
  let best = null;
  builderAccepted(sent).forEach(v => {
    const dist = tokDist(a, v.words);
    if (!best || dist < best.dist) best = { dist, v };
  });
  const t = best.v.words, via = best.v.text;
  if (best.dist === 0) return { kind: 'correct', dist: 0, via, built: a };
  if (best.dist === 1 && t.length >= NEAR_MIN_TILES) return Object.assign({ kind: 'almost', dist: 1, via, built: a }, nearSpot(a, t));
  return { kind: 'wrong', dist: best.dist, via, built: a };
}
function builtLineHTML(tokens, J) {
  const marks = J && J.marks || [], gap = J && J.gap != null ? J.gap : -1;
  let h = '';
  const gapEl = '<span class="tile gap" aria-label="hier fehlt ein Wort"></span>';
  tokens.forEach((t, i) => { if (i === gap) h += gapEl; h += `<span class="tile in${marks.includes(i) ? ' off' : ''}">${esc(t)}</span>`; });
  if (gap === tokens.length) h += gapEl;
  return h;
}
const NEAR_HINT = { swap: 'Diese zwei Wörter sind vertauscht', wrong: 'Dieses Wort passt nicht', extra: 'Dieses Wort ist zu viel', missing: 'Hier fehlt ein Wort' };
function builderTiles(card, sent) {
  const parts = builderParts(sent);
  const words = parts.words;
  // every accepted version has to be buildable: the bank holds the most copies of each word any version needs
  const need = words.slice();
  builderAccepted(sent).slice(1).forEach(v => {
    const have = {}; need.forEach(w => have[w] = (have[w] || 0) + 1);
    const cnt = {}; v.words.forEach(w => { cnt[w] = (cnt[w] || 0) + 1; });
    Object.keys(cnt).forEach(w => { for (let k = have[w] || 0; k < cnt[w]; k++) need.push(w); });
  });
  const inTarget = new Set(need);
  // no trap tile that merely repeats a word already shown as fixed context around the slot
  const inContext = new Set((parts.pre + ' ' + parts.post).split(/\s+/).map(tileKey).filter(Boolean));
  const extra = [];
  const add = w => { const b = tileKey(w); if (b && b.length < 16 && !inTarget.has(b) && !inContext.has(b) && !extra.some(x => tileKey(x) === b)) extra.push(b); };
  const mc = card.mc && card.mc.de_es;
  // Extra tiles come only from the highlighted Wendung, never from the rest of the sentence.
  if (mc) plain(mc.near).split(/\s+/).forEach(add);
  words.forEach(w => spellingVariants(w).forEach(add));
  const skipSwap = { el: 1, la: 1, los: 1, las: 1, un: 1, una: 1, del: 1, al: 1 };
  words.forEach(w => (SWAPS[w] || []).forEach(x => { if (!skipSwap[w]) add(x); }));
  if (mc) {
    for (const o of [mc.wrong, mc.wrong2]) {
      for (const w of plain(o).split(/\s+/)) {
        if (extra.length >= 2) break;
        add(w);
      }
    }
  }
  const distract = extra.slice(0, 4);
  return { words, need, distract, parts, tiles: shuffle(need.map(t => ({ t, d: false })).concat(distract.map(t => ({ t, d: true })))) };
}
// normalized comparison: lowercase, no punctuation, same order; which tile copy was used does not matter
function builderMatches(builtTokens, targetTokens) {
  const a = builtTokens.map(tileKey).filter(Boolean), b = targetTokens.map(tileKey).filter(Boolean);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
function builderAlsoHTML(sent, J) {
  return J && J.via ? `<div class="also-ok">Auch richtig: <b>${esc(plainSentence(withTarget(sent, J.via)))}</b></div>` : '';
}
function builderAnswerHTML(card, sent, J) {
  const hint = J && J.kind === 'almost' ? `<div class="near-hint">${NEAR_HINT[J.spot] || ''}</div>` : '';
  return hint + esHTML(sent.es, 'tr') + builderAlsoHTML(sent, J) +
    (card ? `<div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>` + sibHTML(card) : '');
}
function renderBuilder(card, item, stage) {
  curCard = card;
  const p = prog(card.id, item.side);
  const sent = builderSentence(card, p, stage);
  curReport = () => ({ card, item, sent, dir: 'de_es', stage, isNew: false, mode: 'builder' });
  const { tiles, parts } = builderTiles(card, sent);
  const area = $('cardArea');
  const fixed = (s, cls) => s && s.trim() ? `<span class="bfixed ${cls}">${esc(s.trim())}</span>` : '';
  const br = (s, cls) => s ? `<span class="bbracket ${cls}">${esc(s)}</span>` : '';
  area.innerHTML = `<div class="card build">${topHTML(stage, false)}${VERDICT_SLOT}
    <div class="hero"><div class="sentence de">${hl(sent.de)}</div></div>
    <div class="build-line" aria-label="Dein Satz">${fixed(parts.pre, 'pre')}${br(parts.open, 'open')}<span class="bslot"></span>${br(parts.close, 'close')}${fixed(parts.post, 'post')}</div>
    <div class="answer" hidden></div>${(state.meta.builds || 0) < 3 ? '<div class="flip-hint">Wörter antippen, in der richtigen Reihenfolge</div>' : ''}</div>
    <div class="bank">${tiles.map((x, i) => `<button class="tile" data-i="${i}">${esc(x.t)}</button>`).join('')}</div>
    <div class="actions"><button class="act-check" disabled>Prüfen</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent);
  armReveal(area, card, item);
  const line = root.querySelector('.build-line'), slot = line.querySelector('.bslot'), bank = area.querySelector('.bank');
  const check = area.querySelector('.act-check');
  const picked = [];   // tile indices in order
  const paint = () => {
    slot.innerHTML = picked.map(i => `<button class="tile in" data-j="${i}">${esc(tiles[i].t)}</button>`).join('');
    bank.querySelectorAll('.tile').forEach(b => b.classList.toggle('used', picked.includes(+b.dataset.i)));
    check.disabled = !picked.length;
  };
  let done = false, adds = 0, removes = 0;
  bank.onclick = ev => { const b = ev.target.closest('.tile'); if (done || !b || b.classList.contains('used')) return; picked.push(+b.dataset.i); adds++; paint(); };
  slot.onclick = ev => { const b = ev.target.closest('.tile'); if (done || !b) return; picked.splice(picked.indexOf(+b.dataset.j), 1); removes++; paint(); };
  check.onclick = () => {
    if (done) return; done = true;
    state.meta.builds = (state.meta.builds || 0) + 1;
    const h = root.querySelector('.flip-hint'); if (h) h.remove();
    const builtTokens = picked.map(i => tiles[i].t);
    const built = builtTokens.join(' ');
    const J = builderJudge(builtTokens, sent);
    const correct = J.kind === 'correct', almost = J.kind === 'almost', ok = correct || almost;
    const st = session.stats;
    if (ok) { st.right++; if (almost) st.almost = (st.almost || 0) + 1; session.doneOk[unitKey(item)] = 1; } else st.wrong++;
    // "Fast richtig!" passes (step up, streak, round) but comes back sooner: half the interval of a clean answer
    if (item.kind === 'review') { rate(card.id, item.side, ok, 'clueless', almost ? { factor: 0.5, why: 'almost' } : null); if (!ok) requeue(item, 0, 'practice'); }
    else if (!ok) requeue(item, 0, 'practice');
    const verdict = correct ? 'correct' : almost ? 'almost' : 'wrong';
    noteAnswer({ item, pos: session.pos, dir: 'de_es', stage, isNew: false, sent, mode: 'builder',
      verdict, pick: built, correctText: parts.words.join(' '), builtTokens, judge: J,
      q: { tiles: tiles.map(x => x.t), picked: picked.slice() } });
    logEvent('answer', {
      id: card.id, dir: 'DE→ES', cardType: 'Wendung',
      stage: STAGE_NAMES[stageOf(stage)] || 'Festigen',
      theme: themeLabel(card), kind: item.kind || '',
      chosen: built, correct: parts.words.join(' '), ok, near: almost, verdict,
      variant: J.via || '', tiles: parts.words.length,
      ms: answerMs(), mode: 'builder', attempts: 1, adds, removes
    });
    root.querySelector('.verdict').innerHTML = verdictHTML(verdict);
    line.classList.add(correct ? 'good' : almost ? 'almost' : 'bad');
    if (almost) slot.innerHTML = builtLineHTML(builtTokens, J);
    bank.remove();
    const ans = root.querySelector('.answer');
    ans.innerHTML = builderAnswerHTML(card, sent, J);
    ans.hidden = false;
    fitKonjAnswer(root);
    bindCard(root, card, sent);
    check.textContent = 'Weiter'; check.className = 'act-next'; check.disabled = false;
    check.onclick = advance;
  };
}

// --- Synonyme finden (v1.12.16): a German expression on top, 4-6 Spanish tiles, 1-3 fit ---
const synKey = t => String(t).toLowerCase().trim();
function synJudge(picked, fit) {
  const f = new Set(fit.map(synKey)), p = new Set(picked.map(synKey));
  const missed = [...f].filter(x => !p.has(x)), extra = [...p].filter(x => !f.has(x));
  const dist = missed.length + extra.length;
  return { kind: dist === 0 ? 'correct' : dist === 1 ? 'almost' : 'wrong', missed, extra, dist };
}
function synTiles(card) {
  const y = card.syn;
  return shuffle(y.fit.map(f => ({ t: f.t, k: synKey(f.t), fit: true })).concat(y.wrong.map(w => ({ t: w, k: synKey(w), fit: false }))));
}
function synAnswerHTML(card, J, pickedKeys) {
  const y = card.syn, pk = new Set(pickedKeys);
  const hint = J.kind === 'almost' ? `<div class="near-hint">${J.missed.length ? 'Eins fehlt noch' : 'Eins ist zu viel'}</div>` : '';
  const rows = y.fit.map(f => `<div class="syn-row ${pk.has(synKey(f.t)) ? 'ok' : 'miss'}"><b>${esc(f.t)}</b><span>${esc(f.tag)}</span></div>`).join('') +
    y.wrong.filter(w => pk.has(synKey(w))).map(w => `<div class="syn-row bad"><s>${esc(w)}</s><span>passt nicht</span></div>`).join('');
  return hint + `<div class="syn-res">${rows}</div>`;
}
function renderSyn(card, item, stage) {
  curCard = card;
  const sent = card.anchor, isNew = item.kind === 'new';
  curReport = () => ({ card, item, sent, dir: 'de_es', stage, isNew, mode: 'syn' });
  const tiles = synTiles(card), area = $('cardArea');
  area.innerHTML = `<div class="card syn">${topHTML(stage, isNew)}${VERDICT_SLOT}
    <div class="hero"><div class="sentence">${hl('[[' + card.syn.prompt + ']]')}</div><div class="syn-hint">Tippe alles an, was passt (1–3)</div></div>
    <div class="answer" hidden></div></div>
    <div class="opts syn-opts">${tiles.map((x, i) => `<button class="opt syn-tile" data-i="${i}" aria-pressed="false">${esc(x.t.toLowerCase())}</button>`).join('')}</div>
    <div class="actions"><button class="act-check" disabled>Prüfen</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent);
  const picked = new Set();
  const check = area.querySelector('.act-check'), grid = area.querySelector('.syn-opts');
  let done = false, toggles = 0;
  grid.onclick = ev => {
    const b = ev.target.closest('.syn-tile'); if (done || !b) return;
    const i = +b.dataset.i; toggles++;
    if (picked.has(i)) picked.delete(i); else picked.add(i);
    b.classList.toggle('on', picked.has(i)); b.setAttribute('aria-pressed', picked.has(i) ? 'true' : 'false');
    check.disabled = !picked.size;
  };
  check.onclick = () => {
    if (done) return; done = true;
    const pickedKeys = [...picked].map(i => tiles[i].k);
    const J = synJudge(pickedKeys, card.syn.fit.map(f => f.t));
    const correct = J.kind === 'correct', almost = J.kind === 'almost', ok = correct || almost;
    onMCResult(card, item, ok, ok ? 'correct' : 'wrong', almost ? { factor: 0.5, why: 'almost' } : null);
    const verdict = correct ? 'correct' : almost ? 'almost' : 'wrong';
    const html = synAnswerHTML(card, J, pickedKeys);
    noteAnswer({ item, pos: session.pos, dir: 'de_es', stage, isNew, sent, mode: 'syn', verdict,
      pick: pickedKeys.join(' | '), correctText: card.syn.fit.map(f => f.t).join(' | '), synHTML: html,
      q: { tiles: tiles.map(x => ({ t: x.t, fit: !!x.fit })), picked: [...picked] } });
    logEvent('answer', {
      id: card.id, dir: 'DE→ES', cardType: 'Synonyme',
      stage: isNew ? 'Neu' : (STAGE_NAMES[stageOf(stage)] || 'Neu'),
      theme: themeLabel(card), kind: item.kind || '',
      chosen: pickedKeys.join(' | '), correct: card.syn.fit.map(f => f.t).join(' | '), ok, near: almost, verdict,
      missed: J.missed.length, extra: J.extra.length, tiles: tiles.length,
      ms: answerMs(), order: tiles.map(x => x.t), mode: 'syn', toggles
    });
    root.querySelector('.verdict').innerHTML = verdictHTML(verdict);
    grid.remove();
    const ans = root.querySelector('.answer');
    ans.innerHTML = html; ans.hidden = false;
    check.textContent = 'Weiter'; check.className = 'act-next'; check.disabled = false;
    check.onclick = advance;
  };
}

// --- flip card ---
function renderFlip(card, item, dir, stage) {
  curCard = card;
  const p = prog(card.id, item.side);
  const sent = sentenceFor(card, stage, p);
  const area = $('cardArea');
  const front = dir === 'es_de' ? esHTML(sent.es)
    : `<div class="sentence">${hl(sent.de)}</div>`;
  const showHint = (state.meta.flips || 0) < 5;
  area.innerHTML = `<div class="card flip">${topHTML(stage, false)}${VERDICT_SLOT}
    <div class="swipe-label yes">GEWUSST</div><div class="swipe-label no">NOCHMAL</div>
    <div class="hero">${front}</div>
    <div class="answer" hidden></div>
    ${showHint ? '<div class="flip-hint">Tippen zum Umdrehen</div>' : ''}</div>
    <div class="actions"><button class="act-no">Nochmal</button><button class="act-yes">Gewusst</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent);
  let flipped = false;
  curReport = () => ({ card, item, sent, dir, stage, isNew: false, mode: 'flip', view: flipped ? 'answer' : 'question' });
  const flip = () => {
    if (flipped) return; flipped = true;
    state.meta.flips = (state.meta.flips || 0) + 1; saveState();
    const ans = root.querySelector('.answer');
    ans.innerHTML = (dir === 'es_de' ? `<div class="sentence tr">${hl(sent.de)}</div>` : esHTML(sent.es, 'tr')) + explainHTML(card, sent);
    ans.hidden = false;
    fitKonjAnswer(root);
    bindCard(ans, card, sent);
    const h = root.querySelector('.flip-hint'); if (h) h.remove();
  };
  let done = false;
  const decide = knew => {
    if (done) return; done = true;
    const st = session.stats;
    if (knew) { st.right++; session.doneOk[unitKey(item)] = 1; } else st.wrong++;
    if (item.kind === 'practice') { if (!knew) requeue(item, 0, 'practice'); }
    else { rate(card.id, item.side, knew, 'clueless'); if (!knew) requeue(item, 0, 'practice'); }
    noteAnswer({ item, pos: session.pos, dir, stage, isNew: false, sent, mode: 'flip',
      verdict: knew ? 'correct' : 'wrong', pick: knew ? 'Gewusst' : 'Nochmal', correctText: dir === 'es_de' ? plain(sent.de) : plain(sent.es),
      q: { knew } });
    logEvent('answer', {
      id: card.id, dir: dirLabel(item.side), cardType: typeLabel(card),
      stage: STAGE_NAMES[stageOf(stage)] || 'Sitzt',
      theme: themeLabel(card), kind: item.kind || '',
      chosen: knew ? 'Gewusst' : 'Nochmal', correct: 'Gewusst', ok: knew, near: false,
      ms: answerMs(), mode: 'flip'
    });
    root.style.transition = 'transform .25s ease-out, opacity .25s';
    root.style.transform = `translateX(${knew ? 120 : -120}%) rotate(${knew ? 12 : -12}deg)`;
    root.style.opacity = '0';
    const seq = renderSeq;
    const sid = session && session.sid;
    const pos = session && session.pos;
    setTimeout(() => {
      if (seq !== renderSeq || !session || session.sid !== sid || session.pos !== pos) return;
      advance();
    }, 230);
  };
  area.querySelector('.act-yes').onclick = () => decide(true);
  area.querySelector('.act-no').onclick = () => decide(false);
  attachSwipe(root, { onTap: flip, onLeft: () => decide(false), onRight: () => decide(true) });
}
function attachSwipe(el, h) {
  let x0 = 0, y0 = 0, dx = 0, dy = 0, active = false, moved = false, id = null;
  const yes = el.querySelector('.swipe-label.yes'), no = el.querySelector('.swipe-label.no');
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    active = true; moved = false; id = e.pointerId; x0 = e.clientX; y0 = e.clientY; dx = dy = 0;
    el.style.transition = 'none';
  });
  el.addEventListener('pointermove', e => {
    if (!active || e.pointerId !== id) return;
    dx = e.clientX - x0; dy = e.clientY - y0;
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
      moved = true;
      try { el.setPointerCapture(id); } catch (_) {}
      el.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`;
      yes.style.opacity = Math.max(0, Math.min(1, dx / 90));
      no.style.opacity = Math.max(0, Math.min(1, -dx / 90));
    }
  });
  const end = e => {
    if (!active || e.pointerId !== id) return;
    active = false;
    if (moved && Math.abs(dx) > 90) { dx > 0 ? h.onRight() : h.onLeft(); return; }
    el.style.transition = 'transform .2s'; el.style.transform = ''; yes.style.opacity = no.style.opacity = 0;
    if (!moved && Math.abs(dy) < 10 && e.type === 'pointerup') h.onTap();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.style.touchAction = 'pan-y';
}

// ---------- placement mode (Schnell einstufen) ----------
function startPlacement() {
  // placement asks the passive side (Verstehen) only; the active side stays in learning
  const list = newUnits().filter(u => u.side === 'p' && !prog(u.id, 'p')?.q).slice(0, 40);
  if (!list.length) { toast('Keine unbekannten Karten mehr zum Einstufen'); return; }
  session = { type: 'place', sid: newSid(), t0: Date.now(), loggedEnd: false, placement: true, queue: list.map(u => ({ id: u.id, side: 'p', kind: 'place' })), pos: 0, total: list.length, shows: {}, repeats: {}, doneOk: {},
    stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0, learn: 0 } };
  logEvent('session_start', { mode: 'place', theme: 'Einstufen', queue: list.length, mix: { Neu: list.length, Festigen: 0, Sitzt: 0 } });
  show('session'); nextPlace();
}
function nextPlace() {
  if (session.pos >= session.queue.length) {
    const s = session.stats;
    endSession('finished');
    $('doneEmoji').textContent = '⚡'; $('doneTitle').textContent = 'Eingestuft'; $('doneReview').hidden = true;
    $('doneText').textContent = `${s.retired} aussortiert · ${s.learn} zum Lernen`;
    session = null; show('done'); return;
  }
  updateProgress();
  const item = session.queue[session.pos], card = byId[item.id];
  curCard = card;
  curReport = () => ({ card, item, sent: card.anchor, dir: 'es_de', stage: null, isNew: true, mode: 'place' });
  session.shownAt = Date.now();
  logEvent('card_shown', { id: card.id, dir: 'ES→DE', cardType: typeLabel(card), stage: 'Neu', theme: themeLabel(card), kind: 'place' });
  const area = $('cardArea');
  area.innerHTML = `<div class="card place">${topHTML(null)}${VERDICT_SLOT}
    <div class="swipe-label yes">KENN ICH</div><div class="swipe-label no">LERNEN</div>
    <div class="hero">${esHTML(card.anchor.es)}
    <div class="place-de">${hl(card.anchor.de)}</div></div>
    <div class="flip-hint">← lernen · kenn ich →</div></div>
    <div class="actions place"><button class="act-no" data-p="learn">Lernen</button><button class="act-yes" data-p="retire">Kenn ich</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, card.anchor);
  const decide = what => {
    logEvent('answer', {
      id: card.id, dir: 'ES→DE', cardType: typeLabel(card), stage: 'Neu', theme: themeLabel(card), kind: 'place',
      chosen: what === 'retire' ? 'Kenn ich' : 'Lernen',
      ok: null, near: false, ms: answerMs(), mode: 'place'
    });
    const s = session.stats;
    if (what === 'retire') { retire(card.id, 'p'); s.retired++; }
    else { ensure(card.id, 'p').q = 1; saveState(); s.learn++; }
    session.pos++; nextPlace();
  };
  area.querySelectorAll('[data-p]').forEach(b => b.onclick = () => decide(b.dataset.p));
  attachSwipe(root, { onTap: () => {}, onLeft: () => decide('learn'), onRight: () => decide('retire') });
}

// ---------- backup ----------
async function exportProgress() {
  const data = JSON.stringify({ app: 'calichino', version: APP_VERSION, exported: new Date().toISOString(), state }, null, 1);
  const name = 'calichino-sicherung-' + new Date().toISOString().slice(0, 10) + '.json';
  try {
    const file = new File([data], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Calichino Sicherung' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  toast('Sicherung gespeichert');
}
function importProgress(file) {
  const r = new FileReader();
  r.onload = () => {
    try {
      const obj = JSON.parse(r.result);
      if (obj.app !== 'calichino' || !obj.state || !obj.state.cards) throw new Error('format');
      if (!confirm('Aktuellen Fortschritt durch die Sicherung ersetzen?')) return;
      const s = migrate(obj.state);
      if (!s) throw new Error('version');
      state = normalizeState(s);
      saveState(); renderHome(); toast('Sicherung geladen ✓');
    } catch (e) { toast('Das ist keine gültige Calichino-Sicherung'); }
  };
  r.readAsText(file);
}

// ---------- v1.12.19: Modi – Subjuntivo, Signalwörter, Imperativo, Condicional, Im Wechsel ----------
const MODOS = [
  { id: 'subjuntivo', emoji: '💭', title: 'Subjuntivo', sub: 'Wunsch, Zweifel: que vengas' },
  { id: 'signal', emoji: '🔎', title: 'Signalwörter Subjuntivo', sub: 'Braucht der Satz Subjuntivo?' },
  { id: 'imperativo', emoji: '👉', title: 'Imperativo', sub: 'Befehl: ¡ven! – ¡no vengas!' },
  { id: 'condicional', emoji: '🌤️', title: 'Condicional', sub: 'würde, hätte: vendría' },
  { id: 'wechsel', emoji: '🔀', title: 'Im Wechsel', sub: 'Alle drei gemischt' },
  { id: 'pronomen', emoji: '🧩', title: 'Objektpronomen', sub: 'lo, la, le · Stellung · se lo' },
  { id: 'ustedle', emoji: '🎩', title: 'Usted: le', sub: '¿Le ayudo? – höfliches le' }
];
const MODO_SINGLE = ['subjuntivo', 'imperativo', 'condicional'];
function modoInfo(m) { return MODOS.find(x => x.id === m) || null; }
function modoCards(m) {
  return cards.filter(c => c.modo === m && (kindOf(c) === 'signal' || (c.mc && c.mc.de_es))).sort((a, b) => (a.ord || 0) - (b.ord || 0));
}
function modoDue(m) {
  const t = today();
  return modoCards(m).filter(c => { const p = prog(c.id, 'a'); return p && p.s && !p.x && p.d <= t; }).map(c => ({ id: c.id, side: 'a' }));
}
function modoNew(m) { return modoCards(m).filter(c => isNew(c.id, 'a')).map(c => ({ id: c.id, side: 'a' })); }
// "Im Wechsel" is recommended once nothing is new any more in the three single packs (it is never locked)
function wechselReady() { return MODO_SINGLE.every(m => !modoNew(m).length); }
function introSeen(m) { return !!(state.meta.introSeen && state.meta.introSeen[m]); }
function startModoSession(m, skipIntro) {
  if (!skipIntro && !introSeen(m) && INTRO[m]) { openIntro(m, true); return; }
  const due = modoDue(m), nu = modoNew(m).slice(0, KONJ_PER_ROUND);
  if (!due.length && !nu.length) { toast('Alles gelernt ✓'); return; }
  const q = due.length ? due.map(u => ({ id: u.id, side: 'a', kind: 'review' })) : nu.map(u => ({ id: u.id, side: 'a', kind: 'new' }));
  beginSession(q, 'konj', { modo: m });
}
function modoStatus(m) {
  const d = modoDue(m).length, n = modoNew(m).length;
  if (d) return { txt: d + ' fällig', n: d };
  if (n) return { txt: n + ' neu', n };
  return { txt: 'alles gelernt ✓', n: 0 };
}
function renderModos() {
  const list = $('modoList');
  list.innerHTML = '';
  MODOS.forEach(x => {
    const st = modoStatus(x.id);
    const early = x.id === 'wechsel' && !wechselReady() ? 'Nach den drei Paketen' : x.id === 'ustedle' && modoNew('pronomen').length ? 'Nach „Objektpronomen“' : '';
    const row = document.createElement('div');
    row.className = 'modo-item';
    row.innerHTML = `<button class="modo-go" data-m="${x.id}"><span class="te">${x.emoji}</span><span class="tt"><span class="tr"><b>${esc(x.title)}</b>${early ? '' : `<small class="ms">${esc(st.txt)}</small>`}</span><small>${esc(x.sub)}</small>${early ? `<small class="ms">${esc(early)}</small>` : ''}</span></button>` +
      (INTRO[x.id] ? `<button class="modo-info" data-intro="${x.id}" aria-label="Einführung ${esc(x.title)}">Intro</button>` : '');
    row.querySelector('.modo-go').onclick = () => startModoSession(x.id);
    const ib = row.querySelector('.modo-info');
    if (ib) ib.onclick = () => openIntro(x.id, false);
    list.appendChild(row);
  });
}
// ---------- v1.12.19: Einführung (paged, no scrolling; shown automatically the first time a Modo pack opens) ----------
const ex = (es, de) => `<div class="ix"><div class="ix-es">${es}</div><div class="ix-de">${de}</div></div>`;
const INTRO = {
  subjuntivo: { title: 'Subjuntivo', pages: [
    { h: 'Wozu ist er da?', b: `<p>Der Subjuntivo ist eine eigene Verbform für alles, was <b>keine einfache Tatsache</b> ist: Wünsche, Gefühle, Zweifel, Zwecke und Dinge, die noch nicht passiert sind.</p><p>Im Deutschen gibt es dafür <b>keine echte Entsprechung</b>. Wir sagen einfach „dass du kommst“. Im Spanischen ändert sich das Verb:</p>` + ex('Sé que <b>vienes</b>.', 'Ich weiß, dass du kommst. (Tatsache)') + ex('Quiero que <b>vengas</b>.', 'Ich will, dass du kommst. (Wunsch)') },
    { h: 'Typische Auslöser', b: `<ul class="il"><li><b>quiero que</b> · <b>espero que</b></li><li><b>ojalá</b> (hoffentlich)</li><li><b>para que</b> (damit)</li><li><b>cuando</b> + Zukunft</li><li><b>es importante que</b></li><li><b>no creo que</b></li></ul><p class="im">Aber: <b>creo que</b>, <b>sé que</b> und <b>cuando</b> + Gewohnheit nehmen den normalen Indikativ.</p>` },
    { h: 'So bildest du ihn', b: `<p>Nimm die <b>yo-Form</b> des Präsens, streich das <b>-o</b> und tausch den Vokal:</p><ul class="il"><li>-ar → <b>-e</b>: hablo → <b>hable</b>, hables</li><li>-er/-ir → <b>-a</b>: como → <b>coma</b>, comas</li><li>tengo → <b>tenga</b> · hago → <b>haga</b></li></ul><p class="im">Ganz eigen: ser → <b>sea</b>, ir → <b>vaya</b>, estar → <b>esté</b>, saber → <b>sepa</b>, haber → <b>haya</b>, dar → <b>dé</b>.</p>` },
    { h: 'Beispiele', b: ex('Mi mamá quiere que yo <b>venga</b> el domingo.', 'Meine Mama will, dass ich am Sonntag komme.') + ex('Ojalá que no <b>llueva</b> en las fiestas.', 'Hoffentlich regnet es beim Fest nicht.') + ex('Avísame cuando <b>llegues</b>, pues.', 'Sag Bescheid, wenn du ankommst.') }
  ] },
  signal: { title: 'Signalwörter', pages: [
    { h: 'Diese Wörter rufen den Subjuntivo', b: `<ul class="il sg"><li><i>Wunsch</i> quiero que, espero que, te pido que</li><li><i>Gefühl</i> me alegra que, me da miedo que</li><li><i>Zweifel, Verneinung</i> no creo que, dudo que, es posible que</li><li><i>Zweck</i> para que, sin que</li><li><i>Zukunft</i> cuando, hasta que, antes de que</li><li><i>immer</i> ojalá</li></ul><p class="im">Kein Subjuntivo: creo que, sé que, es verdad que, cuando + Gewohnheit.</p>` },
    { h: 'So geht die Karte', b: `<p>Du siehst <b>vier Sätze</b>. Das Verb steht in Klammern, z. B. <span class="sig-gap">llegar</span>.</p><p>Tippe <b>jeden Satz</b> an, der den Subjuntivo braucht. Mal ist es einer, meist zwei, manchmal drei.</p><p>Danach siehst du bei jedem Satz das Signalwort und einen kurzen Grund.</p>` }
  ] },
  imperativo: { title: 'Imperativo', pages: [
    { h: 'Wozu ist er da?', b: `<p>Der Imperativ ist die <b>Befehls- und Bitteform</b>, wie im Deutschen „Komm!“, „Kommen Sie!“, „Kommt!“.</p><p>Im Alltag brauchst du drei Personen:</p><ul class="il"><li><b>tú</b> (du): ¡ven!</li><li><b>usted</b> (Sie): ¡venga!</li><li><b>ustedes</b> (ihr / Sie, mehrere): ¡vengan!</li></ul><p class="im">Mit <b>por favor</b> klingt jede Form freundlich.</p>` },
    { h: 'Bejaht', b: `<ul class="il"><li><b>tú</b> = er/sie-Form des Präsens: habla, come, escribe</li><li>Kurz und eigen: <b>ten, ven, pon, sal, haz, di, ve, sé</b></li><li><b>usted / ustedes</b> = Subjuntivo-Form: hable / hablen, venga / vengan</li></ul><p class="im">Pronomen hängen hinten dran: <b>dime</b>, <b>tráelo</b>, <b>siéntese</b>.</p>` },
    { h: 'Verneint', b: `<p>Verneint nimmst du <b>immer den Subjuntivo</b>:</p><ul class="il"><li>¡ven! → ¡no <b>vengas</b>!</li><li>¡come! → ¡no <b>comas</b>!</li><li>¡vete! → ¡no te <b>vayas</b>!</li></ul><p class="im">Pronomen stehen dann vorn: dímelo → no me lo <b>digas</b>.</p>` },
    { h: 'Beispiele', b: ex('¡<b>Pase</b> adelante, está en su casa!', 'Kommen Sie herein, fühlen Sie sich wie zu Hause!') + ex('Mija, <b>ven</b> a comer, que se enfría.', 'Kleine, komm essen, sonst wird es kalt.') + ex('No te <b>preocupes</b>, yo te llevo.', 'Mach dir keine Sorgen, ich bringe dich hin.') }
  ] },
  condicional: { title: 'Condicional', pages: [
    { h: 'Wozu ist er da?', b: `<p>Der Condicional ist der deutsche <b>Konjunktiv II</b>: würde, hätte, wäre, könnte.</p><ul class="il"><li><b>Gedachtes</b>: Si tuviera tiempo, <b>iría</b>.</li><li><b>Höfliche Bitte</b>: ¿<b>Podría</b> ayudarme?</li><li><b>Rat</b>: <b>Deberías</b> descansar.</li></ul>` },
    { h: 'So bildest du ihn', b: `<p>Ganzer <b>Infinitiv + -ía</b>:</p><ul class="il"><li>hablar → hablar<b>ía</b>, hablar<b>ías</b></li><li>comer → comer<b>ía</b> · vivir → vivir<b>ía</b></li></ul><p class="im">Eigene Stämme: <b>tendr-</b> (tener), <b>har-</b> (hacer), <b>dir-</b> (decir), <b>podr-</b>, <b>saldr-</b>, <b>pondr-</b>, <b>vendr-</b>, <b>querr-</b>, <b>sabr-</b>, <b>habr-</b>.</p>` },
    { h: 'Nicht verwechseln', b: `<ul class="il"><li><b>tendría</b> = hätte (Condicional)</li><li>tendré = werde haben (Futuro)</li><li>tenía = hatte (Imperfecto)</li></ul><p>Merke: Condicional hat <b>r + ía</b>. Das Futuro hat kein <b>í</b>, das Imperfecto kein <b>r</b>.</p>` },
    { h: 'Beispiele', b: ex('Si tuviera más tiempo, <b>aprendería</b> a bailar cumbia.', 'Wenn ich mehr Zeit hätte, würde ich Cumbia tanzen lernen.') + ex('Disculpe, ¿me <b>podría</b> decir dónde para el bus?', 'Entschuldigung, könnten Sie mir sagen, wo der Bus hält?') + ex('Yo que tú, no <b>saldría</b> con este aguacero.', 'An deiner Stelle würde ich bei dem Platzregen nicht rausgehen.') }
  ] },
  wechsel: { title: 'Im Wechsel', pages: [
    { h: 'Welche Form passt?', b: `<ul class="il wl"><li><i>Subjuntivo</i> Wunsch, Gefühl, Zweifel + que, ojalá, para que, cuando + Zukunft: que <b>vengas</b></li><li><i>Imperativo</i> direkte Aufforderung, oft mit ¡…!: ¡<b>ven</b>! – verneint: ¡no <b>vengas</b>!</li><li><i>Condicional</i> nur gedacht oder höflich, oft mit si + tuviera: <b>vendrías</b></li><li><i>Indikativ</i> einfache Tatsache: <b>vienes</b></li></ul><p class="im">Achte auf das Signal im Satz.</p>` }
  ] },
  pronomen: { title: 'Objektpronomen', pages: [
    { h: 'Wen? Wem?', b: `<p>Wie im Deutschen gibt es zwei Fälle:</p><ul class="il"><li><b>lo, la, los, las</b> = wen? (Akkusativ): <b>la</b> veo = ich sehe sie</li><li><b>le, les</b> = wem? (Dativ): <b>le</b> hablo = ich spreche mit ihr</li></ul><p class="im">Aber der Fall ist nicht immer derselbe wie im Deutschen. Das üben die Karten.</p>` },
    { h: 'Anders als im Deutschen', b: `<ul class="il"><li>ayudar: <b>la</b> ayudo (ihr helfen)</li><li>escuchar: <b>lo</b> escucho (ihm zuhören)</li><li>preguntar: <b>le</b> pregunto (ihn fragen)</li><li>pedir: <b>le</b> pido (ihn bitten)</li><li>gustar: <b>le</b> gusta (ihm gefällt)</li><li>llamar: <b>la</b> llamo (anrufen)</li></ul>` },
    { h: 'usted: le oder lo / la?', b: `<p><b>le</b> heißt auch <b>Ihnen</b>: le doy = ich gebe Ihnen.</p><p>Ist usted das <b>direkte Objekt</b>, nimmst du lo / la:</p><ul class="il"><li>Doña Rosa, me alegra <b>verla</b>.</li><li>Don Carlos, me alegra <b>verlo</b>.</li></ul>` },
    { h: 'Wohin mit dem Pronomen?', b: `<ul class="il"><li>vor dem Verb: <b>la</b> llamo</li><li>Verb + Infinitiv: beides: <b>la</b> puedo llamar · puedo llamar<b>la</b></li><li>nur Infinitiv: angehängt: antes de llamar<b>la</b></li><li>bejahter Imperativ: angehängt: dá<b>mela</b></li><li>verneint: davor: no <b>me lo</b> digas</li></ul>` },
    { h: 'se lo', b: `<p>le / les + lo / la / los / las wird zu <b>se</b>:</p><ul class="il"><li>le doy el libro → <b>se lo</b> doy</li><li>le mando la carta → <b>se la</b> mando</li><li>dile la verdad → di<b>sela</b></li></ul><p class="im">Nie „le lo“. Das se kann ihm, ihr, Ihnen oder ihnen heißen.</p>` },
    { h: 'Beispiele', b: ex('A mi abuela <b>la</b> visito cada semana.', 'Meine Oma besuche ich jede Woche.') + ex('A mi abuela <b>le</b> llevo sopa.', 'Meiner Oma bringe ich Suppe.') + ex('La sopa? Ahorita <b>se la</b> llevo.', 'Die Suppe? Gleich bringe ich sie ihr.') }
  ] },
  ustedle: { title: 'Usted: le', pages: [
    { h: 'Das höfliche le', b: `<p>Mit <b>usted</b> sagt man in Mittelamerika bei diesen Wendungen gern <b>le</b>:</p><ul class="il"><li>¿<b>Le</b> ayudo?</li><li>No <b>le</b> quiero molestar</li><li><b>Le</b> espero aquí · <b>Le</b> llamo mañana</li><li><b>Le</b> saludo · <b>Le</b> acompaño · <b>Le</b> atiendo</li></ul><p class="im">Auch lo / la ist richtig. le klingt höflicher.</p>` },
    { h: 'Beispiele', b: ex('Un momentito, señora, ya <b>le</b> atiendo.', 'Einen Moment, gnädige Frau, ich bin gleich für Sie da.') + ex('Perdone, no <b>le</b> quiero molestar.', 'Verzeihen Sie, ich will Sie nicht stören.') + ex('Don Beto, <b>le</b> llamo mañana.', 'Don Beto, ich rufe Sie morgen an.') }
  ] }
};
let introRun = null;
function openIntro(m, thenStart) {
  if (!INTRO[m]) return;
  introRun = { m, i: 0, thenStart: !!thenStart };
  logEvent('intro_open', { modo: m, auto: !!thenStart });
  show('intro'); renderIntro();
}
function renderIntro() {
  const r = introRun, it = INTRO[r.m], pg = it.pages[r.i], last = r.i === it.pages.length - 1;
  $('introTitle').textContent = 'Einführung · ' + it.title;
  $('introPage').innerHTML = `<h3>${esc(pg.h)}</h3><div class="ib">${pg.b}</div>`;
  $('introDots').innerHTML = it.pages.map((_, i) => `<i class="${i === r.i ? 'on' : ''}"></i>`).join('');
  $('introPrev').disabled = r.i === 0;
  $('introNext').textContent = last ? (r.thenStart ? 'Los geht’s' : 'Fertig') : 'Weiter';
}
function closeIntro(done) {
  const r = introRun; if (!r) return;
  state.meta.introSeen = state.meta.introSeen || {};
  state.meta.introSeen[r.m] = today(); saveState();
  logEvent('intro_close', { modo: r.m, page: r.i + 1, of: INTRO[r.m].pages.length, done: !!done });
  introRun = null;
  if (done && r.thenStart) { startModoSession(r.m, true); return; }
  renderModos(); show('modos');
}
function introStep(d) {
  const r = introRun; if (!r) return;
  const n = INTRO[r.m].pages.length;
  if (r.i + d >= n) return closeIntro(true);
  r.i = Math.max(0, r.i + d); renderIntro();
}

// --- Signalwörter Subjuntivo (v1.12.19): 4 sentences, tap every one that needs the Subjuntivo ---
function sigJudge(items, picked) {
  const wrong = items.map((x, i) => i).filter(i => !!items[i].subj !== picked.has(i));
  return { kind: wrong.length === 0 ? 'correct' : wrong.length === 1 ? 'almost' : 'wrong', wrong };
}
function sigGapHTML(x) { return esc(x.es).replace(/\[\[(.+?)\]\]/, `<span class="sig-gap">${esc(x.inf)}</span>`); }
function sigAnswerHTML(card, order, picked) {
  const items = card.sig.items;
  return `<div class="sig-res">` + order.map(i => {
    const x = items[i], right = !!x.subj === picked.has(i);
    return `<div class="sig-row ${right ? 'ok' : 'bad'}"><div class="sig-s">${hl(x.es)}</div>` +
      `<div class="sig-why"><b>${esc(x.trigger)}</b> → <span class="${x.subj ? 'sj' : 'ind'}">${x.subj ? 'Subjuntivo' : 'kein Subjuntivo'}</span> · ${esc(x.why)}</div></div>`;
  }).join('') + `</div>`;
}
function renderSignal(card, item, stage) {
  curCard = card;
  const isNew = item.kind === 'new', items = card.sig.items, area = $('cardArea');
  const order = shuffle(items.map((_, i) => i));
  const sent = { es: plain(items[order[0]].es), de: '' };
  curReport = () => ({ card, item, sent, dir: 'de_es', stage, isNew, mode: 'sig' });
  area.innerHTML = `<div class="card sig">${topHTML(stage, isNew)}${VERDICT_SLOT}
    <div class="hero"><div class="sig-q">Welche Sätze brauchen den Subjuntivo?</div><div class="syn-hint">Tippe alle an, die ihn brauchen.</div></div>
    <div class="sig-opts">${order.map(i => `<button class="sig-item" data-i="${i}" aria-pressed="false">${sigGapHTML(items[i])}</button>`).join('')}</div>
    <div class="answer" hidden></div></div>
    <div class="actions"><button class="act-check" disabled>Prüfen</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent);
  const picked = new Set();
  const check = area.querySelector('.act-check'), grid = area.querySelector('.sig-opts');
  let done = false, toggles = 0;
  grid.onclick = ev => {
    const b = ev.target.closest('.sig-item'); if (done || !b) return;
    const i = +b.dataset.i; toggles++;
    if (picked.has(i)) picked.delete(i); else picked.add(i);
    b.classList.toggle('on', picked.has(i)); b.setAttribute('aria-pressed', picked.has(i) ? 'true' : 'false');
    check.disabled = !picked.size;
  };
  check.onclick = () => {
    if (done) return; done = true;
    const J = sigJudge(items, picked);
    const correct = J.kind === 'correct', almost = J.kind === 'almost', ok = correct || almost;
    onMCResult(card, item, ok, ok ? 'correct' : 'wrong', almost ? { factor: 0.5, why: 'almost' } : null);
    const verdict = correct ? 'correct' : almost ? 'almost' : 'wrong';
    const html = sigAnswerHTML(card, order, picked);
    const pickTxt = order.filter(i => picked.has(i)).map(i => plain(items[i].es)).join(' | ');
    const rightTxt = items.filter(x => x.subj).map(x => plain(x.es)).join(' | ');
    noteAnswer({ item, pos: session.pos, dir: 'de_es', stage, isNew, sent, mode: 'sig', verdict, pick: pickTxt, correctText: rightTxt, sigHTML: html,
      q: { order: order.slice(), picked: [...picked] } });
    logEvent('answer', {
      id: card.id, dir: 'DE→ES', cardType: 'Signalwörter',
      stage: isNew ? 'Neu' : (STAGE_NAMES[stageOf(stage)] || 'Neu'),
      theme: 'Signalwörter Subjuntivo', kind: item.kind || '',
      chosen: pickTxt, correct: rightTxt, ok, near: almost, verdict,
      wrongItems: J.wrong.length, ms: answerMs(), order: order.map(i => items[i].trigger), mode: 'sig', toggles
    });
    root.querySelector('.verdict').innerHTML = verdictHTML(verdict);
    grid.remove();
    root.querySelector('.hero').classList.add('small');
    const ans = root.querySelector('.answer');
    ans.innerHTML = html; ans.hidden = false;
    check.textContent = 'Weiter'; check.className = 'act-next'; check.disabled = false;
    check.onclick = advance;
  };
}

// ---------- wiring ----------
function wire() {
  $('startBtn').onclick = startNewSession;
  $('reviewBtn').onclick = startReviewSession;
  $('konjBtn').onclick = startKonjSession;
  $('modosBtn').onclick = () => { renderModos(); show('modos'); };
  $('introClose').onclick = () => closeIntro(false);
  $('introPrev').onclick = () => introStep(-1);
  $('introNext').onclick = () => introStep(1);
  $('doneReview').onclick = startReviewSession;
  $('placeBtn').onclick = startPlacement;
  $('themeBtn').onclick = () => { renderThemeList(themeOfDay()); show('themes'); };
  $('marksBtn').onclick = () => { renderMarks(); show('marks'); };
  $('moreBtn').onclick = () => { renderHome(); show('more'); };
  $('retiredBtn').onclick = () => { renderRetired(); show('retired'); };
  document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => { renderHome(); show(b.dataset.back || 'home'); });
  $('quitBtn').onclick = () => { endSession('quit'); session = null; renderHome(); show('home'); };
  $('backBtn').onclick = goBack;
  $('doneBtn').onclick = () => { renderHome(); show('home'); };
  $('newMinus').onclick = () => { state.settings.newPerDay = Math.max(5, state.settings.newPerDay - 5); saveState(); renderHome(); };
  $('newPlus').onclick = () => { state.settings.newPerDay = Math.min(100, state.settings.newPerDay + 5); saveState(); renderHome(); };
  $('slowToggle').onclick = () => { state.settings.slow = !state.settings.slow; saveState(); renderHome(); };
  $('autoUploadToggle').onclick = () => { upStore(UP_AUTO_KEY, autoUploadEnabled() ? '0' : '1'); renderHome(); };
  $('exportBtn').onclick = exportProgress;
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = e => { if (e.target.files[0]) importProgress(e.target.files[0]); e.target.value = ''; };
  $('logExportBtn').onclick = () => { exportLog(); };
  $('logClearBtn').onclick = () => {
    if (!confirm('Nutzungslog auf diesem Gerät löschen? Das lässt sich nicht rückgängig machen.')) return;
    logClearAll().then(() => { updateLogStats(); toast('Log gelöscht'); });
  };
  $('marksSend').onclick = sendMarks;
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then(reg => {
      window.__swRegistered = true;
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w && w.addEventListener('statechange', () => {
          if (w.state === 'activated' && navigator.serviceWorker.controller) toast('Update geladen – beim nächsten Start aktiv');
        });
      });
    }).catch(e => console.warn('SW', e));
  });
}

bootLog();
wire();
wireUpload();
loadData().then(() => {
  renderHome(); show('home');
  logEvent('app_open', { version: APP_VERSION, cards: cards.length });
  uploadLater('start');
})
  .catch(e => { console.error(e); $('footer').textContent = 'Daten konnten nicht geladen werden.'; });

// test hook
window.__calichino = { get state() { return state; }, get cards() { return cards; }, get session() { return session; }, today, marksText, migrate, newUnits, newSessionUnits, activeReady, introduce, rate, reviewedToday, streak, themeOfDay, get themes() { return themes; }, startNewSession, startReviewSession,
  startKonjSession, beginSession, reviewQueue, konjDue, konjNew, stageOf, setStage, builderTiles, builderParts, builderMatches, builderSentence, builderSentences, builderJudge, builderAccepted, tokDist, withTarget, builderLevel, NEAR_MIN_TILES, synJudge, synTiles, spellingVariants, INTERVAL, STEPS, dedupeQueue, goBack, goForward, isGenuineNear,
  upload: { run: maybeUploadLog, allowed: uploadAllowed, chunks: uploadChunks, entries: uploadEntries, body: uploadBody, deviceId: uploadDeviceId, state: _upload, url: UPLOAD_URL, appVersion: () => APP_VERSION, get mode() { return _logMode; } },
  report: { build: buildReport, queue: reportQueue, run: reportUploadRun, open: openReportSheet, url: REPORT_URL },
  log: { event: logEvent, all: logAll, clear: logClearAll, exportPayload: exportLogPayload, localISO, ready: () => _logReady.then(logWaitIdle) },
  MODOS, INTRO, modoCards, modoDue, modoNew, startModoSession, openIntro, sigJudge, wechselReady, konjAllCards, renderModos,
  uncover: () => { const a = $("cardArea"); if (a && a._uncover) a._uncover(); } };
})();
