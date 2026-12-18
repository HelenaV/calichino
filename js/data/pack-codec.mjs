import { DEFAULT_LOCALE, localizeCard, normalizeLocale } from './localize.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => typeof value === 'string' && value.length > 0;
const isPackInfo = value => isObject(value) && isId(value.id) && isId(value.file);

export function decodeIndex(json) {
  const v2 = json?.format === 'calichino.index' && json.schemaVersion === 2;
  if (!isObject(json) || (!v2 && json.format !== undefined && json.format !== 1) || !Array.isArray(json.packs)) {
    return { status: 'invalid', reason: 'Invalid pack index' };
  }
  const themes = json.themes === undefined ? [] : json.themes;
  if (!Array.isArray(themes) || !themes.every(isObject)) {
    return { status: 'invalid', reason: 'Invalid themes' };
  }
  for (const theme of themes) {
    if ('verbFormIds' in theme && (!Array.isArray(theme.verbFormIds) ||
        !theme.verbFormIds.every(id => isId(id) && id.trim()))) {
      return { status: 'invalid', reason: 'Invalid theme verbFormIds' };
    }
  }
  const ids = new Set();
  for (const info of json.packs) {
    if (!isPackInfo(info)) return { status: 'invalid', reason: 'Missing pack id or file' };
    if (ids.has(info.id)) return { status: 'invalid', reason: 'Duplicate pack id: ' + info.id };
    ids.add(info.id);
  }
  return { status: 'ok', index: json, packsInfo: json.packs, themes };
}

export function decodePack(json, info, locale = DEFAULT_LOCALE) {
  const v2 = json?.format === 'calichino.pack' && json.schemaVersion === 2;
  if (!isPackInfo(info) || !isObject(json) || !Array.isArray(json.cards) ||
      (!v2 && (json.schemaVersion !== undefined || json.format === 'calichino.pack')) ||
      !json.cards.every(card => isObject(card) && isId(card.id) && (!('i18n' in card) || isObject(card.i18n)))) {
    return { status: 'invalid', reason: 'Invalid pack or card shape' };
  }
  if (v2) {
    const ids = new Set();
    for (const card of json.cards) {
      if (ids.has(card.id)) return { status: 'invalid', reason: 'Duplicate card id: ' + card.id };
      ids.add(card.id);
    }
  }
  locale = normalizeLocale(locale);
  const cards = json.cards.map(card => {
    const normalized = {
      ...card,
      deck: card.deck || json.deck || info.deck,
      pack: info.id,
      source: card.source || json.source || info.source || ''
    };
    return card.i18n || locale !== DEFAULT_LOCALE ? localizeCard(normalized, locale) : normalized;
  });
  return { status: 'ok', pack: { ...json, cards } };
}
