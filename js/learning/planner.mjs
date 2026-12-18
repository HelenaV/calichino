import { SIDES } from '../storage/progress-codec.mjs';
import { kindOf, passiveOnly } from './card-kinds.mjs';
import { activeReady, isDue, isNew, reviewedToday, stageOf } from './progress.mjs';

const PULL_AHEAD_DAYS = 3;
const MAX_PULL_AHEAD = 30;
export const KONJ_PER_ROUND = 12;
export const VERB_TENSE_ORDER = Object.freeze(['Presente', 'Futuro', 'Indefinido', 'Imperfecto']);
const MODO_SINGLE = Object.freeze(['subjuntivo', 'imperativo', 'condicional']);

function prog(progress, id, side) {
  const entry = progress[id];
  return entry ? entry[side] : undefined;
}

function cardIndex({ cards, byId }) {
  return byId ?? Object.fromEntries(cards.map(c => [c.id, c]));
}

export function unitKey(u) { return u.id + ':' + u.side; }

export function shuffle(items, rng) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Konjugation and the Modo packs have their own sessions.
export function activeCards({ cards, settings }) {
  const ks = settings.kinds;
  return cards.filter(c => kindOf(c) !== 'konjugation' && !c.modo && ks.includes(kindOf(c)));
}

export function dueUnits(ctx) {
  const { progress, day } = ctx;
  const out = [];
  activeCards(ctx).forEach(c => SIDES.forEach(side => {
    if (isDue(prog(progress, c.id, side), day)) out.push({ id: c.id, side });
  }));
  return out;
}

export function allDeckNewCards({ cards }) {
  return cards.filter(c => kindOf(c) !== 'konjugation' && kindOf(c) !== 'synonym' && kindOf(c) !== 'signal' && !c.modo);
}

export function newUnits(ctx, allDecks) {
  const { progress, day } = ctx;
  const list = [];
  const eligible = allDecks ? allDeckNewCards(ctx) : activeCards(ctx);
  eligible.forEach(c => {
    const pp = prog(progress, c.id, 'p');
    if (isNew(pp)) list.push({ id: c.id, side: 'p', c });
    if (!passiveOnly(c) && isNew(prog(progress, c.id, 'a')) && activeReady(pp, day)) list.push({ id: c.id, side: 'a', c });
  });
  // Round-robin across kinds, preserving the mix within each rank after sorting.
  const groups = {};
  list.forEach(u => { const k = kindOf(u.c); (groups[k] = groups[k] || []).push(u); });
  const keys = Object.keys(groups), mixed = [];
  for (let i = 0; mixed.length < list.length; i++) keys.forEach(k => { if (groups[k][i]) mixed.push(groups[k][i]); });
  mixed.sort((a, b) => (a.c.rank || 3) - (b.c.rank || 3));
  // Units flagged "lernen" in placement come first.
  const flagged = u => { const p = prog(progress, u.id, u.side); return p && p.q; };
  return mixed.filter(flagged).concat(mixed.filter(u => !flagged(u))).map(u => ({ id: u.id, side: u.side }));
}

export function themeNewUnits(ctx, tid) {
  const byId = cardIndex(ctx);
  return newUnits(ctx, true).filter(u => (byId[u.id].themes || []).includes(tid));
}

export function themeOfDay(ctx) {
  const { themes, meta, day } = ctx;
  if (!themes.length) return null;
  const pick = meta.themePick;
  if (pick && pick.day === day) {
    const t = themes.find(x => x.id === pick.id);
    if (t) return t;
  }
  // Rotate by day and skip themes without new units.
  for (let k = 0; k < themes.length; k++) {
    const t = themes[(day + k) % themes.length];
    if (themeNewUnits(ctx, t.id).length) return t;
  }
  return themes[day % themes.length];
}

export function newSessionUnits(ctx) {
  const { meta, settings, day } = ctx;
  const rec = meta.days[day] || {};
  const newCount = meta.newDay === day ? meta.newCount : 0;
  // Each extra round after the first one is done offers another full batch.
  const left = rec.n ? settings.newPerDay : Math.max(0, settings.newPerDay - newCount);
  const th = themeOfDay(ctx);
  const own = th ? themeNewUnits(ctx, th.id) : [];
  const out = own.slice(0, left);
  if (out.length < left) {
    const have = new Set(out.map(unitKey));
    newUnits(ctx).forEach(u => { if (out.length < left && !have.has(unitKey(u))) out.push(u); });
  }
  // Offer at most one direction of each card.
  const seen = new Set();
  const uniq = [];
  out.forEach(u => { if (!seen.has(u.id)) { seen.add(u.id); uniq.push(u); } });
  return { units: uniq, fromTheme: Math.min(own.length, left) };
}

