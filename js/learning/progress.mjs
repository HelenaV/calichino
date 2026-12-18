import { passiveOnly } from './card-kinds.mjs';

// Three visible stages (Neu · Festigen · Sitzt) span seven scheduling steps.
export const STEPS = 7;
export const INTERVAL = Object.freeze({ 1: 1, 2: 3, 3: 8, 4: 20, 5: 45, 6: 100, 7: 200 });
const LEGACY_INTERVAL = Object.freeze({ 1: 1, 2: 3, 3: 7, 4: 14, 5: 30, 6: 90, 7: 180 });
export const STAGE_NAMES = Object.freeze({ 1: 'Neu', 2: 'Festigen', 3: 'Sitzt' });

export function stageOf(step) { return step <= 2 ? 1 : step <= 4 ? 2 : 3; }

export function isNew(p) { return !p || (!p.s && !p.x); }
export function isRetired(p) { return !!(p && p.x); }
export function isDue(p, day) { return !!(p && p.s && !p.x && p.d <= day); }

// Infer the review day from the interval for pre-1.9 saves.
export function reviewedToday(p, day) {
  if (!p) return false;
  if (p.lr != null) return p.lr === day;
  return !!p.s && p.d === day + (LEGACY_INTERVAL[p.s] || 0);
}

// A passive introduction unlocks Abrufen the next day. A review or retirement can unlock it sooner.
export function activeReady(pp, day) {
  if (!pp) return false;
  return !!pp.x || pp.s >= 2 || (!!pp.s && pp.seen !== day);
}

function copyRecord(record) {
  return record ? { ...record } : { r: 0, l: 0, nm: 0, cl: 0 };
}

// The caller owns this copy of the record.
function setRecordStage(p, stage, opts, day) {
  const prev = p.s || 0;
  stage = Math.max(1, Math.min(STEPS, stage));
  p.s = stage;
  let days = INTERVAL[stage];
  if (opts.factor) days = Math.max(1, Math.round(days * opts.factor));
  if (opts.failed) days = 1;
  p.d = day + days;
  if (p.seen == null) p.seen = day;
  p.lr = day;
  delete p.q;
  const event = !opts.silent && prev !== stage
    ? { from: prev, to: stage, why: opts.why || (opts.failed ? 'wrong' : (prev ? 'correct' : 'new')) }
    : null;
  return { record: p, event };
}

export function stageRecord(record, stage, opts = {}, day) {
  return setRecordStage(copyRecord(record), stage, opts, day);
}

export function applyOutcome(record, { correct, errType, opts }, day) {
  const p = copyRecord(record);
  p.r = (p.r || 0) + 1;
  if (!correct) {
    p.l = (p.l || 0) + 1;
    if (errType === 'near') p.nm = (p.nm || 0) + 1;
    else p.cl = (p.cl || 0) + 1;
  }
  const s = p.s || 1;
  if (correct) return setRecordStage(p, s + 1, Object.assign({ why: 'correct' }, opts || {}), day);
  return setRecordStage(p, s - 1, { failed: true, why: 'wrong' }, day);
}

export function introduceRecord(record, day) {
  const p = copyRecord(record);
  p.s = 1;
  p.d = day + 1;
  p.seen = day;
  p.lr = day;
  delete p.q;
  return { record: p, event: null };
}

export function retireRecord(record, day) {
  const p = copyRecord(record);
  const prev = p.s || 0;
  p.x = 1;
  p.xd = day;
  delete p.q;
  return { record: p, event: { from: prev, to: 0, retired: true, why: 'retire' } };
}

export function autoRetirePassive(cardEntry, card, { side, correct, opts }, day) {
  const passive = cardEntry?.p;
  if (side !== 'a' || correct !== true || opts?.factor || passiveOnly(card) || isRetired(passive)) return null;
  const { record, event } = retireRecord(passive, day);
  record.auto = 1;
  return { record, event: { ...event, why: 'active_mastered' } };
}
