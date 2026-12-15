const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => typeof value === 'string' && value.length > 0;
const isPackInfo = value => isObject(value) && isId(value.id) && isId(value.file);

export function decodeIndex(json) {
  if (!isObject(json) || (json.format !== undefined && json.format !== 1) || !Array.isArray(json.packs)) {
    return { status: 'invalid', reason: 'Invalid pack index' };
  }
  const themes = json.themes === undefined ? [] : json.themes;
  if (!Array.isArray(themes) || !themes.every(isObject)) {
    return { status: 'invalid', reason: 'Invalid themes' };
  }
  const ids = new Set();
  for (const info of json.packs) {
    if (!isPackInfo(info)) return { status: 'invalid', reason: 'Missing pack id or file' };
    if (ids.has(info.id)) return { status: 'invalid', reason: 'Duplicate pack id: ' + info.id };
    ids.add(info.id);
  }
  return { status: 'ok', index: json, packsInfo: json.packs, themes };
}

export function decodePack(json, info) {
  if (!isPackInfo(info) || !isObject(json) || !Array.isArray(json.cards) ||
      !json.cards.every(card => isObject(card) && isId(card.id))) {
    return { status: 'invalid', reason: 'Invalid pack or card shape' };
  }
  const cards = json.cards.map(card => ({
    ...card,
    deck: card.deck || json.deck || info.deck,
    pack: info.id,
    source: card.source || json.source || info.source || ''
  }));
  return { status: 'ok', pack: { ...json, cards } };
}
