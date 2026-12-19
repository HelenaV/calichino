import { normalizeLocale as normalizeDataLocale } from '../data/localize.mjs';
import { goalMinutes } from '../learning/study-time.mjs';
import { DEFAULT_LOCALE } from '../i18n/index.mjs';

// Progress v2 envelope: format and schemaVersion identify the storage format.
// revision starts at 1 in storage and increases on each save. savedAt is Unix
// time in milliseconds. appVersion identifies the writer. Optional legacySig
// identifies the exact legacy JSON last migrated into this envelope.
// state holds the app's v3 cards, meta, marks, settings and plan without the
// in-memory v field. Card entries have passive (p) and active (a) sides. The
// codec preserves extra fields, including future side fields such as h/stage.
export const SIDES = ['p', 'a'];
const FORMAT = 'calichino.progress';
const SCHEMA_VERSION = 2;

export function defaultState(kinds) {
  return {
    v: 3,
    // id -> { p: side, a: side }; side = {s:step 1–7, d:dueDay, r:reps, l:lapses, nm:nearMiss, cl:clueless, x:retired(1), xd, seen:day, q:flagged}
    cards: {},
    // days: {dayNumber: {n: session done, r: review done, sec: active study seconds, answered: units answered}}
    meta: { newDay: -1, newCount: 0, knownPacks: [], days: {}, best: 0, themePick: null, onboardingDone: false },
    marks: [],  // "Wendung merken": [{id, es, de, term, t}] – independent of any rating
    settings: { newPerDay: 15, kinds: [...kinds], slow: false, tts: true, locale: DEFAULT_LOCALE },
    plan: { dailyGoalMinutes: goalMinutes(), activePack: null, packs: {}, history: false }
  };
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function legacyV3State(value) {
  return isObject(value) && value.v === 3 ? value : null;
}

export function normalizeState(s, kinds) {
  const d = defaultState(kinds);
  const st = {
    ...d, ...s,
    meta: { ...d.meta, ...s.meta },
    settings: { ...d.settings, ...s.settings },
    plan: { ...d.plan, ...(isObject(s.plan) ? s.plan : {}) }
  };
  st.plan.dailyGoalMinutes = goalMinutes(st.plan);
  // packs (kinds) added in a later release are switched on automatically
  st.settings.kinds = Array.isArray(st.settings.kinds) ? [...st.settings.kinds] : [...kinds];
  const seen = st.meta.knownKinds || [];
  const added = kinds.filter(k => !seen.includes(k));
  added.forEach(k => { if (!st.settings.kinds.includes(k)) st.settings.kinds.push(k); });
  st.meta.knownKinds = Array.isArray(seen) ? [...seen, ...added] : [...kinds];
  if (!Array.isArray(st.marks)) st.marks = [];
  if (!st.meta.days || typeof st.meta.days !== 'object') st.meta.days = {};
  const hasProgress = Object.keys(st.cards ?? {}).length || st.marks.length ||
    Object.keys(st.meta.days).length || st.meta.best > 0 || st.meta.newCount > 0 ||
    st.meta.themePick || Object.keys(st.meta.introSeen ?? {}).length ||
    st.plan.history || Object.keys(st.plan.packs ?? {}).length;
  st.meta.onboardingDone = Boolean(hasProgress || s.meta?.onboardingDone !== false);
  if (!normalizeDataLocale(s.settings?.locale, null)) {
    st.settings.locale = st.meta.onboardingDone ? 'de' : DEFAULT_LOCALE;
  }
  return st;
}

function envelope(state, { revision, appVersion, now, legacySig }) {
  const { v, ...data } = state;
  return { format: FORMAT, schemaVersion: SCHEMA_VERSION, revision, savedAt: Number(now), appVersion, legacySig, state: data };
}

export function encodeProgress(state, options) {
  return JSON.stringify(envelope(state, options));
}

function decodeEnvelope(stored, kinds) {
  const info = {};
  if (Number.isSafeInteger(stored.revision) && stored.revision >= 0) info.revision = stored.revision;
  if (typeof stored.legacySig === 'string') info.legacySig = stored.legacySig;

  let status = 'corrupt';
  if (stored.format !== FORMAT || stored.schemaVersion !== SCHEMA_VERSION) {
    status = 'unsupported';
  } else if (info.revision !== undefined && Number.isSafeInteger(stored.savedAt) && typeof stored.appVersion === 'string'
    && (stored.legacySig === undefined || info.legacySig !== undefined) && isObject(stored.state)) {
    try {
      return { status: 'ok', state: normalizeState({ ...stored.state, v: 3 }, kinds), ...info };
    } catch {}
  }
  return { status, state: defaultState(kinds), ...info };
}

export function decodeProgress(raw, kinds) {
  if (raw === null) return { status: 'empty', state: defaultState(kinds) };
  try {
    const stored = JSON.parse(raw);
    if (isObject(stored)) return decodeEnvelope(stored, kinds);
  } catch {}
  return { status: 'corrupt', state: defaultState(kinds) };
}

function decodeLegacyState(stored, kinds) {
  if (!legacyV3State(stored)) return { status: 'unsupported', state: defaultState(kinds) };
  return { status: 'ok', state: normalizeState(stored, kinds) };
}

export function decodeLegacyV3(raw, kinds) {
  if (raw === null) return { status: 'empty', state: defaultState(kinds) };
  try {
    const stored = JSON.parse(raw);
    if (isObject(stored)) return decodeLegacyState(stored, kinds);
  } catch {}
  return { status: 'corrupt', state: defaultState(kinds) };
}

export function legacySignature(raw) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) hash = Math.imul(hash ^ raw.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function decodeBackup(text, kinds) {
  let backup;
  try { backup = JSON.parse(text); }
  catch { return { ok: false, reason: 'json' }; }
  if (backup?.app !== 'calichino') return { ok: false, reason: 'format' };

  try {
    let decoded;
    if (backup.backupVersion === undefined) {
      if (!isObject(backup.state?.cards)) return { ok: false, reason: 'format' };
      decoded = decodeLegacyState(backup.state, kinds);
    } else {
      if (backup.backupVersion !== 2) return { ok: false, reason: 'version' };
      if (!isObject(backup.progress?.state?.cards)) return { ok: false, reason: 'format' };
      decoded = decodeEnvelope(backup.progress, kinds);
    }
    if (decoded.status === 'ok') return { ok: true, state: decoded.state };
    return { ok: false, reason: decoded.status === 'unsupported' ? 'version' : 'format' };
  } catch { return { ok: false, reason: 'format' }; }
}

export function encodeBackup(state, appVersion, now) {
  return JSON.stringify({
    app: 'calichino', backupVersion: 2, appVersion, exportedAt: new Date(now).toISOString(),
    progress: envelope(state, { revision: 0, appVersion, now })
  }, null, 1);
}
