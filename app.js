/* Calichino – offline Spanish trainer. Plain JS, no dependencies. */
(function () {
'use strict';

const APP_VERSION = '1.1.0';
const STORE_KEY = 'calichino.state.v1';
const DECKS = {
  verben:    { label: 'Verben' },
  wortschatz:{ label: 'Wortschatz' },
  caliche:   { label: 'Caliche & Idiome' }
};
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
let state = loadState();
let session = null;

function defaultState() {
  return {
    v: 1,
    cards: {},  // id -> {s:stage, d:dueDay, r:reps, l:lapses, nm:nearMiss, cl:clueless, x:retired(1), seen:day}
    meta: { newDay: -1, newCount: 0, knownPacks: [] },
    settings: { newPerDay: 15, decks: ['verben', 'wortschatz', 'caliche'], slow: false }
  };
}
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.v === 1) {
      const d = defaultState();
      return { ...d, ...s, meta: { ...d.meta, ...s.meta }, settings: { ...d.settings, ...s.settings } };
    }
  } catch (e) {}
  return defaultState();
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
function prog(id) { return state.cards[id]; }
function isNew(id) { const p = prog(id); return !p || !p.s; }
function isRetired(id) { const p = prog(id); return !!(p && p.x); }
function activeCards() { const ds = state.settings.decks; return cards.filter(c => ds.includes(c.deck) && !isRetired(c.id)); }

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
function dueCards() { const t = today(); return activeCards().filter(c => { const p = prog(c.id); return p && p.s && p.d <= t; }); }
function newCards() {
  const list = activeCards().filter(c => isNew(c.id));
  // round-robin across decks so a session mixes Verben / Wortschatz / Caliche
  const groups = {};
  list.forEach(c => (groups[c.deck] = groups[c.deck] || []).push(c));
  const keys = Object.keys(groups), mixed = [];
  for (let i = 0; mixed.length < list.length; i++) keys.forEach(k => { if (groups[k][i]) mixed.push(groups[k][i]); });
  // easier / more frequent cards first (rank 1 = leicht … 5 = schwer); stable sort keeps the deck mix
  mixed.sort((a, b) => (a.rank || 3) - (b.rank || 3));
  // cards flagged "lernen" in placement come first
  const flagged = c => prog(c.id) && prog(c.id).q;
  return mixed.filter(flagged).concat(mixed.filter(c => !flagged(c)));
}
function renderHome() {
  const due = dueCards().length;
  const newLeft = Math.max(0, state.settings.newPerDay - newCountToday());
  const newAvail = newCards().length;
  const newNow = Math.min(newLeft, newAvail);
  $('dueNum').textContent = due + newNow;
  $('dueSub').textContent = due + ' Wiederholungen · ' + newNow + ' neue';
  $('startBtn').disabled = (due + newNow) === 0;
  $('startBtn').textContent = (due + newNow) ? 'Lernen starten' : 'Alles erledigt für heute ✓';
  $('newPerDay').textContent = state.settings.newPerDay;
  $('newTodayInfo').textContent = 'heute schon ' + newCountToday() + ' neue · ' + newAvail + ' noch unbekannt';
  $('slowToggle').setAttribute('aria-pressed', state.settings.slow ? 'true' : 'false');
  // deck chips
  const chips = $('deckChips'); chips.innerHTML = '';
  Object.keys(DECKS).forEach(k => {
    const n = cards.filter(c => c.deck === k && !isRetired(c.id)).length;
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
  // stats
  const ac = activeCards(); const counts = { N: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  ac.forEach(c => { const p = prog(c.id); counts[p && p.s ? p.s : 'N']++; });
  const max = Math.max(1, ...Object.values(counts));
  $('stats').innerHTML = ['N', 1, 2, 3, 4, 5, 6].map(k =>
    `<div class="stat"><div class="n">${counts[k]}</div><div class="bar s${k}" style="height:${Math.round(55 * counts[k] / max)}px"></div><div class="l">${k}</div></div>`).join('');
  const retired = cards.filter(c => isRetired(c.id));
  $('retiredCount').textContent = '(' + retired.length + ')';
  if (!$('retiredList').hidden) renderRetired();
  $('footer').textContent = 'Calichino ' + APP_VERSION + ' · ' + cards.length + ' Karten in ' + packsInfo.length + ' Paketen · offline bereit';
}
function renderRetired() {
  const list = $('retiredList');
  const retired = cards.filter(c => isRetired(c.id));
  if (!retired.length) { list.innerHTML = '<div class="muted small">Noch nichts aussortiert.</div>'; return; }
  list.innerHTML = '';
  retired.forEach(c => {
    const row = document.createElement('div'); row.className = 'retired-item';
    row.innerHTML = `<span><b>${esc(c.term)}</b> – ${esc(c.meaning)}</span>`;
    const b = document.createElement('button'); b.textContent = 'Zurückholen';
    b.onclick = () => { delete state.cards[c.id]; saveState(); renderHome(); toast('„' + c.term + '“ ist wieder neu'); };
    row.appendChild(b); list.appendChild(row);
  });
}

// ---------- scheduling ----------
function setStage(id, stage, opts = {}) {
  const p = state.cards[id] || (state.cards[id] = { r: 0, l: 0, nm: 0, cl: 0 });
  const prev = p.s || 0;
  stage = Math.max(1, Math.min(6, stage));
  p.s = stage;
  let days = INTERVAL[stage];
  if (stage === 6 && prev === 6) days = MASTERED_REPEAT;
  if (opts.failed) days = 1;
  p.d = today() + days;
  delete p.q;
  return p;
}
function rate(id, correct, errType) {
  const p = state.cards[id] || (state.cards[id] = { r: 0, l: 0, nm: 0, cl: 0 });
  p.r = (p.r || 0) + 1;
  if (!correct) { p.l = (p.l || 0) + 1; if (errType === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; }
  const s = p.s || 1;
  if (correct) setStage(id, s + 1); else setStage(id, s - 1, { failed: true });
  saveState();
}
function introduce(id) {      // first sight of a new card
  newCountToday(); state.meta.newCount++;
  const p = state.cards[id] || (state.cards[id] = { r: 0, l: 0, nm: 0, cl: 0 });
  p.s = 1; p.d = today() + 1; p.seen = today(); delete p.q;
  saveState();
}
function retire(id) { const p = state.cards[id] || (state.cards[id] = {}); p.x = 1; p.xd = today(); delete p.q; saveState(); }

// ---------- session ----------
function startSession() {
  const due = shuffle(dueCards()).sort((a, b) => prog(a.id).d - prog(b.id).d);
  const left = Math.max(0, state.settings.newPerDay - newCountToday());
  const fresh = newCards().slice(0, left);
  const queue = [];
  let i = 0, j = 0;
  while (i < due.length || j < fresh.length) {   // interleave: 3 reviews, 1 new
    for (let k = 0; k < 3 && i < due.length; k++) queue.push({ id: due[i++].id, kind: 'review' });
    if (j < fresh.length) queue.push({ id: fresh[j++].id, kind: 'new' });
  }
  if (!queue.length) { toast('Heute nichts fällig'); return; }
  session = { queue, pos: 0, total: queue.length, shows: {}, repeats: {}, stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0 } };
  show('session'); next();
}
function requeue(item, offset, kind) {
  const n = session.repeats[item.id] = (session.repeats[item.id] || 0) + 1;
  if (n > MAX_REPEATS_IN_SESSION) return;
  const at = Math.min(session.queue.length, session.pos + offset);
  session.queue.splice(at, 0, { id: item.id, kind: kind || 'practice' });
  session.total++;
}
function next() {
  if (session.pos >= session.queue.length) return finish();
  const item = session.queue[session.pos];
  const card = byId[item.id];
  if (!card || isRetired(item.id)) { session.pos++; return next(); }
  updateProgress();
  const p = prog(card.id);
  const stage = item.kind === 'new' ? 1 : (p && p.s) || 1;
  const shown = session.shows[card.id] = (session.shows[card.id] || 0) + 1;
  const dir = (((p && p.r) || 0) + shown - 1) % 2 === 0 ? 'es_de' : 'de_es';
  if (stage <= 2) renderMC(card, item, dir, stage);
  else renderFlip(card, item, dir, stage);
}
function advance() { session.pos++; next(); }
function updateProgress() {
  $('counter').textContent = Math.min(session.pos + 1, session.total) + '/' + session.total;
  $('progFill').style.width = (100 * session.pos / Math.max(1, session.total)) + '%';
}
function finish() {
  const s = session.stats;
  $('doneText').textContent = `Richtig: ${s.right} · Daneben: ${s.wrong} (knapp: ${s.near})` +
    (s.retired || s.sure ? `\nAussortiert: ${s.retired} · Ziemlich sicher: ${s.sure}` : '') +
    '\n¡Nos vemos mañana!';
  session = null; show('done');
}
function sentenceFor(card, stage, p) {
  if (stage <= 2 || !card.alts || !card.alts.length) return card.anchor;
  return card.alts[((p && p.r) || 0) % card.alts.length];
}
function metaHTML(card, dir, stage, item) {
  const dl = dir === 'es_de' ? 'Verstehen ES → DE' : 'Sagen DE → ES';
  const st = item.kind === 'new' ? '<span class="badge newtag">NEU</span>' : `<span class="badge">Stufe ${stage}</span>`;
  return `<div class="meta"><span class="badge dir">${dl}</span><span class="badge">${esc(DECKS[card.deck] ? DECKS[card.deck].label : card.deck)}</span>${st}</div>`;
}
function verbHint(card) {
  if (!card.verb) return '';
  const v = card.verb;
  return `<div class="hint">${esc(v.inf)} · ${esc(v.tense)} · ${esc(v.person)}</div>`;
}
function explainHTML(card, sent) {
  let h = `<div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>`;
  if (card.verb) h += `<div class="verbtag">${esc(card.verb.inf)} · ${esc(card.verb.tense)} · ${esc(card.verb.person)}</div>`;
  if (card.note) h += `<div class="note">${esc(card.note)}</div>`;
  return h;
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
function knownRowHTML() {
  return `<div class="known-row"><button class="k-retire" data-k="retire">Kenn ich sowieso</button><button class="k-sure" data-k="sure">Ziemlich sicher</button></div>`;
}
function bindKnown(root, card) {
  root.querySelectorAll('[data-k]').forEach(b => b.onclick = ev => {
    ev.stopPropagation();
    newCountToday();
    if (b.dataset.k === 'retire') { retire(card.id); session.stats.retired++; toast('Aussortiert – kommt nie wieder'); }
    else { setStage(card.id, 6); saveState(); session.stats.sure++; toast('Stufe 6 – Wiedervorlage in ~3 Monaten'); }
    // drop pending repeats of this card
    session.queue = session.queue.filter((q, i) => i <= session.pos || q.id !== card.id);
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
      <div class="sentence">${hl(sent.es)}</div>`;
  } else {
    body = `<div class="prompt">Wie heißt das auf Spanisch?</div>
      <div class="sentence">${hl(sent.de)}</div>
      <div class="sentence sec">${gapped(sent.es)}</div>${verbHint(card)}`;
  }
  area.innerHTML = `<div class="card mc">${metaHTML(card, dir, stage, item)}${body}
    ${item.kind === 'new' ? knownRowHTML() : ''}
    ${dir === 'es_de' ? toolsHTML() : ''}
    <div class="answer" hidden></div>
    <div class="opts">${opts.map((o, i) => `<button class="opt" data-i="${i}">${esc(o.t)}</button>`).join('')}</div></div>
    <div class="actions" hidden><button class="act-next">Weiter</button></div>`;
  const root = area.querySelector('.card');
  if (dir === 'es_de') bindTools(root, card, sent);
  if (item.kind === 'new') bindKnown(root, card);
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
    introduce(card.id);
    const p = prog(card.id);
    if (!correct) { p.l = (p.l || 0) + 1; if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
    // stage 1: always repeat later in this session
    requeue(item, correct ? 6 : (err === 'near' ? 2 : 4), 'practice');
  } else if (item.kind === 'review') {
    rate(card.id, correct, err);
    if (!correct) requeue(item, err === 'near' ? 2 : 4, 'practice');
  } else { // practice repeat: no stage change, repeat again if wrong
    if (!correct) {
      const p = prog(card.id); if (p) { if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
      requeue(item, err === 'near' ? 2 : 4, 'practice');
    }
  }
}

// --- flip card ---
function renderFlip(card, item, dir, stage) {
  const p = prog(card.id);
  const sent = sentenceFor(card, stage, p);
  const area = $('cardArea');
  const front = dir === 'es_de'
    ? `<div class="prompt">Was bedeutet das? Sag es dir im Kopf.</div><div class="sentence">${hl(sent.es)}</div>`
    : `<div class="prompt">Wie sagst du das auf Spanisch?</div><div class="sentence">${hl(sent.de)}</div>${verbHint(card)}`;
  area.innerHTML = `<div class="card flip">${metaHTML(card, dir, stage, item)}
    <div class="swipe-label yes">GEWUSST</div><div class="swipe-label no">NOCHMAL</div>
    ${front}${dir === 'es_de' ? toolsHTML() : ''}
    <div class="answer" hidden></div>
    <div class="tap-hint">Tippen zum Umdrehen · wischen ← nochmal / gewusst →</div></div>
    <div class="actions"><button class="act-no">← Nochmal</button><button class="act-yes">Gewusst →</button></div>`;
  const root = area.querySelector('.card');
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
    else { rate(card.id, knew, 'clueless'); if (!knew) requeue(item, 5, 'practice'); }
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
  const list = newCards().filter(c => !(prog(c.id) && prog(c.id).q)).slice(0, 40);
  if (!list.length) { toast('Keine unbekannten Karten mehr zum Einstufen'); return; }
  session = { placement: true, queue: list.map(c => ({ id: c.id, kind: 'place' })), pos: 0, total: list.length, shows: {}, repeats: {},
    stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0, learn: 0 } };
  show('session'); nextPlace();
}
function nextPlace() {
  if (session.pos >= session.queue.length) {
    const s = session.stats;
    $('doneText').textContent = `Aussortiert: ${s.retired}\nZiemlich sicher (Stufe 6): ${s.sure}\nZum Lernen vorgemerkt: ${s.learn}`;
    session = null; show('done'); return;
  }
  updateProgress();
  const card = byId[session.queue[session.pos].id];
  const area = $('cardArea');
  area.innerHTML = `<div class="card place"><div class="meta"><span class="badge dir">Einstufen</span><span class="badge">${esc(DECKS[card.deck].label)}</span></div>
    <div class="swipe-label yes">KENN ICH</div><div class="swipe-label no">LERNEN</div>
    <div class="prompt">Kennst du das Markierte?</div>
    <div class="sentence">${hl(card.anchor.es)}</div>
    <div class="place-de">${hl(card.anchor.de)}</div>
    <div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>
    ${toolsHTML()}
    <div class="tap-hint">Wischen: ← lernen / kenn ich sowieso →</div></div>
    <div class="actions"><button class="act-no" data-p="learn">Lernen</button><button class="act-known" data-p="sure">Ziemlich sicher</button><button class="act-yes" data-p="retire">Kenn ich sowieso</button></div>`;
  const root = area.querySelector('.card');
  bindTools(root, card, card.anchor);
  const decide = what => {
    const s = session.stats;
    if (what === 'retire') { retire(card.id); s.retired++; }
    else if (what === 'sure') { setStage(card.id, 6); saveState(); s.sure++; }
    else { const p = state.cards[card.id] || (state.cards[card.id] = {}); p.q = 1; saveState(); s.learn++; }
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
      state = { ...defaultState(), ...obj.state };
      saveState(); renderHome(); toast('Sicherung geladen ✓');
    } catch (e) { toast('Das ist keine gültige Calichino-Sicherung'); }
  };
  r.readAsText(file);
}

// ---------- wiring ----------
function wire() {
  $('startBtn').onclick = startSession;
  $('placeBtn').onclick = startPlacement;
  $('quitBtn').onclick = () => { session = null; renderHome(); show('home'); };
  $('doneBtn').onclick = () => { renderHome(); show('home'); };
  $('newMinus').onclick = () => { state.settings.newPerDay = Math.max(0, state.settings.newPerDay - 5); saveState(); renderHome(); };
  $('newPlus').onclick = () => { state.settings.newPerDay = Math.min(100, state.settings.newPerDay + 5); saveState(); renderHome(); };
  $('slowToggle').onclick = () => { state.settings.slow = !state.settings.slow; saveState(); renderHome(); };
  $('exportBtn').onclick = exportProgress;
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = e => { if (e.target.files[0]) importProgress(e.target.files[0]); e.target.value = ''; };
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
window.__calichino = { get state() { return state; }, get cards() { return cards; }, get session() { return session; }, today };
})();