export function reviewQueue(ctx) {
  const { progress, day, rng, answered = {} } = ctx;
  const byId = cardIndex(ctx);
  const due = dueUnits(ctx);
  const ths = u => byId[u.id].themes || [];
  const cnt = {};
  due.forEach(u => ths(u).forEach(x => { cnt[x] = (cnt[x] || 0) + 1; }));
  const have = new Set(due.map(unitKey));
  const early = [];
  activeCards(ctx).forEach(c => SIDES.forEach(side => {
    if (side === 'a' && passiveOnly(c)) return;
    const p = prog(progress, c.id, side);
    if (!p || !p.s || p.x || p.d <= day || p.d > day + PULL_AHEAD_DAYS) return;
    if (stageOf(p.s) < 2) return;
    if (reviewedToday(p, day)) return;
    if (have.has(c.id + ':' + side)) return;
    if (answered[c.id + ':' + side]) return;
    if ((c.themes || []).some(x => cnt[x])) early.push({ id: c.id, side, early: true });
  }));
  const byDueDate = (a, b) => prog(progress, a.id, a.side).d - prog(progress, b.id, b.side).d;
  const pullAhead = early.sort(byDueDate).slice(0, MAX_PULL_AHEAD);
  // Assign each unit to its theme with the most due cards. Unthemed groups go last, by kind.
  const groupOf = u => {
    const ts = ths(u).filter(x => cnt[x]);
    return ts.length ? ts.sort((a, b) => cnt[b] - cnt[a])[0] : '~' + kindOf(byId[u.id]);
  };
  const groups = new Map();
  shuffle(due, rng).sort(byDueDate).concat(pullAhead).forEach(u => {
    const g = groupOf(u);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(u);
  });
  const order = [...groups.keys()].sort((a, b) => (a[0] === '~') - (b[0] === '~') || groups.get(b).length - groups.get(a).length);
  return order.flatMap(g => groups.get(g).map(u => ({ id: u.id, side: u.side, kind: 'review', group: g, early: !!u.early })));
}

// The general Konjugation entry introduces only its own forms. Reviews include Modo and Signalwörter.
export function konjCards({ cards }) {
  return cards.filter(c => kindOf(c) === 'konjugation' && c.mc && c.mc.de_es && !c.modo);
}

export function konjAllCards({ cards }) {
  return cards.filter(c => (kindOf(c) === 'konjugation' && c.mc && c.mc.de_es) || kindOf(c) === 'signal');
}

export function konjDue(ctx, tense) {
  const { progress, day } = ctx;
  const cards = tense == null ? konjAllCards(ctx) : konjCards(ctx);
  return cards
    .filter(c => (tense == null || c.verb?.tense === tense) && isDue(prog(progress, c.id, 'a'), day))
    .map(c => ({ id: c.id, side: 'a' }));
}

export function konjNew(ctx, tense) {
  return konjCards(ctx)
    .filter(c => (tense == null || c.verb?.tense === tense) && isNew(prog(ctx.progress, c.id, 'a')))
    .sort((a, b) => (a.rank || 3) - (b.rank || 3)).map(c => ({ id: c.id, side: 'a' }));
}

export function modoCards({ cards }, m) {
  return cards.filter(c => c.modo === m && (kindOf(c) === 'signal' || (c.mc && c.mc.de_es)))
    .sort((a, b) => (a.ord || 0) - (b.ord || 0));
}

export function modoDue(ctx, m) {
  const { progress, day } = ctx;
  return modoCards(ctx, m).filter(c => isDue(prog(progress, c.id, 'a'), day)).map(c => ({ id: c.id, side: 'a' }));
}

export function modoNew(ctx, m) {
  return modoCards(ctx, m).filter(c => isNew(prog(ctx.progress, c.id, 'a'))).map(c => ({ id: c.id, side: 'a' }));
}

// Im Wechsel is recommended once the three single packs have no new units.
export function wechselReady(ctx) { return MODO_SINGLE.every(m => !modoNew(ctx, m).length); }

export function dedupeQueue(queue) {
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
