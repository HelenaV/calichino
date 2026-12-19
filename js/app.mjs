/* Calingo – offline Spanish trainer. Plain JS, no dependencies. */
import { APP_VERSION } from './version.mjs';
import { speakSpanish, stopSpeech } from './audio/speech.mjs';
import { loadCatalog } from './data/catalog.mjs';
import { DEFAULT_LOCALE as DATA_LOCALE, localizeCard, localizeTheme } from './data/localize.mjs';
import { applyStaticI18n, getLocale, normalizeLocale, setLocale, t } from './i18n/index.mjs';
import { SIDES, decodeBackup, encodeBackup, legacyV3State } from './storage/progress-codec.mjs';
import { backupBeforeImport, loadProgress, saveProgress } from './storage/progress.mjs';
import { createLogStore, exportLogPayload as buildLogExport, localISO } from './storage/log-store.mjs';
import { createReportStore } from './storage/report-store.mjs';
import { clearTestProfileStorage, getActiveProfile, isTestProfile, setActiveProfile, storageKey } from './storage/profile.mjs';
import { createDeliveryState } from './network/delivery-state.mjs';
import { createLogUpload } from './network/log-upload.mjs';
import { createReportUpload } from './network/report-upload.mjs';
import { kindOf, passiveOnly } from './learning/card-kinds.mjs';
import { defaultThemeForLevel, planDailyRound, resolveActiveTheme, switchActiveTheme, themeDone, themeProgress } from './learning/daily-round.mjs';
import { newPlacement, recordPlacementAnswer } from './learning/placement.mjs';
import { countsForStreak, DAY_CUTOFF_HOURS, studyDay, streakOf } from './learning/day.mjs';
import { dailyCardTarget, dayAnswers, daySeconds, goalMinutes, goalReached } from './learning/study-time.mjs';
import * as progress from './learning/progress.mjs';
import * as planner from './learning/planner.mjs';
import { createSessionController } from './session/controller.mjs';
import * as round from './session/round.mjs';
import { builderAccepted, builderJudge, builderLevel, builderMatches, builderParts, builderSentence,
  builderSentences, builderTiles as makeBuilderTiles, foldKey, NEAR_MIN_TILES, spellingVariants,
  tokDist, withTarget } from './learning/exercises/builder.mjs';
import { isGenuineNear } from './learning/exercises/mc.mjs';
import { sigJudge } from './learning/exercises/sig.mjs';
import { synJudge, synTiles as makeSynTiles } from './learning/exercises/syn.mjs';
import { esc } from './ui/html.mjs';
import { renderQView as showQView, renderReview as showReview } from './ui/review.mjs';
import { renderCard as showCard, renderDone as showDone, updateBackBtn,
  updateProgress as showProgress } from './ui/session-view.mjs';

const { STEPS, INTERVAL, stageOf } = progress;

// learning packs (v1.5): what a card IS, independent of the source file it came from.
// Caliche is not a pack, just a flag/icon on the card. Literatur = passive-only reading words.
const DECKS = {
  vokabel:     { label: 'deck.vokabel' },
  wendung:     { label: 'deck.wendung' },
  konjugation: { label: 'deck.konjugation' },
  synonym:     { label: 'deck.synonym', icon: '≈' },
  literatur:   { label: 'deck.literatur' }
};

// ---------- state ----------
let cards = [];          // all cards (flattened from packs)
let byId = {};
let packsInfo = [];
let themes = [];         // [{id, emoji, title, focus, count}] from index.json
const profile = getActiveProfile();
const testProfile = profile === 'test';
let { state, needsSave } = loadProgress(Object.keys(DECKS), undefined, APP_VERSION, profile);
let session = null;
let catalogReady = false;
let homeDay;
let dayChangeTimer;

function saveState() {
  const saved = saveProgress(state, undefined, profile);
  if (!saved) toast(t('backup.saveFailed'));
  return saved;
}

function today() { return studyDay(Date.now()); }
function newCountToday() {
  if (state.meta.newDay !== today()) { state.meta.newDay = today(); state.meta.newCount = 0; }
  return state.meta.newCount;
}

