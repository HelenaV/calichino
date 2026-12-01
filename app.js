/* Calichino – offline Spanish trainer. Plain JS, no dependencies. */
(function () {
'use strict';

const APP_VERSION = '1.6.0';
const STORE_KEY = 'calichino.state.v1';
// learning packs (v1.5): what a card IS, independent of the source file it came from.
// Caliche is not a pack, just a flag/icon on the card. Literatur = passive-only reading words.
const DECKS = {
  vokabel:     { label: 'Vokabeln' },
  wendung:     { label: 'Wendungen' },
  konjugation: { label: 'Konjugation' },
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
const SURE_STEP = 5;              // "Ziemlich sicher" = start of Sitzt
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
function activeCards() { const ks = state.settings.kinds; return cards.filter(c => kindOf(c) !== 'konjugation' && ks.includes(kindOf(c))); }
function konjCards() { return cards.filter(c => kindOf(c) === 'konjugation' && c.mc && c.mc.de_es); }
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
  try { await navigator.clipboard.writeText(text); toast('Kopiert'); return; } catch (e) {}
  try {   // older iOS: copy via a hidden textarea
    const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove();
    if (ok) { toast('Kopiert'); return; }
  } catch (e) {}
  prompt('Kopieren:', text);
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
  (allDecks ? cards.filter(c => kindOf(c) !== 'konjugation') : activeCards()).forEach(c => {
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
  // Konjugation block
  const kd = konjDue().length, kn = konjNew().length;
  $('konjSub').textContent = kd ? kd + ' fällig' : kn ? kn + ' neue Formen' : 'alles gelernt ✓';
  $('konjBtn').textContent = kd ? 'Wiederholen' : 'Üben';
  $('konjBtn').hidden = !kd && !kn;
  // deck chips (Konjugation is separate, see its own block)
  const chips = $('deckChips'); chips.innerHTML = '';
  Object.keys(DECKS).filter(k => k !== 'konjugation').forEach(k => {
    const n = cards.filter(c => kindOf(c) === k && !fullyRetired(c.id)).length;
    const b = document.createElement('button');
    b.className = 'chip' + (state.settings.kinds.includes(k) ? ' on' : '');
    b.innerHTML = esc(DECKS[k].label) + ' <small>' + n + '</small>';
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

// ---------- scheduling ----------
function setStage(id, side, stage, opts = {}) {
  const p = ensure(id, side);
  const prev = p.s || 0;
  stage = Math.max(1, Math.min(STEPS, stage));
  p.s = stage;
  let days = INTERVAL[stage];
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
function introduce(id, side, noCount) {      // first sight of a new unit
  if (!noCount) { newCountToday(); state.meta.newCount++; }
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
// Reviews are grouped by theme. Cards of the same theme that are almost due (Festigen/Sitzt, within
// PULL_AHEAD_DAYS) are pulled in early, so a theme is repeated together and does not drift apart.
function reviewQueue() {
  const t = today();
  const due = dueUnits();
  const ths = u => byId[u.id].themes || [];
  const cnt = {};
  due.forEach(u => ths(u).forEach(x => { cnt[x] = (cnt[x] || 0) + 1; }));
  const have = new Set(due.map(unitKey));
  let early = [];
  activeCards().forEach(c => SIDES.forEach(side => {
    if (side === 'a' && passiveOnly(c)) return;
    const p = prog(c.id, side);
    if (!p || !p.s || p.x || p.d <= t || p.d > t + PULL_AHEAD_DAYS || stageOf(p.s) < 2) return;
    if (have.has(c.id + ':' + side)) return;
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
  return konjCards().filter(c => { const p = prog(c.id, 'a'); return p && p.s && !p.x && p.d <= t; }).map(c => ({ id: c.id, side: 'a' }));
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
function beginSession(queue, type) {
  session = { type, queue, pos: 0, total: queue.length, shows: {}, repeats: {}, stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0 } };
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
  const k = kindOf(card);
  // Konjugation: always a gap sentence with 4 verb forms to tap
  if (k === 'konjugation') return renderMC(card, item, 'de_es', stage, konjSentence(card, p, item));
  // Wendungen, Abrufen side, Neu + Festigen reviews: build the Spanish sentence from tiles
  if (k === 'wendung' && item.side === 'a' && item.kind !== 'new' && stage <= 4) return renderBuilder(card, item, stage);
  if (stage <= 2) renderMC(card, item, dir, stage);
  else renderFlip(card, item, dir, stage);
}
// verb cards: vary the sentence on reviews, but only with sentences whose gap is exactly the same form
function konjSentence(card, p, item) {
  if (item.kind === 'new' || !card.alts || !card.alts.length) return card.anchor;
  const ok = [card.anchor].concat(card.alts.filter(a => norm(marked(a.es)) === norm(card.mc.de_es.correct)));
  return ok[((p && p.r) || 0) % ok.length];
}
function advance() { session.pos++; next(); }
function updateProgress() {
  $('counter').textContent = Math.min(session.pos + 1, session.total) + '/' + session.total;
  $('progFill').style.width = (100 * session.pos / Math.max(1, session.total)) + '%';
}
function finish() {
  const s = session.stats, type = session.type;
  if (type === 'konj') {
    $('doneEmoji').textContent = '🔁'; $('doneTitle').textContent = '¡Chivo!';
    $('doneText').textContent = `${s.right} richtig · ${s.wrong} daneben`;
    $('doneReview').hidden = true; session = null; show('done'); return;
  }
  if (type === 'new') markDay('n'); else if (type === 'review' && !dueUnits().length) markDay('r');
  const due = dueUnits().length;
  $('doneEmoji').textContent = type === 'new' ? '🔥' : '🎉';
  $('doneTitle').textContent = '¡Chivo!';
  $('doneText').textContent = `${s.right} richtig · ${s.wrong} daneben` +
    (s.retired || s.sure ? `\n${s.retired} aussortiert · ${s.sure} ziemlich sicher` : '') +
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
const ICON_ASK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z"/><path d="M10 9.2a2 2 0 113 1.7c-.6.4-1 .8-1 1.5" stroke-linecap="round"/><circle cx="12" cy="13.6" r=".4" fill="currentColor"/></svg>';
// three pips = three visible stages; the label names the stage (Neu · Festigen · Sitzt)
function pipsHTML(step, isNew) {
  const st = isNew ? 0 : stageOf(step);
  let h = '<div class="pips" aria-label="' + (isNew ? 'Neu' : STAGE_NAMES[st]) + '">';
  for (let i = 1; i <= 3; i++) h += `<i class="${i <= st ? 'on' : ''}"></i>`;
  return h + `</div><span class="stg">${isNew ? 'Neu' : STAGE_NAMES[st]}</span>`;
}
let curCard = null;   // set by the renderers so the card chrome can show the Caliche mark
function topHTML(stage, isNew) {
  const cal = curCard && curCard.caliche ? '<span class="cal" title="Caliche – so sagt man es in El Salvador" aria-label="Caliche">🫓</span>' : '';
  return `<div class="card-top"><div class="tl">${stage == null ? '' : pipsHTML(stage, isNew)}${cal}</div><div class="icons">` +
    `<button class="ic" data-mark aria-label="Wendung merken">${ICON_STAR}</button>` +
    `<button class="ic" data-ask aria-label="Calichino fragen">${ICON_ASK}</button></div></div>`;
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
  const ask = root.querySelector('[data-ask]');
  if (ask) ask.onclick = ev => { ev.stopPropagation(); askCalichino(sent.es, card.term); };
  bindMark(root, card, sent);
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
function explainHTML(card, sent) {
  const same = sent && norm(marked(sent.es)) === norm(card.term) && norm(marked(sent.de)) === norm(card.meaning);
  let h = same ? '' : `<div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>`;
  if (card.verb) h += `<div class="verbtag">${esc(card.verb.inf)} · ${esc(card.verb.tense)} · ${esc(card.verb.person)}</div>`;
  if (card.tone === 'ironisch') h += `<div class="tone">😉 ironisch gemeint</div>`;
  if (card.tone === 'vulgär') h += `<div class="tone vulg">⚠️ vulgär – nur unter Freunden</div>`;
  if (card.caliche) h += `<div class="tone cal-note">🫓 Caliche – typisch salvadorianisch</div>`;
  if (card.note) h += `<div class="note">${esc(card.note)}</div>`;
  if (card.origin) h += `<div class="origin"><b>💡 Herleitung</b>${esc(card.origin)}</div>`;
  return h;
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
  return `<div class="known-row"><button data-k="retire">Kenn ich sowieso</button><button data-k="sure">Ziemlich sicher</button></div>`;
}
function bindKnown(root, card, item) {
  root.querySelectorAll('[data-k]').forEach(b => b.onclick = ev => {
    ev.stopPropagation();
    newCountToday();
    const side = item.side;
    if (b.dataset.k === 'retire') { retire(card.id, side); session.stats.retired++; toast('Aussortiert'); }
    else { setStage(card.id, side, SURE_STEP); saveState(); session.stats.sure++; toast('Sitzt – in ~1 Monat wieder'); }
    const key = unitKey(item);
    session.queue = session.queue.filter((q, i) => i <= session.pos || unitKey(q) !== key);
    session.total = session.queue.length;
    advance();
  });
}

// --- verdict: big shape-coded symbol above the sentence (readable under a red night filter) ---
const VERDICT_OK = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22" fill="currentColor"/><path d="M13.5 24.5l7 7 14-15" fill="none" stroke="#14110f" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const VERDICT_NO = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M16.5 16.5l15 15M31.5 16.5l-15 15" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round"/></svg>';
function verdictHTML(kind) {
  if (kind === 'correct') return `<div class="v good">${VERDICT_OK}<span>Richtig</span></div>`;
  return `<div class="v ${kind === 'near' ? 'near' : 'bad'}">${VERDICT_NO}<span>${kind === 'near' ? 'Knapp daneben' : 'Falsch'}</span></div>`;
}
// The sentence sits at a fixed spot (top bar, reserved verdict row, sentence). Nothing above it ever changes height,
// so answering or flipping only changes what is BELOW the sentence.
const VERDICT_SLOT = '<div class="verdict" aria-live="polite"></div>';

// --- multiple choice: sentence + 2×2 tiles; after answering only the relevant tile(s) stay ---
function renderMC(card, item, dir, stage, sentOverride) {
  curCard = card;
  const sent = sentOverride || card.anchor;
  const mc = card.mc[dir];
  const opts = shuffle([
    { t: mc.correct, k: 'correct' }, { t: mc.near, k: 'near' },
    { t: mc.wrong, k: 'wrong' }, { t: mc.wrong2, k: 'wrong' }]);
  const area = $('cardArea');
  const isNew = item.kind === 'new';
  const hero = dir === 'es_de'
    ? esHTML(sent.es) + personHint(card)
    : `<div class="sentence">${hl(sent.de)}</div><div class="sentence sec">${gapped(sent.es)}</div>${verbHint(card)}`;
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
    const correct = o.k === 'correct';
    onMCResult(card, item, correct, o.k);
    // 1) the verdict: big, above the sentence, in its reserved row
    root.querySelector('.verdict').innerHTML = verdictHTML(correct ? 'correct' : o.k);
    const kr = root.querySelector('.known-row'); if (kr) kr.remove();
    // 2) tiles: keep the right one (and her pick if it was wrong), the rest fade out
    const boxes = area.querySelectorAll('.opt');
    boxes.forEach((b, i) => {
      if (opts[i].k === 'correct') b.classList.add('correct');
      else if (b === btn) b.classList.add('wrong'); else b.classList.add('gone');
    });
    // 3) below the sentence: translation + explanation fade in (the sentence itself never moves)
    if (dir === 'de_es') {
      const sec = root.querySelector('.sentence.sec');
      if (sec) { sec.outerHTML = esHTML(sent.es, 'sec filled'); }
    }
    const ans = root.querySelector('.answer');
    ans.innerHTML = (dir === 'es_de' ? `<div class="sentence tr">${hl(sent.de)}</div>` : '') + explainHTML(card, sent);
    ans.hidden = false;
    bindCard(root, card, sent);
    setTimeout(() => {
      const keep = [...boxes].filter(b => !b.classList.contains('gone'));
      const optsEl = area.querySelector('.opts');
      // her wrong pick first, then the right one, so the row reads "you said X · right is Y"
      keep.sort((x, y) => (x.classList.contains('wrong') ? -1 : 0) - (y.classList.contains('wrong') ? -1 : 0));
      optsEl.innerHTML = ''; keep.forEach(b => optsEl.appendChild(b));
      optsEl.classList.add('kept', keep.length === 1 ? 'one' : 'two');
      const act = area.querySelector('.actions'); act.hidden = false;
      act.querySelector('.act-next').onclick = advance;
    }, 220);
  });
}
function onMCResult(card, item, correct, kind) {
  const st = session.stats;
  if (correct) st.right++; else { st.wrong++; if (kind === 'near') st.near++; }
  const err = kind === 'near' ? 'near' : 'clueless';
  if (item.kind === 'new') {
    introduce(card.id, item.side, kindOf(card) === 'konjugation');
    const p = prog(card.id, item.side);
    if (!correct) { p.l = (p.l || 0) + 1; if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
    requeue(item, correct ? 6 : (err === 'near' ? 2 : 4), 'practice');
  } else if (item.kind === 'review') {
    rate(card.id, item.side, correct, err);
    if (!correct) requeue(item, err === 'near' ? 2 : 4, 'practice');
  } else {
    if (!correct) {
      const p = prog(card.id, item.side); if (p) { if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
      requeue(item, err === 'near' ? 2 : 4, 'practice');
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
function builderSentence(card, p) {
  const all = [card.anchor].concat(card.alts || []);
  const wc = x => plain(x.es).split(/\s+/).length;
  const pick = all[((p && p.r) || 0) % all.length];
  return wc(pick) <= 12 ? pick : all.slice().sort((a, b) => wc(a) - wc(b))[0];
}
function builderTiles(card, sent) {
  const words = plain(sent.es).split(/\s+/).filter(Boolean);
  const inSent = new Set(words.map(bare));
  const target = marked(sent.es).split(/\s+/).map(bare).filter(Boolean);
  const extra = [];
  const add = w => { const b = bare(w); if (b && b.length < 16 && !inSent.has(b) && !extra.some(x => bare(x) === b)) extra.push(b); };
  const mc = card.mc && card.mc.de_es;
  // 1) words of the near-miss answer (wrong form, wrong preposition, near-miss word)
  if (mc) plain(mc.near).split(/\s+/).forEach(add);
  // 2) swaps inside the Wendung itself, then in the rest of the sentence
  target.concat(words.map(bare)).forEach(w => (SWAPS[w] || []).forEach(add));
  // 3) the wrong answers as a last resort
  if (mc && extra.length < 2) [mc.wrong, mc.wrong2].forEach(o => plain(o).split(/\s+/).forEach(add));
  // 4) never fewer than two: small function words that are not in the sentence
  ['de', 'que', 'lo', 'se', 'en', 'a'].forEach(w => { if (extra.length < 2) add(w); });
  const distract = extra.slice(0, 4);
  return { words, distract, tiles: shuffle(words.map(t => ({ t, d: false })).concat(distract.map(t => ({ t, d: true })))) };
}
function renderBuilder(card, item, stage) {
  curCard = card;
  const p = prog(card.id, item.side);
  const sent = builderSentence(card, p);
  const { tiles } = builderTiles(card, sent);
  const area = $('cardArea');
  area.innerHTML = `<div class="card build">${topHTML(stage, false)}${VERDICT_SLOT}
    <div class="hero"><div class="sentence de">${hl(sent.de)}</div></div>
    <div class="build-line" aria-label="Dein Satz"></div>
    <div class="answer" hidden></div>${(state.meta.builds || 0) < 3 ? '<div class="flip-hint">Wörter antippen, in der richtigen Reihenfolge</div>' : ''}</div>
    <div class="bank">${tiles.map((x, i) => `<button class="tile" data-i="${i}">${esc(x.t)}</button>`).join('')}</div>
    <div class="actions"><button class="act-check" disabled>Prüfen</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent);
  const line = root.querySelector('.build-line'), bank = area.querySelector('.bank');
  const check = area.querySelector('.act-check');
  const picked = [];   // tile indices in order
  const paint = () => {
    line.innerHTML = picked.map(i => `<button class="tile in" data-j="${i}">${esc(tiles[i].t)}</button>`).join('');
    bank.querySelectorAll('.tile').forEach(b => b.classList.toggle('used', picked.includes(+b.dataset.i)));
    check.disabled = !picked.length;
  };
  let done = false;
  bank.onclick = ev => { const b = ev.target.closest('.tile'); if (done || !b || b.classList.contains('used')) return; picked.push(+b.dataset.i); paint(); };
  line.onclick = ev => { const b = ev.target.closest('.tile'); if (done || !b) return; picked.splice(picked.indexOf(+b.dataset.j), 1); paint(); };
  check.onclick = () => {
    if (done) return; done = true;
    state.meta.builds = (state.meta.builds || 0) + 1;
    const h = root.querySelector('.flip-hint'); if (h) h.remove();
    const built = picked.map(i => tiles[i].t).join(' ');
    const correct = norm(built) === norm(plain(sent.es));
    const st = session.stats;
    if (correct) st.right++; else st.wrong++;
    if (item.kind === 'review') { rate(card.id, item.side, correct, 'clueless'); if (!correct) requeue(item, 4, 'practice'); }
    else if (!correct) requeue(item, 4, 'practice');
    root.querySelector('.verdict').innerHTML = verdictHTML(correct ? 'correct' : 'wrong');
    line.classList.add(correct ? 'good' : 'bad');
    bank.remove();
    const ans = root.querySelector('.answer');
    ans.innerHTML = esHTML(sent.es, 'tr') + `<div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>`;
    ans.hidden = false;
    bindCard(root, card, sent);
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
  const front = dir === 'es_de' ? esHTML(sent.es) + personHint(card)
    : `<div class="sentence">${hl(sent.de)}</div>${verbHint(card)}`;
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
  const flip = () => {
    if (flipped) return; flipped = true;
    state.meta.flips = (state.meta.flips || 0) + 1; saveState();
    const ans = root.querySelector('.answer');
    ans.innerHTML = (dir === 'es_de' ? `<div class="sentence tr">${hl(sent.de)}</div>` : esHTML(sent.es, 'tr')) + explainHTML(card, sent);
    ans.hidden = false;
    bindCard(ans, card, sent);
    const h = root.querySelector('.flip-hint'); if (h) h.remove();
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
  show('session'); nextPlace();
}
function nextPlace() {
  if (session.pos >= session.queue.length) {
    const s = session.stats;
    $('doneEmoji').textContent = '⚡'; $('doneTitle').textContent = 'Eingestuft'; $('doneReview').hidden = true;
    $('doneText').textContent = `${s.retired} aussortiert · ${s.sure} ziemlich sicher · ${s.learn} zum Lernen`;
    session = null; show('done'); return;
  }
  updateProgress();
  const card = byId[session.queue[session.pos].id];
  curCard = card;
  const area = $('cardArea');
  area.innerHTML = `<div class="card place">${topHTML(null)}${VERDICT_SLOT}
    <div class="swipe-label yes">KENN ICH</div><div class="swipe-label no">LERNEN</div>
    <div class="hero">${esHTML(card.anchor.es)}
    <div class="place-de">${hl(card.anchor.de)}</div></div>
    <div class="flip-hint">← lernen · kenn ich →</div></div>
    <div class="actions place"><button class="act-no" data-p="learn">Lernen</button><button class="act-known" data-p="sure">Ziemlich sicher</button><button class="act-yes" data-p="retire">Kenn ich</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, card.anchor);
  const decide = what => {
    const s = session.stats;
    if (what === 'retire') { retire(card.id, 'p'); s.retired++; }
    else if (what === 'sure') { setStage(card.id, 'p', SURE_STEP); saveState(); s.sure++; }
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
  $('konjBtn').onclick = startKonjSession;
  $('doneReview').onclick = startReviewSession;
  $('placeBtn').onclick = startPlacement;
  $('themeBtn').onclick = () => { renderThemeList(themeOfDay()); show('themes'); };
  $('marksBtn').onclick = () => { renderMarks(); show('marks'); };
  $('moreBtn').onclick = () => { renderHome(); show('more'); };
  $('retiredBtn').onclick = () => { renderRetired(); show('retired'); };
  document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => { renderHome(); show(b.dataset.back || 'home'); });
  $('quitBtn').onclick = () => { session = null; renderHome(); show('home'); };
  $('doneBtn').onclick = () => { renderHome(); show('home'); };
  $('newMinus').onclick = () => { state.settings.newPerDay = Math.max(5, state.settings.newPerDay - 5); saveState(); renderHome(); };
  $('newPlus').onclick = () => { state.settings.newPerDay = Math.min(100, state.settings.newPerDay + 5); saveState(); renderHome(); };
  $('slowToggle').onclick = () => { state.settings.slow = !state.settings.slow; saveState(); renderHome(); };
  $('exportBtn').onclick = exportProgress;
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = e => { if (e.target.files[0]) importProgress(e.target.files[0]); e.target.value = ''; };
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

wire();
loadData().then(() => { renderHome(); show('home'); })
  .catch(e => { console.error(e); $('footer').textContent = 'Daten konnten nicht geladen werden.'; });

// test hook
window.__calichino = { get state() { return state; }, get cards() { return cards; }, get session() { return session; }, today, marksText, migrate, newUnits, streak, themeOfDay, get themes() { return themes; }, startNewSession, startReviewSession,
  startKonjSession, reviewQueue, konjDue, konjNew, stageOf, setStage, builderTiles, INTERVAL, STEPS };
})();
