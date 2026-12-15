// Card sides: passive (ES→DE) and active (DE→ES).
export const SIDES = ['p', 'a'];
const V2_STAGE_TO_STEP = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 };

export function defaultState(kinds) {
  return {
    v: 3,
    // id -> { p: side, a: side }; side = {s:step 1–7, d:dueDay, r:reps, l:lapses, nm:nearMiss, cl:clueless, x:retired(1), xd, seen:day, q:flagged}
    cards: {},
    // days: {dayNumber: {n: new session done, r: review done}}; streak counts days with n
    meta: { newDay: -1, newCount: 0, knownPacks: [], days: {}, best: 0, themePick: null },
    marks: [],  // "Wendung merken": [{id, es, de, term, t}] – independent of any rating
    settings: { newPerDay: 15, kinds: [...kinds], slow: false }
  };
}
// v1 stored one progress object per card. v2 splits it into passive + active.
export function migrate(s) {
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
export function normalizeState(s, kinds) {
  const d = defaultState(kinds);
  const st = { ...d, ...s, meta: { ...d.meta, ...s.meta }, settings: { ...d.settings, ...s.settings } };
  // packs (kinds) added in a later release are switched on automatically
  st.settings.kinds = Array.isArray(st.settings.kinds) ? [...st.settings.kinds] : [...kinds];
  const seen = st.meta.knownKinds || [];
  kinds.forEach(k => { if (!seen.includes(k) && !st.settings.kinds.includes(k)) st.settings.kinds.push(k); });
  st.meta.knownKinds = [...kinds];
  if (!Array.isArray(st.marks)) st.marks = [];
  if (!st.meta.days || typeof st.meta.days !== 'object') st.meta.days = {};
  return st;
}

export function decodeProgress(raw, kinds) {
  if (raw === null) return { status: 'empty', state: defaultState(kinds) };
  try {
    const stored = JSON.parse(raw);
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      const migrated = migrate(stored);
      if (!migrated) return { status: 'unsupported', state: defaultState(kinds) };
      const result = { status: 'ok', state: normalizeState(migrated, kinds) };
      if (stored.v < 3) result.legacyVersion = stored.v;
      return result;
    }
  } catch {}
  return { status: 'corrupt', state: defaultState(kinds) };
}

export function decodeBackup(text, kinds) {
  let backup;
  try { backup = JSON.parse(text); }
  catch { return { ok: false, reason: 'json' }; }
  if (backup?.app !== 'calichino' || !backup.state?.cards) return { ok: false, reason: 'format' };
  try {
    const migrated = migrate(backup.state);
    if (!migrated) return { ok: false, reason: 'version' };
    return { ok: true, state: normalizeState(migrated, kinds) };
  } catch { return { ok: false, reason: 'format' }; }
}

export function encodeBackup(state, appVersion, now) {
  return JSON.stringify({ app: 'calichino', version: appVersion, exported: new Date(now).toISOString(), state }, null, 1);
}