// ---------- data loading (pack index) ----------
function updateChoices(selector, dataKey, value) {
  document.querySelectorAll(selector).forEach(button => {
    const active = button.dataset[dataKey] === String(value);
    button.classList.toggle('on', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function applySettingsLocale() {
  const locale = normalizeLocale(state.settings.locale);
  setLocale(locale);
  applyStaticI18n(document, locale);
  updateChoices('[data-locale]', 'locale', locale);
  $('localeNote').hidden = locale !== 'en';
}

function localizeLoadedCatalog(locale) {
  cards = cards.map(card => localizeCard(card, locale));
  byId = Object.assign(Object.create(null), Object.fromEntries(cards.map(card => [card.id, card])));
  themes = themes.map(theme => localizeTheme(theme, locale));
}

function chooseLocale(locale) {
  if (locale === getLocale()) return;
  state.settings.locale = locale;
  saveState();
  applySettingsLocale();
  localizeLoadedCatalog(getLocale());
  renderHome();
}

async function loadData() {
  const locale = getLocale();
  const catalog = await loadCatalog({
    locale,
    fetch: (url, options) => fetch(url, options),
    caches: globalThis.caches,
    baseUrl: document.baseURI,
    locks: navigator.locks
  });
  if (catalog.status === 'failed') {
    cards = []; byId = {}; packsInfo = []; themes = [];
    console.error(catalog.reason);
    return;
  }
  ({ cards, byId, packsInfo, themes } = catalog);
  if (locale !== getLocale()) localizeLoadedCatalog(getLocale());
  // announce new packs
  const known = state.meta.knownPacks || [];
  const fresh = packsInfo.filter(p => !known.includes(p.id));
  if (known.length && fresh.length) {
    const titles = fresh.map(pack => pack.i18n?.[getLocale()]?.title ?? pack.title).join(', ');
    toast(t('home.newPacks', { titles }));
  }
  const ids = packsInfo.map(p => p.id);
  if (needsSave || ids.length !== known.length || ids.some((id, i) => id !== known[i])) {
    state.meta.knownPacks = ids;
    if (saveState()) needsSave = false;
  }
  return catalog.index;
}

// ---------- helpers ----------
const $ = id => document.getElementById(id);
function shuffle(a) { return planner.shuffle(a, () => Math.random()); }
function builderTiles(card, sent) { return makeBuilderTiles(card, sent, shuffle); }
function synTiles(card) { return makeSynTiles(card, shuffle); }
function show(id) {
  stopSpeech();
  const toast = $('toast');
  if (toast && id !== 'session') toast.classList.remove('show');
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  const badge = $('testBadge');
  const host = $(id).querySelector('[data-badge-host]');
  badge.hidden = !testProfile || !host;
  if (!badge.hidden) host.appendChild(badge);
  if (id === 'home' && catalogReady && homeDay !== today()) renderHome();
  $(id).scrollTop = 0;
  window.scrollTo(0, 0);
}
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
function prog(id, side) { const e = state.cards[id]; return e ? e[side] : undefined; }
function ensure(id, side) {
  const e = state.cards[id] || (state.cards[id] = {});
  return e[side] || (e[side] = { r: 0, l: 0, nm: 0, cl: 0 });
}
function isNew(id, side) { return progress.isNew(prog(id, side)); }
function isRetired(id, side) { return progress.isRetired(prog(id, side)); }
function fullyRetired(id) { return isRetired(id, 'p') && (passiveOnly(byId[id]) || isRetired(id, 'a')); }
function learningContext(day) {
  return { cards, progress: state.cards, settings: state.settings, meta: state.meta, plan: state.plan, themes, byId, day };
}
function activeCards() { return planner.activeCards(learningContext()); }
function konjAllCards() { return planner.konjAllCards(learningContext()); }
function unitKey(u) { return planner.unitKey(u); }

// ---------- speech ----------
function speak(text, slow) {
  if (speakSpanish(text, { slow: slow || state.settings.slow }) === false) toast(t('speech.unsupported'));
}
// ---------- home ----------
function dueUnits() { return planner.dueUnits(learningContext(today())); }
function activeReady(id) { return progress.activeReady(prog(id, 'p'), today()); }
function newUnits(allDecks) { return planner.newUnits(learningContext(today()), allDecks); }
function currentDailyRound(ctx, extra = false) {
  const activeThemeId = resolveActiveTheme(ctx);
  return { activeThemeId, ...planDailyRound(ctx, { activeThemeId, extra }) };
}
function dailyGoalProgress(day) {
  const { meta: { days }, plan } = state;
  const goal = goalMinutes(plan);
  const minutes = Math.min(goal, Math.floor(daySeconds(days, day) / 60));
  return { minutes, goal, reached: goalReached(days, day, plan) };
}
function renderHome() {
  const { days } = state.meta;
  const day = today();
  homeDay = day;
  const st = streak(day);
  $('streakSummary').hidden = st <= 7;
  $('streakNum').textContent = st > 7 ? st : '';
  if (st > 7) {
    const label = t('streak.days', { n: st }) +
      (state.meta.best > st ? t('streak.record', { n: state.meta.best }) : '');
    $('streakSummary').setAttribute('aria-label', label);
    $('streakSummary').title = label;
  }
  let dots = '';
  for (let d = day - 6; d <= day; d++) {
    const lit = countsForStreak(days, d, state.plan);
    dots += `<span class="dot ${lit ? 'n' : ''} ${d === day ? 'today' : ''}">${lit ? '🔥' : ''}${days[d]?.r ? '<i>✓</i>' : ''}</span>`;
  }
  $('streakDots').innerHTML = dots;
  const ctx = learningContext(day);
  const activeThemeId = resolveActiveTheme(ctx);
  const active = themes.find(entry => entry.id === activeThemeId);
  $('themeEmoji').textContent = active?.emoji || '';
  $('themeTitle').textContent = active?.title || t('home.newCards');
  $('themeFocus').textContent = active?.focus || '';
  const answered = dayAnswers(days, day);
  const target = dailyCardTarget(days, day, state.plan);
  const count = `${answered}/${target}`;
  const filled = Math.min(answered, target);
  $('dailyProgressCount').textContent = count;
  $('dailyProgress').setAttribute('aria-valuetext', count);
  $('dailyProgress').setAttribute('aria-valuemax', target);
  $('dailyProgress').setAttribute('aria-valuenow', filled);
  $('dailyProgressFill').style.width = (100 * filled / target) + '%';
  $('homeThemeComplete').hidden = !active || !themeDone(ctx, activeThemeId);
  $('startBtn').disabled = !catalogReady;
  $('startBtn').textContent = t(answered === 0 ? 'home.start' : answered < target ? 'home.continue' : 'home.morePractice');

  updateChoices('[data-goal]', 'goal', goalMinutes(state.plan));
  $('slowToggle').setAttribute('aria-pressed', state.settings.slow ? 'true' : 'false');
  $('ttsToggle').setAttribute('aria-pressed', String(state.settings.tts !== false));
  const autoUpload = !testProfile && autoUploadEnabled();
  $('autoUploadToggle').setAttribute('aria-pressed', String(autoUpload));
  $('logHint').textContent = t(testProfile ? 'test.uploadsOff' : autoUpload ? 'log.automaticHint' : 'log.manualHint');
  // deck chips (Konjugation has its own practice round)
  const chips = $('deckChips'); chips.innerHTML = '';
  Object.keys(DECKS).filter(k => k !== 'konjugation').forEach(k => {
    const n = cards.filter(c => kindOf(c) === k && !c.modo && !fullyRetired(c.id)).length;
    const b = document.createElement('button');
    b.className = 'chip' + (state.settings.kinds.includes(k) ? ' on' : '');
    b.innerHTML = (DECKS[k].icon ? '<span class="chip-ic" aria-hidden="true">' + DECKS[k].icon + '</span> ' : '') + esc(t(DECKS[k].label)) + ' <small>' + n + '</small>';
    b.onclick = () => {
      const ds = state.settings.kinds;
      if (ds.includes(k)) { if (ds.length > 1) ds.splice(ds.indexOf(k), 1); else toast(t('more.keepDeck')); }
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
  $('stats').innerHTML = rows.map(r => `<div class="stats-row"><div class="stats-label">${esc(t('side.' + r.side))}</div><div class="stats">` +
    ['N', 1, 2, 3].map(k =>
      `<div class="stat"><div class="n">${r.counts[k]}</div><div class="bar s${k}" style="height:${Math.round(34 * r.counts[k] / max)}px"></div><div class="sl">${esc(t('stage.' + k))}</div></div>`).join('') + '</div></div>').join('');
  $('retiredCount').textContent = retiredUnits().length;
  renderMarks();
  $('footer').textContent = t('home.footer', { version: APP_VERSION, n: cards.length });
  updateLogStats();
  renderOnboarding();
  updateChoices('#testPresets [data-level]', 'level', state.plan.level);
}
const VERB_PACK_EMOJI = { Presente: '⚡', Futuro: '🚀', Indefinido: '🔥', Imperfecto: '🕰️', all: '🔁' };

function themeButton(emoji, title, subtitle, count) {
  const button = document.createElement('button');
  button.className = 'theme-item';
  button.innerHTML = `<span class="te" aria-hidden="true">${esc(emoji)}</span><span class="tt"><b>${esc(title)}</b><small>${esc(subtitle)}</small></span><span class="tc">${esc(count)}</span>`;
  return button;
}

function renderThemeList(cur, ctx) {
  const list = $('themeList');
  list.innerHTML = `
    <section class="theme-section" aria-labelledby="themeVerbsTitle">
      <h3 class="theme-section-head" id="themeVerbsTitle">${esc(t('theme.verbsTitle'))}</h3>
      <p class="theme-section-sub">${esc(t('theme.verbsSubtitle'))}</p>
    </section>
    <section class="theme-section" aria-labelledby="themeTopicsTitle">
      <h3 class="theme-section-head" id="themeTopicsTitle">${esc(t('theme.topicsTitle'))}</h3>
    </section>`;
  const [verbSection, topicSection] = list.children;
  const verbCards = cards.filter(card => card.pack === 'verben-01');
  for (const pack of [...planner.VERB_TENSE_ORDER, 'all']) {
    const tense = pack === 'all' ? null : pack;
    const packCards = tense ? verbCards.filter(card => card.verb?.tense === tense) : verbCards;
    const seen = packCards.filter(card => !isNew(card.id, 'a')).length;
    const button = themeButton(VERB_PACK_EMOJI[pack], t(`theme.verbTitle.${pack}`),
      t(`theme.verbSubtitle.${pack}`), `${seen}/${packCards.length}`);
    button.dataset.verbPack = pack;
    button.disabled = !konjDue(tense).length && !konjNew(tense).length;
    button.onclick = () => startKonjSession(tense);
    verbSection.appendChild(button);
  }

  const modoDueCount = MODOS.reduce((total, { id }) => total + modoDue(id).length, 0);
  const modoCount = modoDueCount ? t('home.dueCount', { n: modoDueCount }) :
    t('theme.modoCount', { n: MODOS.reduce((total, { id }) => total + modoCards(id).length, 0) });
  const modosButton = themeButton('🎭', t('moods.title'), t('theme.modoSubtitle'), modoCount);
  modosButton.id = 'themesModosBtn';
  modosButton.dataset.verbPack = 'modos';
  modosButton.onclick = () => { renderModos(); show('modos'); };
  verbSection.appendChild(modosButton);

  themes.forEach(theme => {
    const { seen, total } = themeProgress(ctx, theme.id);
    const b = themeButton(theme.emoji, theme.title, theme.focus, `${seen}/${total}`);
    b.dataset.theme = theme.id;
    if (cur === theme.id) {
      b.classList.add('on');
      b.setAttribute('aria-current', 'true');
    }
    b.onclick = () => {
      const day = today();
      state.meta.themePick = { day, id: theme.id };
      switchActiveTheme(state, theme.id, day);
      state.plan.manualTheme = true;
      saveState(); renderHome(); show('home');
    };
    topicSection.appendChild(b);
  });
}
function openThemes(from = 'home') {
  const ctx = learningContext(today());
  renderThemeList(resolveActiveTheme(ctx), ctx);
  $('themes').querySelector('[data-back]').dataset.back = from;
  show('themes');
}
function retiredUnits() {
  const out = [];
  cards.forEach(c => SIDES.forEach(side => {
    if (isRetired(c.id, side) && !prog(c.id, side)?.auto) out.push({ c, side });
  }));
  return out;
}
function renderRetired() {
  const list = $('retiredList');
  const retired = retiredUnits();
  if (!retired.length) { list.innerHTML = `<div class="empty">${esc(t('retired.empty'))}</div>`; return; }
  list.innerHTML = '';
  retired.forEach(({ c, side }) => {
    const row = document.createElement('div'); row.className = 'item';
    row.innerHTML = `<span><b>${esc(c.term)}</b> – ${esc(c.meaning)}<br><small>${esc(t('side.' + side))}</small></span>`;
    const b = document.createElement('button'); b.textContent = t('retired.restore');
    b.onclick = () => { delete state.cards[c.id][side]; saveState(); renderHome(); renderRetired(); toast(t('retired.restored')); };
    row.appendChild(b); list.appendChild(row);
  });
}


// ---------- usage log and report delivery ----------
const getStorage = () => localStorage;
const getIndexedDB = () => window.indexedDB;
const currentDate = () => new Date();
const logStore = createLogStore({
  getStorage, getIndexedDB, currentDate, profile,
  getSessionId: () => session?.sid,
  schedule: (callback, delay) => setTimeout(callback, delay)
});
const { append: logEvent, listAll: logAll, clear: logClearAll } = logStore;
const reportStore = createReportStore({ getStorage, getIndexedDB, profile });
const reportQueue = { all: reportStore.list, add: reportStore.enqueue, clear: reportStore.clear };

const uploadsBlocked = () => testProfile || isTestProfile();
const deliveryStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const delivery = createDeliveryState({
  getStorage: () => uploadsBlocked() ? deliveryStorage : getStorage(), currentDate,
  fetch: (...args) => fetch(...args),
  now: () => Date.now(),
  randomUUID: () => crypto.randomUUID(),
  random: () => Math.random(),
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  getOrigin: () => location.origin
});
const { autoUploadEnabled, setAutoUploadEnabled, deviceId: uploadDeviceId } = delivery;
const logUpload = createLogUpload({ delivery, logStore, appVersion: APP_VERSION, uploadsBlocked });
const reportUpload = createReportUpload({
  delivery, reportStore, appVersion: APP_VERSION, logEvent, uploadsBlocked,
  notifySent: () => toast(t('report.sent'))
});
const { run: maybeUploadLog } = logUpload;
const { run: reportUploadRun } = reportUpload;

const logVersionKey = storageKey('calichino.lastVersion', profile);
let _logLeft = false;

function newSid() {
  try { return crypto.randomUUID(); } catch (e) { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
}

async function exportLogPayload() {
  const events = await logAll();
  const date = currentDate();
  return buildLogExport(events, { appVersion: APP_VERSION, cards: cards.length, date });
}
async function exportLog() {
  try {
    const { name, payload } = await exportLogPayload();
    const data = JSON.stringify(payload);
    try {
      const file = new File([data], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: t('log.shareTitle') });
        return;
      }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    toast(t('log.saved'));
  } catch (e) { toast(t('log.exportFailed')); }
}
function formatLogSize(n, bytes) {
  const size = bytes < 1024 ? bytes + ' B'
    : bytes < 1048576 ? (Math.round(bytes / 102.4) / 10) + ' KB'
    : (Math.round(bytes / 104857.6) / 10) + ' MB';
  const num = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, getLocale() === 'en' ? ',' : '.');
  return t('log.size', { count: n, n: num, size });
}
async function updateLogStats() {
  try {
    const el = $('logStats');
    if (!el) return;
    const events = await logAll();
    const bytes = new Blob([JSON.stringify(events)]).size;
    el.textContent = events.length ? formatLogSize(events.length, bytes) : t('log.empty');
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
  const theme = themes.find(x => x.id === ids[0]);
  return theme ? localizeTheme(theme, DATA_LOCALE).title : ids[0];
}
function answerMs() { return Math.max(0, Date.now() - ((session && session.shownAt) || Date.now())); }
function bootLog() {
  try {
    logStore.open();
    let prev = null;
    try { prev = localStorage.getItem(logVersionKey); } catch (e) {}
    if (prev && prev !== APP_VERSION) logEvent('app_update', { from: prev, to: APP_VERSION });
    try { localStorage.setItem(logVersionKey, APP_VERSION); } catch (e) {}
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

function uploadLater(reason) { setTimeout(() => { maybeUploadLog(reason); reportUploadRun(); }, 1500); }
function wireUpload() {
  try {
    window.addEventListener('online', () => uploadLater('online'));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') uploadLater('visible'); });
  } catch (e) {}
}

// ---------- scheduling ----------
function storeRecord(id, side, record) {
  const e = state.cards[id] || (state.cards[id] = {});
  e[side] = record;
}
function setStage(id, side, stage, opts = {}) {
  const { record, event } = progress.stageRecord(prog(id, side), stage, opts, today());
  storeRecord(id, side, record);
  if (event) logEvent('stage', { id, side, ...event });
  return record;
}
function rate(id, side, correct, errType, opts) {
  const day = today();
  const { record, event } = progress.applyOutcome(prog(id, side), { correct, errType, opts }, day);
  storeRecord(id, side, record);
  if (event) logEvent('stage', { id, side, ...event });
  const retired = progress.autoRetirePassive(state.cards[id], byId[id], { side, correct, opts }, day);
  if (retired) {
    storeRecord(id, 'p', retired.record);
    logEvent('stage', { id, side: 'p', ...retired.event });
  }
  saveState();
}
function introduce(id, side, noCount) {      // first sight of a new unit
  if (!noCount) { newCountToday(); state.meta.newCount++; }
  const { record } = progress.introduceRecord(prog(id, side), today());
  storeRecord(id, side, record);
  saveState();
}
function retire(id, side) {
  const { record, event } = progress.retireRecord(prog(id, side), today());
  storeRecord(id, side, record);
  saveState();
  logEvent('stage', { id, side, ...event });
}

// ---------- session ----------
// The controller still passes German messages to its toast callback.
const SESSION_TOAST_KEYS = new Map([
  'session.noNewCards', 'session.nothingDueToday', 'session.allFormsLearned',
  'home.allLearned'
].map(key => [t(key, {}, DATA_LOCALE), key]));
const sessionController = createSessionController({
  getSession: () => session,
  setSession: value => {
    session = value;
    if (session) session.activeThemeId = resolveActiveTheme(learningContext(today()));
  },
  newSid, now: () => Date.now(), rng: () => Math.random(),
  newSessionUnits, reviewQueue, konjDue, konjNew, modoDue, modoNew, dueUnits,
  introSeen, hasIntro: m => INTRO[m], openIntro, getCard: id => byId[id], prog, isRetired,
  mixOf, sessionTheme, dirLabel, typeLabel, themeLabel,
  logEvent, toast: message => toast(t(SESSION_TOAST_KEYS.get(message) ?? message)),
  show, markDay, recordStudyAnswer, recordFirstAnswer, saveState, bumpRender, updateProgress,
  isHidden: () => document.visibilityState === 'hidden' || !$('session').classList.contains('active'),
  renderCard, renderQView, renderReview, showLive, renderHome, renderDone
});

function recordFirstAnswer(entry) {
  if (!state.plan.placement?.active || !entry.verdict) return;
  const ok = entry.verdict === 'correct' || entry.verdict === 'almost';
  state.plan = recordPlacementAnswer(learningContext(today()), ok);
}

function wireStudyTimer() {
  const { pauseStudyTimer, resumeStudyTimer } = sessionController;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') pauseStudyTimer();
    else resumeStudyTimer();
  });
  window.addEventListener('pagehide', pauseStudyTimer);
  window.addEventListener('pageshow', resumeStudyTimer);
}

function refreshAtStudyDayChange() {
  clearTimeout(dayChangeTimer);
  const now = Date.now();
  if ($('home').classList.contains('active') && homeDay !== studyDay(now)) renderHome();
  const boundary = new Date(now);
  boundary.setHours(DAY_CUTOFF_HOURS, 0, 0, 0);
  if (boundary.getTime() <= now) boundary.setDate(boundary.getDate() + 1);
  dayChangeTimer = setTimeout(refreshAtStudyDayChange, boundary.getTime() - now);
}
function newSessionUnits() {
  const day = today();
  if (!state.meta.days[day]?.n) newCountToday();
  return planner.newSessionUnits(learningContext(day));
}
function startNewSession() { return sessionController.startNew(); }
function startDailyRound(extra = false) {
  const ctx = learningContext(today());
  let daily = currentDailyRound(ctx, extra);
  if (!daily.units.length && !daily.themeDone && !extra && dayAnswers(ctx.meta.days, ctx.day)) {
    daily = currentDailyRound(ctx, true);
  }
  const { activeThemeId, units, themeDone: complete } = daily;
  if (!units.length) {
    if (activeThemeId && complete) return openThemes();
    renderHome(); show('home'); toast(t('session.noRoundCards'));
    return;
  }
  if (activeThemeId !== null && activeThemeId !== state.plan.activePack) {
    switchActiveTheme(state, activeThemeId, ctx.day);
    saveState();
  }
  beginSession(units, 'daily');
}
function reviewedToday(p) { return progress.reviewedToday(p, today()); }
function reviewQueue() {
  return planner.reviewQueue({ ...learningContext(today()), answered: session?.doneOk || {}, rng: () => Math.random() });
}
function startReviewSession() { return sessionController.startReview(); }
function konjDue(tense) { return planner.konjDue(learningContext(today()), tense); }
function konjNew(tense) { return planner.konjNew(learningContext(), tense); }
function startKonjSession(tense) { return sessionController.startKonj(tense); }
function dedupeQueue(queue) { return planner.dedupeQueue(queue); }
function beginSession(queue, type, extra) { return sessionController.begin(queue, type, extra); }
function mixOf(queue) { return round.mixOf(queue, prog); }
function sessionTheme(type, queue) {
  if (type === 'daily') {
    const active = themes.find(theme => theme.id === session.activeThemeId);
    if (active) return localizeTheme(active, DATA_LOCALE).title;
  }
  return round.sessionTheme(type, queue, {
    byId, themeLabel,
    themeOfDay: () => {
      const theme = themeOfDay();
      return theme && localizeTheme(theme, DATA_LOCALE);
    }
  });
}
// ---------- theme of the day + streak ----------
function themeOfDay() { return planner.themeOfDay(learningContext(today())); }
function dayRec(d) { return state.meta.days[d] || (state.meta.days[d] = {}); }
function markDay(kind) {
  const day = today();
  dayRec(day)[kind] = 1;
  updateStreak(day);
}
function recordStudyAnswer(seconds, answeredAt) {
  const day = studyDay(answeredAt);
  const { days } = state.meta;
  const record = dayRec(day);
  record.answered = dayAnswers(days, day) + 1;
  if (seconds) record.sec = daySeconds(days, day) + seconds;
  updateStreak(day);
}
function updateStreak(day) {
  const keys = Object.keys(state.meta.days).map(Number).sort((a, b) => a - b);
  while (keys.length > 120) delete state.meta.days[keys.shift()];   // keep ~4 months
  state.meta.best = Math.max(state.meta.best || 0, streak(day));
}
function streak(day = today()) { return streakOf(state.meta.days, day, state.plan.dailyGoalMinutes); }
function requeue(item, offset, kind) {
  round.requeue(session, item, kind, round.MAX_REPEATS_IN_SESSION);
}
let curReport = null;
let renderSeq = 0;
const modeContext = {
  get cards() { return cards; },
  get byId() { return byId; },
  get themes() { return themes; },
  get state() { return state; },
  get session() { return session; },
  get renderSeq() { return renderSeq; },
  set curReport(report) { curReport = report; },
  $, advance, answerMs, dirLabel, ensure, goForward, introduce, logEvent, modoInfo,
  newCountToday, noteAnswer, openReportSheet, prog, rate, requeue, retire, saveState, shuffle, speak,
  streak, themeLabel, themeOfDay, toast, typeLabel, unitKey
};
function bumpRender() {
  stopSpeech();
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

function next() { return sessionController.next(); }
function renderCard(card, item, dir, stage, k, p) { return showCard(card, item, dir, stage, k, p, modeContext); }
function noteAnswer(entry) {
  if (!session) return;
  sessionController.noteAnswer(entry);
  curReport = () => ({ ...entry, card: byId[entry.item.id], view: 'answer' });
  updateBackBtn(modeContext);
}
function liveAnswer() { return round.liveAnswer(session); }
function goBack() { return sessionController.back(); }
function goForward() { return sessionController.forward(); }
function showLive() {
  updateBackBtn(modeContext);
  const entry = liveAnswer();
  if (entry) {
    renderReview(entry, true);
    return;
  }
  next();
}
function renderReview(entry, isLive) { return showReview(entry, isLive, modeContext); }
function renderQView(entry, isLive) { return showQView(entry, isLive, modeContext); }
function advance() { return sessionController.advance(); }
function updateProgress() { return showProgress(modeContext); }
function renderDone(s, type, due) {
  const day = today();
  const nextRound = type === 'daily' ? currentDailyRound(learningContext(day), true) : null;
  showDone(s, type, due, modeContext, nextRound);
  renderDoneGoal(day);
}
function renderDoneGoal(day) {
  const goal = dailyGoalProgress(day);
  $('doneGoal').textContent = t(goal.reached ? 'goal.reached' : 'goal.today', goal);
  $('doneGoal').classList.toggle('reached', goal.reached);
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
    <h2 id="reportTitle">${esc(t('report.title'))}</h2>
    <textarea rows="3" maxlength="2000" aria-label="${esc(t('report.comment'))}" placeholder="${esc(t('report.placeholder'))}"></textarea>
    <p class="report-error" role="alert" hidden>${esc(t('report.saveFailed'))}</p>
    <div class="report-actions"><button class="btn-secondary" type="button" autofocus>${esc(t('action.cancel'))}</button><button class="btn-primary" type="submit">${esc(t('action.send'))}</button></div>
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
    toast(t('report.saved'));
    sheet.close();
    reportUploadRun();
  };
  document.body.appendChild(sheet);
  sheet.showModal();
  logEvent('report_open', { id: report.id });
}

// ---------- "Wendung merken" ----------
function marksText() {
  return t('marks.shareHeader') +
    state.marks.map((m, i) => t('marks.shareLine', { n: i + 1, es: m.es, native: m.de, term: m.term })).join('\n');
}
async function sendMarks() {
  if (!state.marks.length) { toast(t('marks.none')); return; }
  const text = marksText();
  try { if (navigator.share) { await navigator.share({ text }); return; } }
  catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast(t('marks.copied')); }
  catch (e) { prompt(t('marks.copyPrompt'), text); }
}
function renderMarks() {
  $('marksCount').textContent = state.marks.length ? state.marks.length : '';
  const list = $('marksList');
  $('marksSend').hidden = !state.marks.length;
  if (!state.marks.length) { list.innerHTML = `<div class="empty">${esc(t('marks.empty'))}<br>${esc(t('marks.emptyHint'))}</div>`; return; }
  list.innerHTML = '';
  state.marks.forEach(m => {
    const row = document.createElement('div'); row.className = 'item';
    row.innerHTML = `<span><b>${esc(m.es)}</b><br><small>${esc(m.de)}</small></span>`;
    const b = document.createElement('button'); b.textContent = '✕'; b.setAttribute('aria-label', t('marks.remove'));
    b.onclick = () => { state.marks = state.marks.filter(x => x.k !== m.k); saveState(); renderMarks(); };
    row.appendChild(b); list.appendChild(row);
  });
}
// ---------- backup ----------
async function exportProgress() {
  const now = new Date();
  const data = encodeBackup(state, APP_VERSION, now);
  const name = 'calingo-sicherung-' + now.toISOString().slice(0, 10) + '.json';
  try {
    const file = new File([data], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: t('backup.shareTitle') }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  toast(t('backup.saved'));
}
function importProgress(file) {
  const r = new FileReader();
  r.onload = () => {
    const decoded = decodeBackup(r.result, Object.keys(DECKS));
    if ((decoded.ok || decoded.reason === 'version') && !confirm(t('backup.confirmImport'))) return;
    if (!decoded.ok) { toast(t('backup.invalid')); return; }
    if (!backupBeforeImport(undefined, profile) || !saveProgress(decoded.state, undefined, profile)) {
      toast(t('backup.importFailed'));
      return;
    }
    const previousLocale = getLocale();
    state = decoded.state;
    if (normalizeLocale(state.settings.locale) !== previousLocale) {
      applySettingsLocale();
      localizeLoadedCatalog(getLocale());
    }
    renderHome(); toast(t('backup.loaded'));
  };
  r.readAsText(file);
}

// ---------- v1.12.19: Modi – Subjuntivo, Signalwörter, Imperativo, Condicional, Im Wechsel ----------
const MODOS = [
  ['subjuntivo', '💭'],
  ['signal', '🔎'],
  ['imperativo', '👉'],
  ['condicional', '🌤️'],
  ['wechsel', '🔀'],
  ['pronomen', '🧩'],
  ['ustedle', '🎩']
].map(([id, emoji]) => ({
  id, emoji,
  get title() { return t('mood.' + id); },
  get sub() { return t('mood.subtitle.' + id); }
}));
function modoInfo(m) { return MODOS.find(x => x.id === m) || null; }
function modoCards(m) { return planner.modoCards(learningContext(), m); }
function modoDue(m) { return planner.modoDue(learningContext(today()), m); }
function modoNew(m) { return planner.modoNew(learningContext(), m); }
function wechselReady() { return planner.wechselReady(learningContext()); }
function introSeen(m) { return !!(state.meta.introSeen && state.meta.introSeen[m]); }
function startModoSession(m, skipIntro) { return sessionController.startModo(m, skipIntro); }
function modoStatus(m) {
  const d = modoDue(m).length, n = modoNew(m).length;
  if (d) return { txt: t('home.dueCount', { n: d }), n: d };
  if (n) return { txt: t('moods.newCount', { n }), n };
  return { txt: t('home.allLearnedLower'), n: 0 };
}
function renderModos() {
  const list = $('modoList');
  list.innerHTML = '';
  MODOS.forEach(x => {
    const st = modoStatus(x.id);
    const early = x.id === 'wechsel' && !wechselReady() ? t('moods.afterThree') : x.id === 'ustedle' && modoNew('pronomen').length ? t('moods.afterPronouns') : '';
    const row = document.createElement('div');
    row.className = 'modo-item';
    row.innerHTML = `<button class="modo-go" data-m="${x.id}"><span class="te">${x.emoji}</span><span class="tt"><span class="tr"><b>${esc(x.title)}</b>${early ? '' : `<small class="ms">${esc(st.txt)}</small>`}</span><small>${esc(x.sub)}</small>${early ? `<small class="ms">${esc(early)}</small>` : ''}</span></button>` +
      (INTRO[x.id] ? `<button class="modo-info" data-intro="${x.id}" aria-label="${esc(t('intro.aria', { title: x.title }))}">${esc(t('intro.button'))}</button>` : '');
    row.querySelector('.modo-go').onclick = () => startModoSession(x.id);
    const ib = row.querySelector('.modo-info');
    if (ib) ib.onclick = () => openIntro(x.id, false);
    list.appendChild(row);
  });
}
// ---------- v1.12.19: Einführung (paged, no scrolling; shown automatically the first time a Modo pack opens) ----------
const ex = (es, native) => `<div class="ix"><div class="ix-es">${es}</div><div class="ix-de">${native}</div></div>`;
const INTRO = {
  subjuntivo: { get title() { return t('mood.subjuntivo'); }, pages: [
    { get h() { return t('intro.page.purpose'); }, b: `<p>Der Subjuntivo ist eine eigene Verbform für alles, was <b>keine einfache Tatsache</b> ist: Wünsche, Gefühle, Zweifel, Zwecke und Dinge, die noch nicht passiert sind.</p><p>Im Deutschen gibt es dafür <b>keine echte Entsprechung</b>. Wir sagen einfach „dass du kommst“. Im Spanischen ändert sich das Verb:</p>` + ex('Sé que <b>vienes</b>.', 'Ich weiß, dass du kommst. (Tatsache)') + ex('Quiero que <b>vengas</b>.', 'Ich will, dass du kommst. (Wunsch)'),
      en: `<p>The Spanish subjunctive is a verb form used for <b>wishes, reactions, doubts, and purposes</b>. It also follows some phrases about things that haven't happened yet.</p><p>English can use <b>“that you come”</b> after both “I know” and “I ask.” Spanish changes the verb.</p>` + ex('Sé que <b>vienes</b>.', 'I know that you’re coming. (Fact)') + ex('Quiero que <b>vengas</b>.', 'I want you to come. (Wish)') },
    { get h() { return t('intro.page.triggers'); }, b: `<ul class="il"><li><b>quiero que</b> · <b>espero que</b></li><li><b>ojalá</b> (hoffentlich)</li><li><b>para que</b> (damit)</li><li><b>cuando</b> + Zukunft</li><li><b>es importante que</b></li><li><b>no creo que</b></li></ul><p class="im">Aber: <b>creo que</b>, <b>sé que</b> und <b>cuando</b> + Gewohnheit nehmen den normalen Indikativ.</p>`,
      en: `<ul class="il"><li><b>quiero que</b> · <b>espero que</b></li><li><b>ojalá</b> (hopefully)</li><li><b>para que</b> (so that)</li><li><b>cuando</b> + a future event</li><li><b>es importante que</b></li><li><b>no creo que</b></li></ul><p class="im">Use the indicative with <b>creo que</b>, <b>sé que</b>, and <b>cuando</b> for habits.</p>` },
    { get h() { return t('intro.page.form'); }, b: `<p>Nimm die <b>yo-Form</b> des Präsens, streich das <b>-o</b> und tausch den Vokal:</p><ul class="il"><li>-ar → <b>-e</b>: hablo → <b>hable</b>, hables</li><li>-er/-ir → <b>-a</b>: como → <b>coma</b>, comas</li><li>tengo → <b>tenga</b> · hago → <b>haga</b></li></ul><p class="im">Ganz eigen: ser → <b>sea</b>, ir → <b>vaya</b>, estar → <b>esté</b>, saber → <b>sepa</b>, haber → <b>haya</b>, dar → <b>dé</b>.</p>`,
      en: `<p>Start with the present-tense <b>yo form</b>. Drop the <b>-o</b> and switch the vowel.</p><ul class="il"><li>-ar → <b>-e</b>: hablo → <b>hable</b>, hables</li><li>-er/-ir → <b>-a</b>: como → <b>coma</b>, comas</li><li>tengo → <b>tenga</b> · hago → <b>haga</b></li></ul><p class="im">Irregular forms include ser → <b>sea</b>, ir → <b>vaya</b>, estar → <b>esté</b>, saber → <b>sepa</b>, haber → <b>haya</b>, dar → <b>dé</b>.</p>` },
    { get h() { return t('intro.page.examples'); }, b: ex('Mi mamá quiere que yo <b>venga</b> el domingo.', 'Meine Mama will, dass ich am Sonntag komme.') + ex('Ojalá que no <b>llueva</b> en las fiestas.', 'Hoffentlich regnet es beim Fest nicht.') + ex('Avísame cuando <b>llegues</b>, pues.', 'Sag Bescheid, wenn du ankommst.'),
      en: ex('Mi mamá quiere que yo <b>venga</b> el domingo.', 'My mom wants me to come on Sunday.') + ex('Ojalá que no <b>llueva</b> en las fiestas.', 'I hope it doesn’t rain during the festivities.') + ex('Avísame cuando <b>llegues</b>, pues.', 'Let me know when you get there, okay?') }
  ] },
  signal: { get title() { return t('intro.signal'); }, pages: [
    { get h() { return t('intro.page.signalTriggers'); }, b: `<ul class="il sg"><li><i>Wunsch</i> quiero que, espero que, te pido que</li><li><i>Gefühl</i> me alegra que, me da miedo que</li><li><i>Zweifel, Verneinung</i> no creo que, dudo que, es posible que</li><li><i>Zweck</i> para que, sin que</li><li><i>Zukunft</i> cuando, hasta que, antes de que</li><li><i>immer</i> ojalá</li></ul><p class="im">Kein Subjuntivo: creo que, sé que, es verdad que, cuando + Gewohnheit.</p>`,
      en: `<ul class="il sg"><li><i>Wishes</i> quiero que, espero que, te pido que</li><li><i>Feelings</i> me alegra que, me da miedo que</li><li><i>Doubt and denial</i> no creo que, dudo que, es posible que</li><li><i>Purpose or exclusion</i> para que, sin que</li><li><i>Future events</i> cuando, hasta que, antes de que</li><li><i>Always</i> ojalá</li></ul><p class="im">Use the indicative with creo que, sé que, es verdad que, or habitual cuando.</p>` },
    { get h() { return t('intro.page.signalExercise'); }, b: `<p>Du siehst <b>vier Sätze</b>. Das Verb steht in Klammern, z. B. <span class="sig-gap">llegar</span>.</p><p>Tippe <b>jeden Satz</b> an, der den Subjuntivo braucht. Mal ist es einer, meist zwei, manchmal drei.</p><p>Danach siehst du bei jedem Satz das Signalwort und einen kurzen Grund.</p>`,
      en: `<p>You’ll see <b>four sentences</b>. The verb appears in brackets, like <span class="sig-gap">llegar</span>.</p><p>Tap <b>every sentence</b> that needs the subjunctive. There may be one, two, or three.</p><p>Then you’ll see the clue and a short explanation for each sentence.</p>` }
  ] },
  imperativo: { get title() { return t('mood.imperativo'); }, pages: [
    { get h() { return t('intro.page.purpose'); }, b: `<p>Der Imperativ ist die <b>Befehls- und Bitteform</b>, wie im Deutschen „Komm!“, „Kommen Sie!“, „Kommt!“.</p><p>Im Alltag brauchst du drei Personen:</p><ul class="il"><li><b>tú</b> (du): ¡ven!</li><li><b>usted</b> (Sie): ¡venga!</li><li><b>ustedes</b> (ihr / Sie, mehrere): ¡vengan!</li></ul><p class="im">Mit <b>por favor</b> klingt jede Form freundlich.</p>`,
      en: `<p>Use the imperative for <b>commands and requests</b>. Spanish changes the form of English “Come!” depending on who you’re talking to.</p><p>Here are three forms to practice.</p><ul class="il"><li><b>tú</b> (one person, informal) · ¡ven!</li><li><b>usted</b> (one person, polite) · ¡venga!</li><li><b>ustedes</b> (more than one person) · ¡vengan!</li></ul><p class="im"><b>Por favor</b> makes any of these a polite request.</p>` },
    { get h() { return t('intro.page.affirmative'); }, b: `<ul class="il"><li><b>tú</b> = er/sie-Form des Präsens: habla, come, escribe</li><li>Kurz und eigen: <b>ten, ven, pon, sal, haz, di, ve, sé</b></li><li><b>usted / ustedes</b> = Subjuntivo-Form: hable / hablen, venga / vengan</li></ul><p class="im">Pronomen hängen hinten dran: <b>dime</b>, <b>tráelo</b>, <b>siéntese</b>.</p>`,
      en: `<ul class="il"><li><b>tú</b> usually matches the él/ella present form (habla, come, escribe)</li><li>Short irregular forms include <b>ten, ven, pon, sal, haz, di, ve, sé</b></li><li><b>usted / ustedes</b> use the subjunctive (hable / hablen, venga / vengan)</li></ul><p class="im">Attach pronouns to the end, as in <b>dime</b>, <b>tráelo</b>, and <b>siéntese</b>.</p>` },
    { get h() { return t('intro.page.negative'); }, b: `<p>Verneint nimmst du <b>immer den Subjuntivo</b>:</p><ul class="il"><li>¡ven! → ¡no <b>vengas</b>!</li><li>¡come! → ¡no <b>comas</b>!</li><li>¡vete! → ¡no te <b>vayas</b>!</li></ul><p class="im">Pronomen stehen dann vorn: dímelo → no me lo <b>digas</b>.</p>`,
      en: `<p>With negative commands, <b>always use the subjunctive</b>.</p><ul class="il"><li>¡ven! → ¡no <b>vengas</b>!</li><li>¡come! → ¡no <b>comas</b>!</li><li>¡vete! → ¡no te <b>vayas</b>!</li></ul><p class="im">Put pronouns before the verb, as in dímelo → no me lo <b>digas</b>.</p>` },
    { get h() { return t('intro.page.examples'); }, b: ex('¡<b>Pase</b> adelante, está en su casa!', 'Kommen Sie herein, fühlen Sie sich wie zu Hause!') + ex('Mija, <b>ven</b> a comer, que se enfría.', 'Kleine, komm essen, sonst wird es kalt.') + ex('No te <b>preocupes</b>, yo te llevo.', 'Mach dir keine Sorgen, ich bringe dich hin.'),
      en: ex('¡<b>Pase</b> adelante, está en su casa!', 'Come on in and make yourself at home!') + ex('Mija, <b>ven</b> a comer, que se enfría.', 'Sweetie, come and eat before it gets cold.') + ex('No te <b>preocupes</b>, yo te llevo.', 'Don’t worry. I’ll give you a ride.') }
  ] },
  condicional: { get title() { return t('mood.condicional'); }, pages: [
    { get h() { return t('intro.page.purpose'); }, b: `<p>Der Condicional ist der deutsche <b>Konjunktiv II</b>: würde, hätte, wäre, könnte.</p><ul class="il"><li><b>Gedachtes</b>: Si tuviera tiempo, <b>iría</b>.</li><li><b>Höfliche Bitte</b>: ¿<b>Podría</b> ayudarme?</li><li><b>Rat</b>: <b>Deberías</b> descansar.</li></ul>`,
      en: `<p>The conditional often translates as <b>“would,” “could,” or “should.”</b></p><ul class="il"><li><b>Imagined situation</b> · Si tuviera tiempo, <b>iría</b>. (I’d go.)</li><li><b>Polite request</b> · ¿<b>Podría</b> ayudarme? (Could you help?)</li><li><b>Advice</b> · <b>Deberías</b> descansar. (You should rest.)</li></ul>` },
    { get h() { return t('intro.page.form'); }, b: `<p>Ganzer <b>Infinitiv + -ía</b>:</p><ul class="il"><li>hablar → hablar<b>ía</b>, hablar<b>ías</b></li><li>comer → comer<b>ía</b> · vivir → vivir<b>ía</b></li></ul><p class="im">Eigene Stämme: <b>tendr-</b> (tener), <b>har-</b> (hacer), <b>dir-</b> (decir), <b>podr-</b>, <b>saldr-</b>, <b>pondr-</b>, <b>vendr-</b>, <b>querr-</b>, <b>sabr-</b>, <b>habr-</b>.</p>`,
      en: `<p>Keep the whole <b>infinitive and add -ía</b>.</p><ul class="il"><li>hablar → hablar<b>ía</b>, hablar<b>ías</b></li><li>comer → comer<b>ía</b> · vivir → vivir<b>ía</b></li></ul><p class="im">Irregular stems include <b>tendr-</b> (tener), <b>har-</b> (hacer), <b>dir-</b> (decir), <b>podr-</b>, <b>saldr-</b>, <b>pondr-</b>, <b>vendr-</b>, <b>querr-</b>, <b>sabr-</b>, <b>habr-</b>.</p>` },
    { get h() { return t('intro.page.compare'); }, b: `<ul class="il"><li><b>tendría</b> = hätte (Condicional)</li><li>tendré = werde haben (Futuro)</li><li>tenía = hatte (Imperfecto)</li></ul><p>Merke: Condicional hat <b>r + ía</b>. Das Futuro hat kein <b>í</b>, das Imperfecto kein <b>r</b>.</p>`,
      en: `<ul class="il"><li><b>tendría</b> = I would have (conditional)</li><li>tendré = I will have (future)</li><li>tenía = I had (imperfect)</li></ul><p>Look for <b>r + ía</b> in the conditional. In tendré, there’s no <b>í</b>. In tenía, there’s no <b>r</b>.</p>` },
    { get h() { return t('intro.page.examples'); }, b: ex('Si tuviera más tiempo, <b>aprendería</b> a bailar cumbia.', 'Wenn ich mehr Zeit hätte, würde ich Cumbia tanzen lernen.') + ex('Disculpe, ¿me <b>podría</b> decir dónde para el bus?', 'Entschuldigung, könnten Sie mir sagen, wo der Bus hält?') + ex('Yo que tú, no <b>saldría</b> con este aguacero.', 'An deiner Stelle würde ich bei dem Platzregen nicht rausgehen.'),
      en: ex('Si tuviera más tiempo, <b>aprendería</b> a bailar cumbia.', 'If I had more time, I’d learn to dance cumbia.') + ex('Disculpe, ¿me <b>podría</b> decir dónde para el bus?', 'Excuse me, could you tell me where the bus stops?') + ex('Yo que tú, no <b>saldría</b> con este aguacero.', 'If I were you, I wouldn’t go out in this downpour.') }
  ] },
  wechsel: { get title() { return t('mood.wechsel'); }, pages: [
    { get h() { return t('intro.page.chooseForm'); }, b: `<ul class="il wl"><li><i>Subjuntivo</i> Wunsch, Gefühl, Zweifel + que, ojalá, para que, cuando + Zukunft: que <b>vengas</b></li><li><i>Imperativo</i> direkte Aufforderung, oft mit ¡…!: ¡<b>ven</b>! – verneint: ¡no <b>vengas</b>!</li><li><i>Condicional</i> nur gedacht oder höflich, oft mit si + tuviera: <b>vendrías</b></li><li><i>Indikativ</i> einfache Tatsache: <b>vienes</b></li></ul><p class="im">Achte auf das Signal im Satz.</p>`,
      en: `<ul class="il wl"><li><i>Subjunctive</i> Wishes, feelings, doubt, purpose, or cuando with a future event · que <b>vengas</b></li><li><i>Imperative</i> Direct commands · ¡<b>ven</b>! or ¡no <b>vengas</b>!</li><li><i>Conditional</i> Imagined situations and polite requests · <b>vendrías</b></li><li><i>Indicative</i> A statement of fact · <b>vienes</b></li></ul><p class="im">Look for the clue in each sentence.</p>` }
  ] },
  pronomen: { get title() { return t('mood.pronomen'); }, pages: [
    { get h() { return t('intro.page.objectCases'); }, b: `<p>Wie im Deutschen gibt es zwei Fälle:</p><ul class="il"><li><b>lo, la, los, las</b> = wen? (Akkusativ): <b>la</b> veo = ich sehe sie</li><li><b>le, les</b> = wem? (Dativ): <b>le</b> hablo = ich spreche mit ihr</li></ul><p class="im">Aber der Fall ist nicht immer derselbe wie im Deutschen. Das üben die Karten.</p>`,
      en: `<p>English “her” can do two jobs. Spanish uses different forms.</p><ul class="il"><li><b>lo, la, los, las</b> are direct objects · <b>la</b> veo = I see her</li><li><b>le, les</b> are indirect objects · <b>le</b> hablo = I speak to her</li></ul><p class="im">Learn which pronoun goes with each Spanish verb, even where the English wording differs.</p>` },
    { get h() { return t('intro.page.germanDifferences'); }, b: `<ul class="il"><li>ayudar: <b>la</b> ayudo (ihr helfen)</li><li>escuchar: <b>lo</b> escucho (ihm zuhören)</li><li>preguntar: <b>le</b> pregunto (ihn fragen)</li><li>pedir: <b>le</b> pido (ihn bitten)</li><li>gustar: <b>le</b> gusta (ihm gefällt)</li><li>llamar: <b>la</b> llamo (anrufen)</li></ul>`,
      en: `<ul class="il"><li>ayudar: <b>la</b> ayudo (I help her)</li><li>escuchar: <b>lo</b> escucho (I listen to him)</li><li>preguntar: <b>le</b> pregunto (I ask him a question)</li><li>pedir: <b>le</b> pido (I ask him for something)</li><li>gustar: <b>le</b> gusta (he likes it)</li><li>llamar: <b>la</b> llamo (I call her)</li></ul>` },
    { get h() { return t('intro.page.politePronoun'); }, b: `<p><b>le</b> heißt auch <b>Ihnen</b>: le doy = ich gebe Ihnen.</p><p>Ist usted das <b>direkte Objekt</b>, nimmst du lo / la:</p><ul class="il"><li>Doña Rosa, me alegra <b>verla</b>.</li><li>Don Carlos, me alegra <b>verlo</b>.</li></ul>`,
      en: `<p>With usted, <b>le</b> can mean <b>“to you”</b>, as in le doy (I give you something).</p><p>When usted is the <b>direct object</b>, the usual forms are lo and la.</p><ul class="il"><li>Doña Rosa, me alegra <b>verla</b>.</li><li>Don Carlos, me alegra <b>verlo</b>.</li></ul>` },
    { get h() { return t('intro.page.pronounPlacement'); }, b: `<ul class="il"><li>vor dem Verb: <b>la</b> llamo</li><li>Verb + Infinitiv: beides: <b>la</b> puedo llamar · puedo llamar<b>la</b></li><li>nur Infinitiv: angehängt: antes de llamar<b>la</b></li><li>bejahter Imperativ: angehängt: dá<b>mela</b></li><li>verneint: davor: no <b>me lo</b> digas</li></ul>`,
      en: `<ul class="il"><li>Before a conjugated verb · <b>la</b> llamo</li><li>With two verbs, either spot · <b>la</b> puedo llamar · puedo llamar<b>la</b></li><li>Attach it to an infinitive on its own · antes de llamar<b>la</b></li><li>Attach it to an affirmative command · dá<b>mela</b></li><li>Before a negative command · no <b>me lo</b> digas</li></ul>` },
    { get h() { return t('intro.page.seLo'); }, b: `<p>le / les + lo / la / los / las wird zu <b>se</b>:</p><ul class="il"><li>le doy el libro → <b>se lo</b> doy</li><li>le mando la carta → <b>se la</b> mando</li><li>dile la verdad → di<b>sela</b></li></ul><p class="im">Nie „le lo“. Das se kann ihm, ihr, Ihnen oder ihnen heißen.</p>`,
      en: `<p>Before lo, la, los, or las, le and les become <b>se</b>.</p><ul class="il"><li>le doy el libro → <b>se lo</b> doy</li><li>le mando la carta → <b>se la</b> mando</li><li>dile la verdad → di<b>sela</b></li></ul><p class="im">Use se lo in place of le lo. Here se can mean “to him,” “to her,” “to you,” or “to them.”</p>` },
    { get h() { return t('intro.page.examples'); }, b: ex('A mi abuela <b>la</b> visito cada semana.', 'Meine Oma besuche ich jede Woche.') + ex('A mi abuela <b>le</b> llevo sopa.', 'Meiner Oma bringe ich Suppe.') + ex('La sopa? Ahorita <b>se la</b> llevo.', 'Die Suppe? Gleich bringe ich sie ihr.'),
      en: ex('A mi abuela <b>la</b> visito cada semana.', 'I visit my grandma every week.') + ex('A mi abuela <b>le</b> llevo sopa.', 'I bring my grandma soup.') + ex('La sopa? Ahorita <b>se la</b> llevo.', 'The soup? I’ll take it to her in a minute.') }
  ] },
  ustedle: { get title() { return t('mood.ustedle'); }, pages: [
    { get h() { return t('intro.page.politeLe'); }, b: `<p>Mit <b>usted</b> sagt man in Mittelamerika bei diesen Wendungen gern <b>le</b>:</p><ul class="il"><li>¿<b>Le</b> ayudo?</li><li>No <b>le</b> quiero molestar</li><li><b>Le</b> espero aquí · <b>Le</b> llamo mañana</li><li><b>Le</b> saludo · <b>Le</b> acompaño · <b>Le</b> atiendo</li></ul><p class="im">Auch lo / la ist richtig. le klingt höflicher.</p>`,
      en: `<p>In Central America, you’ll often hear <b>le</b> when someone addresses <b>usted</b> politely.</p><ul class="il"><li>¿<b>Le</b> ayudo?</li><li>No <b>le</b> quiero molestar</li><li><b>Le</b> espero aquí · <b>Le</b> llamo mañana</li><li><b>Le</b> saludo · <b>Le</b> acompaño · <b>Le</b> atiendo</li></ul><p class="im">Lo and la also work here. Le can sound more courteous.</p>` },
    { get h() { return t('intro.page.examples'); }, b: ex('Un momentito, señora, ya <b>le</b> atiendo.', 'Einen Moment, gnädige Frau, ich bin gleich für Sie da.') + ex('Perdone, no <b>le</b> quiero molestar.', 'Verzeihen Sie, ich will Sie nicht stören.') + ex('Don Beto, <b>le</b> llamo mañana.', 'Don Beto, ich rufe Sie morgen an.'),
      en: ex('Un momentito, señora, ya <b>le</b> atiendo.', 'One moment, ma’am. I’ll be right with you.') + ex('Perdone, no <b>le</b> quiero molestar.', 'Excuse me. I don’t mean to bother you.') + ex('Don Beto, <b>le</b> llamo mañana.', 'Don Beto, I’ll call you tomorrow.') }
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
  $('introTitle').textContent = t('intro.heading', { title: it.title });
  $('introPage').innerHTML = `<h3>${esc(pg.h)}</h3><div class="ib">${getLocale() === 'en' ? pg.en : pg.b}</div>`;
  $('introDots').innerHTML = it.pages.map((_, i) => `<i class="${i === r.i ? 'on' : ''}"></i>`).join('');
  $('introPrev').disabled = r.i === 0;
  $('introNext').textContent = last ? (r.thenStart ? t('action.startRound') : t('action.done')) : t('action.next');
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

// ---------- onboarding and profile settings ----------
const onboardingPages = [
  { title: 'onboarding.welcome', description: 'onboarding.welcomeText', icon: '👋' },
  { title: 'onboarding.language' },
  { title: 'onboarding.offlineTitle', description: 'onboarding.offlineText', icon: '↓' },
  { title: 'onboarding.calicheTitle', description: 'onboarding.calicheText', icon: '“' },
  { title: 'onboarding.feedbackTitle', description: 'onboarding.feedbackText', icon: '♥︎' },
  { title: 'onboarding.listeningTitle', description: 'onboarding.listeningText', icon: '♪' },
  { title: 'goal.label', description: 'onboarding.goalText' },
  { title: 'onboarding.readAloud', description: 'onboarding.readAloudText' },
  { title: 'onboarding.level' }
];
let onboardingStep = 1;
let onboardingLevel = state.plan.level;
let onboardingReplay = false;
let moreReturn = 'home';

function renderOnboarding() {
  const screen = $('onboarding');
  const { title, description, icon } = onboardingPages[onboardingStep - 1];
  const first = onboardingStep === 1;
  const last = onboardingStep === onboardingPages.length;
  screen.dataset.step = onboardingStep;
  $('onboardingHeading').classList.toggle('feature', Boolean(icon) && !first);
  $('onboardingIcon').hidden = !icon;
  $('onboardingIcon').textContent = icon || '';
  $('onboardingWelcome').hidden = !first;
  $('onboardingTitle').textContent = t(title);
  $('onboardingDescription').hidden = !description;
  $('onboardingDescription').textContent = description ? t(description) : '';
  screen.querySelectorAll('[data-onboarding-step]').forEach(page => {
    page.hidden = Number(page.dataset.onboardingStep) !== onboardingStep;
  });
  const dots = $('onboardingDots');
  dots.setAttribute('aria-label', t('onboarding.step', { step: onboardingStep, total: onboardingPages.length }));
  [...dots.children].forEach((dot, i) => dot.classList.toggle('on', i === onboardingStep - 1));
  $('onboardingClose').hidden = !onboardingReplay;
  $('onboardingBack').hidden = first;
  $('onboardingNext').textContent = t(first ? 'onboarding.continue' : last ? 'onboarding.start' : 'action.next');
  $('onboardingNext').disabled = last && (!onboardingLevel || !catalogReady);
  const autoplay = state.settings.tts !== false;
  $('onboardingRead').setAttribute('aria-pressed', String(autoplay));
  $('onboardingReadState').textContent = t(autoplay ? 'onboarding.audioOn' : 'onboarding.audioOff');
  updateChoices('#onboarding [data-level]', 'level', onboardingLevel);
}

function openOnboarding(replay = false) {
  if (session) {
    sessionController.quit();
    moreReturn = 'home';
  }
  onboardingStep = 1;
  onboardingLevel = state.plan.level;
  onboardingReplay = replay;
  renderOnboarding();
  show('onboarding');
  $('onboardingTitle').focus();
}

function planForLevel(level) {
  return {
    ...state.plan, level, manualTheme: false,
    activePack: defaultThemeForLevel(learningContext(today()), level)
  };
}

function nextOnboarding() {
  if (onboardingStep < onboardingPages.length) {
    onboardingStep++;
    renderOnboarding();
    $('onboardingTitle').focus();
    return;
  }
  if (!onboardingLevel || !catalogReady) return;
  const plan = state.plan;
  const done = state.meta.onboardingDone;
  state.plan = { ...planForLevel(onboardingLevel), placement: newPlacement() };
  state.meta.onboardingDone = true;
  if (!saveState()) {
    state.plan = plan;
    state.meta.onboardingDone = done;
    return;
  }
  renderHome();
  show('home');
}

function openMore(from = 'home') {
  moreReturn = from;
  if (from === 'session') sessionController.pauseStudyTimer();
  renderHome();
  show('more');
}

async function changeProfile(target, reset = false) {
  if (target === profile && !reset) return;
  const controls = [$('testProfileBtn'), $('realProfileBtn'), $('testFreshBtn')];
  controls.forEach(button => { button.disabled = true; });
  try {
    if (reset) {
      if (testProfile) await logStore.ready();
      clearTestProfileStorage();
    }
    setActiveProfile(target);
    location.reload();
  } catch {
    controls.forEach(button => { button.disabled = button.id === profile + 'ProfileBtn'; });
    toast(t('backup.saveFailed'));
  }
}

function wireProfiles() {
  const panel = $('testModePanel');
  panel.hidden = !testProfile;
  if (testProfile) {
    $('more').querySelector('.sub').after(panel);
    $('testPresets').appendChild($('replayOnboarding'));
  }
  $('testPresets').hidden = !testProfile;
  $('autoUploadToggle').disabled = testProfile;
  $(profile + 'ProfileBtn').disabled = true;

  let taps = [];
  $('footer').onclick = () => {
    if (!panel.hidden) return;
    const now = performance.now();
    taps = taps.filter(tap => now - tap <= 3000);
    taps.push(now);
    if (taps.length === 5) {
      panel.hidden = false;
      panel.scrollIntoView({ block: 'nearest' });
    }
  };
  $('testBadge').onclick = () => openMore(document.querySelector('.screen.active').id);
  $('testProfileBtn').onclick = () => changeProfile('test');
  $('realProfileBtn').onclick = () => changeProfile('real');
  $('testFreshBtn').onclick = () => changeProfile('test', true);
  document.querySelectorAll('#testPresets [data-level]').forEach(button => {
    button.onclick = () => {
      if (!testProfile) return;
      state.plan = planForLevel(button.dataset.level);
      saveState();
      renderHome();
    };
  });
  window.addEventListener('storage', () => {
    if (getActiveProfile() !== profile) location.reload();
  });
}

// ---------- wiring ----------
function wire() {
  $('introClose').onclick = () => closeIntro(false);
  $('introPrev').onclick = () => introStep(-1);
  $('introNext').onclick = () => introStep(1);
  $('doneReview').onclick = startReviewSession;
  $('doneAgain').onclick = () => startDailyRound(true);
  $('doneThemeBtn').onclick = () => openThemes('done');
  $('themeHeader').onclick = () => openThemes();
  $('startBtn').onclick = () => {
    const { meta: { days }, plan } = state;
    const day = today();
    startDailyRound(dayAnswers(days, day) >= dailyCardTarget(days, day, plan));
  };
  $('marksBtn').onclick = () => { renderMarks(); show('marks'); };
  $('moreBtn').onclick = () => openMore();
  $('retiredBtn').onclick = () => { renderRetired(); show('retired'); };
  document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => { renderHome(); show(b.dataset.back || 'home'); });
  $('more').querySelector('[data-back]').onclick = () => {
    show(moreReturn);
    if (moreReturn === 'session') sessionController.resumeStudyTimer();
  };
  $('quitBtn').onclick = sessionController.quit;
  $('backBtn').onclick = goBack;
  $('doneBtn').onclick = () => { renderHome(); show('home'); };
  document.querySelectorAll('[data-goal]').forEach(button => {
    button.onclick = () => {
      const minutes = Number(button.dataset.goal);
      if (minutes === state.plan.dailyGoalMinutes) return;
      state.plan.dailyGoalMinutes = minutes;
      saveState();
      renderHome();
    };
  });
  $('slowToggle').onclick = () => { state.settings.slow = !state.settings.slow; saveState(); renderHome(); };
  $('onboardingRead').onclick = $('ttsToggle').onclick = () => {
    state.settings.tts = state.settings.tts === false;
    saveState();
    renderHome();
  };
  document.querySelectorAll('[data-locale]').forEach(button => {
    button.onclick = () => chooseLocale(button.dataset.locale);
  });
  $('replayOnboarding').onclick = () => openOnboarding(true);
  $('onboardingClose').onclick = () => show('more');
  $('onboardingBack').onclick = () => {
    if (onboardingStep === 1) return;
    onboardingStep--;
    renderOnboarding();
    $('onboardingTitle').focus();
  };
  $('onboardingNext').onclick = nextOnboarding;
  document.querySelectorAll('#onboarding [data-level]').forEach(button => {
    button.onclick = () => { onboardingLevel = button.dataset.level; renderOnboarding(); };
  });
  $('autoUploadToggle').onclick = () => { setAutoUploadEnabled(!autoUploadEnabled()); renderHome(); };
  $('exportBtn').onclick = exportProgress;
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = e => { if (e.target.files[0]) importProgress(e.target.files[0]); e.target.value = ''; };
  $('logExportBtn').onclick = () => { exportLog(); };
  $('logClearBtn').onclick = () => {
    if (!confirm(t('log.confirmClear'))) return;
    logClearAll().then(() => { updateLogStats(); toast(t('log.cleared')); });
  };
  $('marksSend').onclick = sendMarks;
  wireProfiles();
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then(reg => {
      window.__swRegistered = true;
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w && w.addEventListener('statechange', () => {
          if (w.state === 'activated' && navigator.serviceWorker.controller) toast(t('app.updateReady'));
        });
      });
    }).catch(e => console.warn('SW', e));
  });
}

applySettingsLocale();
bootLog();
wireStudyTimer();
wire();
wireUpload();
renderOnboarding();
if (!state.meta.onboardingDone) openOnboarding();
else show('home');
loadData().then(() => {
  catalogReady = true;
  renderHome();
  refreshAtStudyDayChange();
  window.addEventListener('pageshow', refreshAtStudyDayChange);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshAtStudyDayChange();
  });
  logEvent('app_open', { version: APP_VERSION, cards: cards.length });
  uploadLater('start');
})
  .catch(e => { console.error(e); $('footer').textContent = t('app.loadFailed'); });

// test hook
window.__calichino = { get state() { return state; }, get cards() { return cards; }, get session() { return session; }, today, marksText, migrate: legacyV3State, newUnits, newSessionUnits, activeReady, introduce, rate, reviewedToday, streak, themeOfDay, get themes() { return themes; }, startNewSession, startReviewSession,
  startKonjSession, beginSession, reviewQueue, konjDue, konjNew, stageOf, setStage, builderTiles, builderParts, builderMatches, builderSentence, builderSentences, builderJudge, builderAccepted, tokDist, foldKey, withTarget, builderLevel, NEAR_MIN_TILES, synJudge, synTiles, spellingVariants, INTERVAL, STEPS, dedupeQueue, goBack, goForward, isGenuineNear,
  upload: logUpload,
  report: { build: buildReport, queue: reportQueue, run: reportUploadRun, open: openReportSheet, url: reportUpload.url },
  log: { event: logEvent, all: logAll, clear: logClearAll, exportPayload: exportLogPayload, localISO, ready: logStore.ready },
  MODOS, INTRO, modoCards, modoDue, modoNew, startModoSession, openIntro, sigJudge, wechselReady, konjAllCards, renderModos,
  uncover: () => { const a = $("cardArea"); if (a && a._uncover) a._uncover(); } };
