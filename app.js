/* Calichino – offline Spanish trainer. Plain JS, no dependencies. */
(function () {
'use strict';

const APP_VERSION = '1.3.0';
const STORE_KEY = 'calichino.state.v1';
const DECKS = {
  verben:    { label: 'Verben' },
  wortschatz:{ label: 'Wortschatz' },
  caliche:   { label: 'Caliche & Idiome' },
  wendungen: { label: 'Wendungen' },
  themen:    { label: 'Themen' }
};
// each card has two sides, tracked separately: p = passiv (ES→DE, Verstehen), a = aktiv (DE→ES, Abrufen)
const SIDES = ['p', 'a'];
const SIDE_DIR = { p: 'es_de', a: 'de_es' };
const SIDE_LABEL = { p: 'Verstehen', a: 'Abrufen' };
// days until next review when a card ENTERS a stage
const INTERVAL = { 1: 1, 2: 3, 3: 7, 4: 14, 5: 30, 6: 90 };
const MASTERED_REPEAT = 180;      // stage 6 -> 6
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
    v: 2,
    // id -> { p: side, a: side }; side = {s:stage, d:dueDay, r:reps, l:lapses, nm:nearMiss, cl:clueless, x:retired(1), xd, seen:day, q:flagged}
    cards: {},
    // days: {dayNumber: {n: new session done, r: review done}}; streak counts days with n
    meta: { newDay: -1, newCount: 0, knownPacks: [], days: {}, best: 0, themePick: null },
    marks: [],  // "Wendung merken": [{id, es, de, term, t}] – independent of any rating
    settings: { newPerDay: 15, decks: Object.keys(DECKS), slow: false }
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
  return s.v === 2 ? s : null;
}
function loadState() {
  try {
    const s = migrate(JSON.parse(localStorage.getItem(STORE_KEY)));
    if (s) return normalizeState(s);
  } catch (e) {}
  return defaultState();
}
function normalizeState(s) {
  const d = defaultState();
  const st = { ...d, ...s, meta: { ...d.meta, ...s.meta }, settings: { ...d.settings, ...s.settings } };
  // decks added in a later release are switched on automatically
  const seen = st.meta.knownDecks || ['verben', 'wortschatz', 'caliche'];
  Object.keys(DECKS).forEach(k => { if (!seen.includes(k) && !st.settings.decks.includes(k)) st.settings.decks.push(k); });
  st.meta.knownDecks = Object.keys(DECKS);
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
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); window.scrollTo(0, 0); }
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
function prog(id, side) { const e = state.cards[id]; return e ? e[side] : undefined; }
function ensure(id, side) {
  const e = state.cards[id] || (state.cards[id] = {});
  return e[side] || (e[side] = { r: 0, l: 0, nm: 0, cl: 0 });
}
function isNew(id, side) { const p = prog(id, side); return !p || (!p.s && !p.x); }
function isRetired(id, side) { const p = prog(id, side); return !!(p && p.x); }
function fullyRetired(id) { return isRetired(id, 'p') && isRetired(id, 'a'); }
function activeCards() { const ds = state.settings.decks; return cards.filter(c => ds.includes(c.deck)); }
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
async function askCalichino(sentence, term) {
  const text = 'Frage zu: ' + plain(sentence) + ' – ' + term;
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Kopiert – füge es bei Calichino ein'); }
  catch (e) { prompt('Kopieren:', text); }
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
  if (pp.x) return true;
  return !!pp.s && pp.seen !== today();
}
function newUnits(allDecks) {
  const list = [];
  (allDecks ? cards : activeCards()).forEach(c => {
    if (isNew(c.id, 'p')) list.push({ id: c.id, side: 'p', c });
    if (isNew(c.id, 'a') && activeReady(c.id)) list.push({ id: c.id, side: 'a', c });
  });
  // round-robin across decks so a session mixes Verben / Wortschatz / Caliche / Wendungen
  const groups = {};
  list.forEach(u => (groups[u.c.deck] = groups[u.c.deck] || []).push(u));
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
  $('streakLabel').textContent = (st === 1 ? 'Tag' : 'Tage') + ' in Folge' + (state.meta.best > st ? ' · Rekord ' + state.meta.best : '');
  $('streakBox').classList.toggle('lit', !!rec.n);
  let dots = '';
  for (let d = t - 6; d <= t; d++) {
    const r = state.meta.days[d] || {};
    dots += `<span class="dot ${r.n ? 'n' : ''} ${d === t ? 'today' : ''}" title="${r.r ? 'Wiederholung ✓' : ''}">${r.n ? '🔥' : '·'}${r.r ? '<i>✓</i>' : ''}</span>`;
  }
  $('streakDots').innerHTML = dots;
  // theme of the day + new session
  const th = themeOfDay();
  const { units, fromTheme } = newSessionUnits();
  $('themeEmoji').textContent = th ? th.emoji : '✨';
  $('themeTitle').textContent = th ? th.title : 'Neue Karten';
  $('themeFocus').textContent = th ? 'Grammatik: ' + th.focus : '';
  const doneNew = !!rec.n;
  $('newStatus').textContent = doneNew ? '✓ Heute geschafft – Streak gesichert' :
    units.length ? units.length + ' neue Karten · ca. 20 Min.' + (fromTheme < units.length ? ` (${fromTheme} aus dem Thema, Rest gemischt)` : '') : 'Keine neuen Karten mehr übrig';
  $('startBtn').disabled = !units.length;
  $('startBtn').textContent = units.length ? (doneNew ? 'Noch mehr Neues lernen' : 'Neue Karten starten') : 'Alles Neue gelernt ✓';
  $('newBox').classList.toggle('done', doneNew);
  renderThemeList(th);
  // review block
  const due = dueUnits();
  const dp = due.filter(u => u.side === 'p').length, da = due.length - dp;
  $('dueNum').textContent = due.length;
  $('dueSub').textContent = due.length ? `${dp} Verstehen · ${da} Abrufen` : (rec.r ? '✓ Heute erledigt' : 'Heute nichts fällig ✓');
  $('reviewBtn').disabled = !due.length;
  $('reviewBtn').textContent = due.length ? 'Wiederholung starten' : 'Wiederholung erledigt ✓';
  $('reviewBox').classList.toggle('done', !due.length);
  const newAvail = newUnits().length;
  $('newPerDay').textContent = state.settings.newPerDay;
  $('newTodayInfo').textContent = 'pro Runde · heute schon ' + newCountToday() + ' neue · ' + newAvail + ' noch unbekannt';
  $('slowToggle').setAttribute('aria-pressed', state.settings.slow ? 'true' : 'false');
  // deck chips
  const chips = $('deckChips'); chips.innerHTML = '';
  Object.keys(DECKS).forEach(k => {
    const n = cards.filter(c => c.deck === k && !fullyRetired(c.id)).length;
    const b = document.createElement('button');
    b.className = 'chip' + (state.settings.decks.includes(k) ? ' on' : '');
    b.innerHTML = esc(DECKS[k].label) + ' <small>' + n + '</small>';
    b.onclick = () => {
      const ds = state.settings.decks;
      if (ds.includes(k)) { if (ds.length > 1) ds.splice(ds.indexOf(k), 1); else toast('Mindestens ein Stapel'); }
      else ds.push(k);
      saveState(); renderHome();
    };
    chips.appendChild(b);
  });
  // stats: one row per side (Verstehen / Abrufen)
  const ac = activeCards();
  const rows = SIDES.map(side => {
    const counts = { N: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    ac.forEach(c => { const p = prog(c.id, side); if (p && p.x) return; counts[p && p.s ? p.s : 'N']++; });
    return { side, counts };
  });
  const max = Math.max(1, ...rows.flatMap(r => Object.values(r.counts)));
  $('stats').innerHTML = rows.map(r => `<div class="stats-row"><div class="stats-label">${SIDE_LABEL[r.side]} <small>${r.side === 'p' ? 'ES → DE' : 'DE → ES'}</small></div><div class="stats">` +
    ['N', 1, 2, 3, 4, 5, 6].map(k =>
      `<div class="stat"><div class="n">${r.counts[k]}</div><div class="bar s${k}" style="height:${Math.round(40 * r.counts[k] / max)}px"></div><div class="l">${k}</div></div>`).join('') + '</div></div>').join('');
  $('retiredCount').textContent = '(' + retiredUnits().length + ')';
  renderMarks();
  if (!$('retiredList').hidden) renderRetired();
  $('footer').textContent = 'Calichino ' + APP_VERSION + ' · ' + cards.length + ' Karten in ' + packsInfo.length + ' Paketen · offline bereit';
}
function renderThemeList(cur) {
  const list = $('themeList');
  if (list.hidden) return;
  list.innerHTML = '';
  themes.forEach(t => {
    const left = themeNewUnits(t.id).filter(u => u.side === 'p').length;
    const b = document.createElement('button');
    b.className = 'theme-item' + (cur && cur.id === t.id ? ' on' : '');
    b.innerHTML = `<span class="te">${t.emoji}</span><span class="tt"><b>${esc(t.title)}</b><small>${esc(t.focus)}</small></span><span class="tc">${left ? left + ' neu' : '✓'}</span>`;
    b.onclick = () => { state.meta.themePick = { day: today(), id: t.id }; saveState(); list.hidden = true; $('themeBtn').textContent = 'Anderes Thema wählen'; renderHome(); toast('Heutiges Thema: ' + t.title); };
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
  if (!retired.length) { list.innerHTML = '<div class="muted small">Noch nichts aussortiert.</div>'; return; }
  list.innerHTML = '';
  retired.forEach(({ c, side }) => {
    const row = document.createElement('div'); row.className = 'retired-item';
    row.innerHTML = `<span><b>${esc(c.term)}</b> – ${esc(c.meaning)} <small class="muted">· ${SIDE_LABEL[side]}</small></span>`;
    const b = document.createElement('button'); b.textContent = 'Zurückholen';
    b.onclick = () => { delete state.cards[c.id][side]; saveState(); renderHome(); toast('„' + c.term + '“ (' + SIDE_LABEL[side] + ') ist wieder neu'); };
    row.appendChild(b); list.appendChild(row);
  });
}

// ---------- scheduling ----------
function setStage(id, side, stage, opts = {}) {
  const p = ensure(id, side);
  const prev = p.s || 0;
  stage = Math.max(1, Math.min(6, stage));
  p.s = stage;
  let days = INTERVAL[stage];
  if (stage === 6 && prev === 6) days = MASTERED_REPEAT;
  if (opts.failed) days = 1;
  p.d = today() + days;
  if (p.seen == null) p.seen = today();
  delete p.q;
  return p;
}
function rate(id, side, correct, errType) {
  const p = ensure(id, side);
  p.r = (p.r || 0) + 1;
  if (!correct) { p.l = (p.l || 0) + 1; if (errType === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; }
  const s = p.s || 1;
  if (correct) setStage(id, side, s + 1); else setStage(id, side, s - 1, { failed: true });
  saveState();
}
function introduce(id, side) {      // first sight of a new unit
  newCountToday(); state.meta.newCount++;
  const p = ensure(id, side);
  p.s = 1; p.d = today() + 1; p.seen = today(); delete p.q;
  saveState();
}
function retire(id, side) { const p = ensure(id, side); p.x = 1; p.xd = today(); delete p.q; saveState(); }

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
  return { units: out, fromTheme: Math.min(own.length, left) };
}
function startNewSession() {
  const { units } = newSessionUnits();
  if (!units.length) { toast('Heute keine neuen Karten mehr'); return; }
  const queue = units.map(u => ({ id: u.id, side: u.side, kind: 'new' }));
  beginSession(queue, 'new');
}
// 2) "Wiederholung": only due reviews
function startReviewSession() {
  const due = shuffle(dueUnits()).sort((a, b) => prog(a.id, a.side).d - prog(b.id, b.side).d);
  if (!due.length) { toast('Heute nichts fällig'); return; }
  beginSession(due.map(u => ({ id: u.id, side: u.side, kind: 'review' })), 'review');
}
function beginSession(queue, type) {
  session = { type, queue, pos: 0, total: queue.length, shows: {}, repeats: {}, stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0 } };
  $('sessTitle').textContent = type === 'new' ? 'Neu' : 'Wiederholung';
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
  const n = session.repeats[key] = (session.repeats[key] || 0) + 1;
  if (n > MAX_REPEATS_IN_SESSION) return;
  const at = Math.min(session.queue.length, session.pos + offset);
  session.queue.splice(at, 0, { id: item.id, side: item.side, kind: kind || 'practice' });
  session.total++;
}
function next() {
  if (session.pos >= session.queue.length) return finish();
  const item = session.queue[session.pos];
  const card = byId[item.id];
  if (!card || isRetired(item.id, item.side)) { session.pos++; return next(); }
  updateProgress();
  const p = prog(card.id, item.side);
  const stage = item.kind === 'new' ? 1 : (p && p.s) || 1;
  const dir = SIDE_DIR[item.side];
  if (stage <= 2) renderMC(card, item, dir, stage);
  else renderFlip(card, item, dir, stage);
}
function advance() { session.pos++; next(); }
function updateProgress() {
  $('counter').textContent = Math.min(session.pos + 1, session.total) + '/' + session.total;
  $('progFill').style.width = (100 * session.pos / Math.max(1, session.total)) + '%';
}
function finish() {
  const s = session.stats, type = session.type;
  if (type === 'new') markDay('n'); else if (type === 'review' && !dueUnits().length) markDay('r');
  const due = dueUnits().length;
  $('doneEmoji').textContent = type === 'new' ? '🔥' : '🎉';
  $('doneTitle').textContent = type === 'new' ? '¡Chivo! Neue Runde geschafft' : '¡Chivo! Wiederholung geschafft';
  $('doneText').textContent = `Richtig: ${s.right} · Daneben: ${s.wrong} (knapp: ${s.near})` +
    (s.retired || s.sure ? `\nAussortiert: ${s.retired} · Ziemlich sicher: ${s.sure}` : '') +
    (type === 'new' ? `\n🔥 Streak: ${streak()} ${streak() === 1 ? 'Tag' : 'Tage'}` : '') +
    (type === 'new' && due ? `\n\nWenn du bereit bist: ${due} Wiederholungen warten.` : '\n¡Nos vemos mañana!');
  $('doneReview').hidden = !(type === 'new' && due);
  session = null; show('done');
}
function sentenceFor(card, stage, p) {
  if (stage <= 2 || !card.alts || !card.alts.length) return card.anchor;
  return card.alts[((p && p.r) || 0) % card.alts.length];
}
function metaHTML(card, dir, stage, item) {
  const dl = dir === 'es_de' ? 'Verstehen · ES → DE' : 'Abrufen · DE → ES';
  const st = item.kind === 'new' ? '<span class="badge newtag">NEU</span>' : `<span class="badge">Stufe ${stage}</span>`;
  const ty = card.type ? `<span class="badge type ${card.type === 'Wendung' ? 'wendung' : ''}">${esc(card.type)}</span>` : '';
  return `<div class="meta"><span class="badge dir ${dir === 'de_es' ? 'active' : ''}">${dl}</span>${ty}<span class="badge">${esc(DECKS[card.deck] ? DECKS[card.deck].label : card.deck)}</span>${st}</div>${markBtnHTML()}`;
}
function verbHint(card) {
  if (!card.verb) return '';
  const v = card.verb;
  return `<div class="hint">${esc(v.inf)} · ${esc(v.tense)} · ${esc(v.person)}</div>`;
}
// on ES→DE verb cards: show only the person (not infinitive/tense), because yo / él / usted often share one form
function personHint(card) {
  if (!card.verb || !card.verb.person || card.verb.person.includes('unpersönlich')) return '';
  return `<div class="hint">Person: ${esc(card.verb.person)}</div>`;
}
function explainHTML(card, sent) {
  let h = `<div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>`;
  if (card.verb) h += `<div class="verbtag">${esc(card.verb.inf)} · ${esc(card.verb.tense)} · ${esc(card.verb.person)}</div>`;
  if (card.note) h += `<div class="note">${esc(card.note)}</div>`;
  if (card.origin) h += `<div class="origin"><b>💡 Herleitung</b> ${esc(card.origin)}</div>`;
  return h;
}
// ---------- "Wendung merken" ----------
function markKey(card, sent) { return card.id + '|' + plain(sent.es); }
function isMarked(card, sent) { return state.marks.some(m => m.k === markKey(card, sent)); }
function markBtnHTML() { return `<button class="mark-btn" data-mark="1">☆ Wendung merken</button>`; }
function bindMark(root, card, sent) {
  const b = root.querySelector('[data-mark]');
  if (!b) return;
  const paint = () => { const on = isMarked(card, sent); b.classList.toggle('on', on); b.textContent = on ? '★ Gemerkt' : '☆ Wendung merken'; };
  paint();
  b.onclick = ev => {
    ev.stopPropagation();
    const k = markKey(card, sent);
    const i = state.marks.findIndex(m => m.k === k);
    if (i >= 0) { state.marks.splice(i, 1); toast('Nicht mehr gemerkt'); }
    else { state.marks.push({ k, id: card.id, es: plain(sent.es), de: plain(sent.de), term: card.term, t: Date.now() }); toast('Gemerkt – Liste auf der Startseite'); }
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
  try { await navigator.clipboard.writeText(text); toast('Kopiert – füge es bei Calichino ein'); }
  catch (e) { prompt('Kopieren:', text); }
}
function renderMarks() {
  $('marksCount').textContent = '(' + state.marks.length + ')';
  const list = $('marksList');
  if (list.hidden) return;
  if (!state.marks.length) { list.innerHTML = '<div class="muted small">Noch nichts gemerkt. Tippe auf einer Karte auf „☆ Wendung merken“.</div>'; return; }
  list.innerHTML = '';
  state.marks.forEach(m => {
    const row = document.createElement('div'); row.className = 'retired-item';
    row.innerHTML = `<span><b>${esc(m.es)}</b><br><small class="muted">${esc(m.de)}</small></span>`;
    const b = document.createElement('button'); b.textContent = '✕'; b.setAttribute('aria-label', 'entfernen');
    b.onclick = () => { state.marks = state.marks.filter(x => x.k !== m.k); saveState(); renderMarks(); };
    row.appendChild(b); list.appendChild(row);
  });
}
function toolsHTML() {
  return `<div class="tools"><button class="tool" data-t="speak">🔊 Vorlesen</button><button class="tool" data-t="slow">🐢 Langsam</button><button class="tool" data-t="ask">💬 Calichino fragen</button></div>`;
}
function bindTools(root, card, sent) {
  root.querySelectorAll('.tool').forEach(b => b.onclick = ev => {
    ev.stopPropagation();
    const t = b.dataset.t;
    if (t === 'speak') speak(sent.es, false);
    else if (t === 'slow') speak(sent.es, true);
    else if (t === 'ask') askCalichino(sent.es, card.term);
  });
}
function knownRowHTML(side) {
  const hint = side === 'p' ? 'gilt nur fürs Verstehen' : 'gilt nur fürs Abrufen';
  return `<div class="known-row"><button class="k-retire" data-k="retire">Kenn ich sowieso</button><button class="k-sure" data-k="sure">Ziemlich sicher</button></div><div class="known-hint muted small">${hint}</div>`;
}
function bindKnown(root, card, item) {
  root.querySelectorAll('[data-k]').forEach(b => b.onclick = ev => {
    ev.stopPropagation();
    newCountToday();
    const side = item.side;
    if (b.dataset.k === 'retire') { retire(card.id, side); session.stats.retired++; toast(SIDE_LABEL[side] + ': aussortiert – kommt nie wieder'); }
    else { setStage(card.id, side, 6); saveState(); session.stats.sure++; toast(SIDE_LABEL[side] + ': Stufe 6 – Wiedervorlage in ~3 Monaten'); }
    // drop pending repeats of this unit
    const key = unitKey(item);
    session.queue = session.queue.filter((q, i) => i <= session.pos || unitKey(q) !== key);
    session.total = session.queue.length;
    advance();
  });
}

// --- multiple choice ---
function renderMC(card, item, dir, stage) {
  const sent = card.anchor;
  const mc = card.mc[dir];
  const opts = shuffle([
    { t: mc.correct, k: 'correct' }, { t: mc.near, k: 'near' },
    { t: mc.wrong, k: 'wrong' }, { t: mc.wrong2, k: 'wrong' }]);
  const area = $('cardArea');
  let body;
  if (dir === 'es_de') {
    body = `<div class="prompt">Was bedeutet das Markierte?</div>
      <div class="sentence">${hl(sent.es)}</div>${personHint(card)}`;
  } else {
    body = `<div class="prompt">Wie heißt das auf Spanisch?</div>
      <div class="sentence">${hl(sent.de)}</div>
      <div class="sentence sec">${gapped(sent.es)}</div>${verbHint(card)}`;
  }
  area.innerHTML = `<div class="card mc">${metaHTML(card, dir, stage, item)}${body}
    ${item.kind === 'new' ? knownRowHTML(item.side) : ''}
    ${dir === 'es_de' ? toolsHTML() : ''}
    <div class="answer" hidden></div>
    <div class="opts">${opts.map((o, i) => `<button class="opt" data-i="${i}">${esc(o.t)}</button>`).join('')}</div></div>
    <div class="actions" hidden><button class="act-next">Weiter</button></div>`;
  const root = area.querySelector('.card');
  bindMark(root, card, sent);
  if (dir === 'es_de') bindTools(root, card, sent);
  if (item.kind === 'new') bindKnown(root, card, item);
  let answered = false;
  root.querySelectorAll('.opt').forEach(btn => btn.onclick = () => {
    if (answered) return; answered = true;
    const o = opts[+btn.dataset.i];
    const correct = o.k === 'correct';
    root.querySelectorAll('.opt').forEach((b, i) => {
      if (opts[i].k === 'correct') b.classList.add('correct');
      else if (b === btn) b.classList.add('wrong'); else b.classList.add('dim');
    });
    const kr = root.querySelector('.known-row'); if (kr) kr.remove();
    onMCResult(card, item, correct, o.k);
    const ans = root.querySelector('.answer');
    const fb = correct ? '<div class="feedback good">¡Correcto! ✓</div>' :
      (o.k === 'near' ? '<div class="feedback near">Knapp daneben</div>' : '<div class="feedback bad">Leider falsch</div>');
    ans.innerHTML = fb + `<div class="sentence">${hl(dir === 'es_de' ? sent.de : sent.es)}</div>` + explainHTML(card, sent) + (dir === 'de_es' ? toolsHTML() : '');
    ans.hidden = false;
    if (dir === 'de_es') bindTools(ans, card, sent);
    const act = area.querySelector('.actions'); act.hidden = false;
    act.querySelector('.act-next').onclick = advance;
    ans.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}
function onMCResult(card, item, correct, kind) {
  const st = session.stats;
  if (correct) st.right++; else { st.wrong++; if (kind === 'near') st.near++; }
  const err = kind === 'near' ? 'near' : 'clueless';
  if (item.kind === 'new') {
    introduce(card.id, item.side);
    const p = prog(card.id, item.side);
    if (!correct) { p.l = (p.l || 0) + 1; if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
    // stage 1: always repeat later in this session
    requeue(item, correct ? 6 : (err === 'near' ? 2 : 4), 'practice');
  } else if (item.kind === 'review') {
    rate(card.id, item.side, correct, err);
    if (!correct) requeue(item, err === 'near' ? 2 : 4, 'practice');
  } else { // practice repeat: no stage change, repeat again if wrong
    if (!correct) {
      const p = prog(card.id, item.side); if (p) { if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
      requeue(item, err === 'near' ? 2 : 4, 'practice');
    }
  }
}

// --- flip card ---
function renderFlip(card, item, dir, stage) {
  const p = prog(card.id, item.side);
  const sent = sentenceFor(card, stage, p);
  const area = $('cardArea');
  const front = dir === 'es_de'
    ? `<div class="prompt">Was bedeutet das? Sag es dir im Kopf.</div><div class="sentence">${hl(sent.es)}</div>${personHint(card)}`
    : `<div class="prompt">Wie sagst du das auf Spanisch?</div><div class="sentence">${hl(sent.de)}</div>${verbHint(card)}`;
  area.innerHTML = `<div class="card flip">${metaHTML(card, dir, stage, item)}
    <div class="swipe-label yes">GEWUSST</div><div class="swipe-label no">NOCHMAL</div>
    ${front}${dir === 'es_de' ? toolsHTML() : ''}
    <div class="answer" hidden></div>
    <div class="tap-hint">Tippen zum Umdrehen · wischen ← nochmal / gewusst →</div></div>
    <div class="actions"><button class="act-no">← Nochmal</button><button class="act-yes">Gewusst →</button></div>`;
  const root = area.querySelector('.card');
  bindMark(root, card, sent);
  if (dir === 'es_de') bindTools(root, card, sent);
  let flipped = false;
  const flip = () => {
    if (flipped) return; flipped = true;
    const ans = root.querySelector('.answer');
    ans.innerHTML = `<div class="sentence">${hl(dir === 'es_de' ? sent.de : sent.es)}</div>` + explainHTML(card, sent) + (dir === 'de_es' ? toolsHTML() : '');
    ans.hidden = false;
    if (dir === 'de_es') bindTools(ans, card, sent);
    root.querySelector('.tap-hint').textContent = 'wischen ← nochmal / gewusst →';
  };
  let done = false;
  const decide = knew => {
    if (done) return; done = true;
    const st = session.stats;
    if (knew) st.right++; else st.wrong++;
    if (item.kind === 'practice') { if (!knew) requeue(item, 5, 'practice'); }
    else { rate(card.id, item.side, knew, 'clueless'); if (!knew) requeue(item, 5, 'practice'); }
    root.style.transition = 'transform .25s ease-out, opacity .25s';
    root.style.transform = `translateX(${knew ? 120 : -120}%) rotate(${knew ? 12 : -12}deg)`;
    root.style.opacity = '0';
    setTimeout(advance, 230);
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
  session = { placement: true, queue: list.map(u => ({ id: u.id, side: 'p', kind: 'place' })), pos: 0, total: list.length, shows: {}, repeats: {},
    stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0, learn: 0 } };
  $('sessTitle').textContent = 'Einstufen';
  show('session'); nextPlace();
}
function nextPlace() {
  if (session.pos >= session.queue.length) {
    const s = session.stats;
    $('doneEmoji').textContent = '🎉'; $('doneTitle').textContent = '¡Chivo!'; $('doneReview').hidden = true;
    $('doneText').textContent = `Verstehen – aussortiert: ${s.retired}\nZiemlich sicher (Stufe 6): ${s.sure}\nZum Lernen vorgemerkt: ${s.learn}\nDie Abrufen-Seite (DE → ES) kommt bei allen später als neue Karte.`;
    session = null; show('done'); return;
  }
  updateProgress();
  const card = byId[session.queue[session.pos].id];
  const area = $('cardArea');
  area.innerHTML = `<div class="card place"><div class="meta"><span class="badge dir">Einstufen · Verstehen</span><span class="badge type ${card.type === 'Wendung' ? 'wendung' : ''}">${esc(card.type || '')}</span><span class="badge">${esc(DECKS[card.deck].label)}</span></div>${markBtnHTML()}
    <div class="swipe-label yes">KENN ICH</div><div class="swipe-label no">LERNEN</div>
    <div class="prompt">Verstehst du das Markierte?</div>
    <div class="sentence">${hl(card.anchor.es)}</div>
    <div class="place-de">${hl(card.anchor.de)}</div>
    <div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>
    ${toolsHTML()}
    <div class="tap-hint">Gilt nur fürs Verstehen – Abrufen (DE → ES) lernst du trotzdem.<br>Wischen: ← lernen / kenn ich sowieso →</div></div>
    <div class="actions"><button class="act-no" data-p="learn">Lernen</button><button class="act-known" data-p="sure">Ziemlich sicher</button><button class="act-yes" data-p="retire">Kenn ich sowieso</button></div>`;
  const root = area.querySelector('.card');
  bindTools(root, card, card.anchor);
  bindMark(root, card, card.anchor);
  const decide = what => {
    const s = session.stats;
    if (what === 'retire') { retire(card.id, 'p'); s.retired++; }
    else if (what === 'sure') { setStage(card.id, 'p', 6); saveState(); s.sure++; }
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

// ---------- wiring ----------
function wire() {
  $('startBtn').onclick = startNewSession;
  $('reviewBtn').onclick = startReviewSession;
  $('doneReview').onclick = startReviewSession;
  $('themeBtn').onclick = () => {
    const l = $('themeList'); l.hidden = !l.hidden;
    $('themeBtn').textContent = l.hidden ? 'Anderes Thema wählen' : 'Themenliste ausblenden';
    renderHome();
  };
  $('placeBtn').onclick = startPlacement;
  $('quitBtn').onclick = () => { session = null; renderHome(); show('home'); };
  $('doneBtn').onclick = () => { renderHome(); show('home'); };
  $('newMinus').onclick = () => { state.settings.newPerDay = Math.max(0, state.settings.newPerDay - 5); saveState(); renderHome(); };
  $('newPlus').onclick = () => { state.settings.newPerDay = Math.min(100, state.settings.newPerDay + 5); saveState(); renderHome(); };
  $('slowToggle').onclick = () => { state.settings.slow = !state.settings.slow; saveState(); renderHome(); };
  $('exportBtn').onclick = exportProgress;
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = e => { if (e.target.files[0]) importProgress(e.target.files[0]); e.target.value = ''; };
  $('marksBtn').onclick = () => {
    const l = $('marksList'); l.hidden = !l.hidden;
    $('marksBtn').textContent = l.hidden ? 'Liste anzeigen' : 'Liste ausblenden';
    renderMarks();
  };
  $('marksSend').onclick = sendMarks;
  $('retiredBtn').onclick = () => {
    const l = $('retiredList'); l.hidden = !l.hidden;
    $('retiredBtn').textContent = l.hidden ? 'Liste anzeigen' : 'Liste ausblenden';
    if (!l.hidden) renderRetired();
  };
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

wire();
loadData().then(() => { renderHome(); show('home'); })
  .catch(e => { console.error(e); $('footer').textContent = 'Daten konnten nicht geladen werden.'; });

// test hook
window.__calichino = { get state() { return state; }, get cards() { return cards; }, get session() { return session; }, today, marksText, migrate, newUnits, streak, themeOfDay, get themes() { return themes; }, startNewSession, startReviewSession };
})();
