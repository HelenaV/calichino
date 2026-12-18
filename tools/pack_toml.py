"""Read schema v2 TOML packs and project them to runtime JSON."""

from copy import deepcopy
from pathlib import Path
import re
import tomllib


PACK_FIELDS = ('pack', 'deck', 'title', 'source')
MC_SLOTS = ('correct', 'near', 'wrong', 'wrong2')
LOCAL_FIELDS = {'meaning': 'meaning', 'note': 'note', 'literal': 'lit', 'origin': 'origin',
                'synNotes': 'synNotes', 'signalNote': 'signalNote'}
LOCAL_KEYS = {'syn_notes': 'synNotes', 'signal_note': 'signalNote'}
CARD_KEYS = {'passive_only': 'passiveOnly', 'lit_ok': 'litOk'}
MARKED = re.compile(r'\[\[(?:(?!\[\[|\]\]).)+\]\]', re.DOTALL)


def nonempty(value):
    return isinstance(value, str) and bool(value.strip())


def string_list(value):
    return isinstance(value, list) and all(nonempty(item) for item in value)


def check_markers(text, label, errors):
    remaining = MARKED.sub('', text)
    if '[[' in remaining or ']]' in remaining:
        errors.append(f'{label}: unbalanced [[marker]]')


def check_sentence(sentence, label, errors):
    if not isinstance(sentence, dict):
        errors.append(f'{label}: expected a sentence table')
        return
    for field in ('es', 'de'):
        if not nonempty(sentence.get(field)):
            errors.append(f'{label}.{field}: required sentence')
        elif not MARKED.search(sentence[field]):
            errors.append(f'{label}.{field}: missing [[marker]]')
    for field, value in sentence.items():
        if field == 'v':
            if not string_list(value):
                errors.append(f'{label}.v: expected an array of variants')
        elif not isinstance(value, str):
            errors.append(f'{label}.{field}: expected a string')
        else:
            check_markers(value, f'{label}.{field}', errors)


def option_key(text):
    return text.translate(str.maketrans('', '', '¿?¡!.,')).strip().lower()


def check_mc(mc, direction, label, errors):
    if not isinstance(mc, dict) or any(not nonempty(mc.get(slot)) for slot in MC_SLOTS):
        errors.append(f'{label}.{direction}: needs {", ".join(MC_SLOTS)}')
        return
    options = [option_key(mc[slot]) for slot in MC_SLOTS]
    if len(set(options)) != 4 or not all(options):
        errors.append(f'{label}.{direction}: needs four distinct options')
    accept = mc.get('accept', [])
    if (not string_list(accept) or len(accept) > 2 or
            any(option_key(item) not in options[1:] for item in accept)):
        errors.append(f'{label}.{direction}.accept: expected up to two of the distractor options')
    for slot in MC_SLOTS:
        check_markers(mc[slot], f'{label}.{direction}.{slot}', errors)


def check_locales(card, label, errors):
    locales = card.get('i18n')
    german = locales.get('de') if isinstance(locales, dict) else None
    if not isinstance(german, dict) or not nonempty(german.get('meaning')):
        errors.append(f'{label}.i18n.de.meaning: required German meaning')
    if not isinstance(locales, dict):
        return
    for lang, entry in locales.items():
        path = f'{label}.i18n.{lang}'
        if not isinstance(entry, dict):
            errors.append(f'{path}: expected a locale table')
            continue
        for field in sorted(entry.keys() & (LOCAL_FIELDS.keys() | LOCAL_KEYS.keys())):
            value = entry[field]
            if not isinstance(value, str):
                errors.append(f'{path}.{field}: expected a string')
            else:
                check_markers(value, f'{path}.{field}', errors)
        mc = entry.get('mc', {})
        if not isinstance(mc, dict):
            errors.append(f'{path}.mc: expected a multiple-choice table')
            continue
        passive, active = f'es_{lang}', f'{lang}_es'
        if lang == 'de':
            if not card.get('passive_only') and active not in mc:
                errors.append(f'{path}.mc.{active}: required Spanish options')
            if not card.get('modo') and passive not in mc:
                errors.append(f'{path}.mc.{passive}: required German options')
        for direction, options in mc.items():
            if direction not in (passive, active):
                errors.append(f'{path}.mc.{direction}: invalid direction for {lang}')
            else:
                check_mc(options, direction, f'{path}.mc', errors)


def build_sentences(value):
    return [value] if isinstance(value, dict) else value


def validate_toml_pack(data, known_card_ids=None):
    """Validate authoring tables. A full catalog can supply IDs for theme references."""
    if not isinstance(data, dict):
        return ['expected a pack table']
    errors = []
    if type(data.get('schema_version')) is not int or data['schema_version'] != 2:
        errors.append('schema_version must be 2')
    for field in PACK_FIELDS:
        if not nonempty(data.get(field)):
            errors.append(f'{field}: required pack field')
    if isinstance(data.get('pack'), str) and any(char in data['pack'] for char in ('/', '\\', '\x00')):
        errors.append('pack: expected an ID without path separators or null bytes')
    if 'theme' in data:
        theme = data['theme']
        if not isinstance(theme, dict) or not nonempty(theme.get('id')):
            errors.append('theme.id: required theme id')
        else:
            for field in ('emoji', 'title', 'focus'):
                if field in theme and not isinstance(theme[field], str):
                    errors.append(f'theme.{field}: expected a string')
            locales = theme.get('i18n', {})
            if not isinstance(locales, dict) or any(not isinstance(entry, dict) or any(
                    field in entry and not isinstance(entry[field], str) for field in ('title', 'focus')
            ) for entry in locales.values()):
                errors.append('theme.i18n: expected locale tables with title and focus strings')
            if 'verb_form_ids' in theme:
                ids = theme['verb_form_ids']
                if not string_list(ids) or len(set(ids)) != len(ids):
                    errors.append('theme.verb_form_ids: expected an array of unique non-empty IDs')
                elif known_card_ids is not None:
                    errors.extend(f'theme.verb_form_ids: unknown card ID {cid}' for cid in ids if cid not in known_card_ids)
    cards = data.get('cards')
    if not isinstance(cards, list) or not cards:
        return errors + ['cards: expected at least one card']
    ids = set()
    for i, card in enumerate(cards):
        if not isinstance(card, dict):
            errors.append(f'cards[{i}]: expected a card table')
            continue
        cid = card.get('id')
        label = cid if nonempty(cid) else f'cards[{i}]'
        for field in ('id', 'term', 'kind'):
            if not nonempty(card.get(field)):
                errors.append(f'{label}.{field}: required card field')
        if nonempty(cid):
            if cid in ids:
                errors.append(f'{cid}: duplicate card id')
            ids.add(cid)
        if card.get('type') not in ('Wort', 'Wendung'):
            errors.append(f'{label}.type: expected Wort or Wendung')
        if type(card.get('rank')) is not int or not 1 <= card['rank'] <= 5:
            errors.append(f'{label}.rank: expected an integer from 1 to 5')
        if not string_list(card.get('themes')):
            errors.append(f'{label}.themes: expected an array of theme IDs')
        for field in ('caliche', 'passive_only', 'lit_ok'):
            if field in card and not isinstance(card[field], bool):
                errors.append(f'{label}.{field}: expected a boolean')
        if 'modo' in card and (not isinstance(card['modo'], str) or card['modo'] not in (
                'subjuntivo', 'imperativo', 'condicional', 'wechsel', 'pronomen', 'ustedle')):
            errors.append(f'{label}.modo: expected a valid Modo pack')
        if 'ord' in card and (type(card['ord']) is not int or card['ord'] < 0):
            errors.append(f'{label}.ord: expected a non-negative integer')
        if card.get('kind') == 'konjugation' or card.get('modo') in ('subjuntivo', 'imperativo', 'condicional', 'wechsel'):
            verb = card.get('verb')
            if not isinstance(verb, dict) or not all(nonempty(verb.get(key)) for key in ('inf', 'tense', 'person')):
                errors.append(f'{label}.verb: conjugation cards require inf, tense and person')
        check_sentence(card.get('anchor'), f'{label}.anchor', errors)
        for field in ('alts', 'build'):
            if field == 'build' and field not in card:
                continue
            sentences = card.get(field)
            if field == 'build':
                sentences = build_sentences(sentences)
            if not isinstance(sentences, list):
                errors.append(f'{label}.{field}: expected an array of sentences')
                continue
            for j, sentence in enumerate(sentences):
                check_sentence(sentence, f'{label}.{field}[{j}]', errors)
        check_locales(card, label, errors)
    return errors


def parse_toml_pack(path):
    """Return validated TOML pack data with the pack's deck inherited by each card."""
    try:
        with Path(path).open('rb') as file:
            data = tomllib.load(file)
    except (OSError, ValueError) as error:
        return {}, [str(error)]
    errors = validate_toml_pack(data)
    if not errors:
        for card in data['cards']:
            card.setdefault('deck', data['deck'])
    return data, [f'{Path(path).name}: {error}' for error in errors]


def to_v1_card(card):
    """Project a validated card to the legacy German JSON shape."""
    projected = {CARD_KEYS.get(key, key): deepcopy(value) for key, value in card.items() if key != 'i18n'}

    def german_sentence(sentence):
        return {key: value for key, value in sentence.items() if key in ('es', 'de', 'v', 'sig')}

    projected['anchor'] = german_sentence(projected['anchor'])
    projected['alts'] = [german_sentence(sentence) for sentence in projected['alts']]
    if 'build' in projected:
        projected['build'] = [german_sentence(sentence) for sentence in build_sentences(projected['build'])]
    german = card['i18n']['de']
    projected['note'] = ''
    for key, value in german.items():
        legacy = LOCAL_FIELDS.get(LOCAL_KEYS.get(key, key))
        if legacy:
            projected[legacy] = deepcopy(value)
    projected['mc'] = {direction: deepcopy(german.get('mc', {}).get(direction)) for direction in ('de_es', 'es_de')}
    return projected


def to_v2_pack(parsed, *, cards=None):
    """Emit v2 JSON, optionally using German cards enriched by the legacy build pipeline."""
    if cards is None:
        cards = [to_v1_card(card) for card in parsed['cards']]
    result = {'format': 'calichino.pack', 'schemaVersion': 2, **{key: parsed[key] for key in PACK_FIELDS}, 'cards': []}
    for author, german_card in zip(parsed['cards'], cards, strict=True):
        shared = deepcopy(german_card)
        locales = deepcopy(author['i18n'])
        for entry in locales.values():
            for key, output_key in LOCAL_KEYS.items():
                if key in entry:
                    entry[output_key] = entry.pop(key)
        german = locales['de']
        for key, legacy in LOCAL_FIELDS.items():
            if legacy in shared:
                german[key] = shared.pop(legacy)
        for field in ('anchor', 'alts', 'build'):
            if field not in shared:
                continue
            sentences = [author[field]] if field == 'anchor' else build_sentences(author[field])
            translated = [shared[field]] if field == 'anchor' else shared[field]
            for lang in sorted({key for sentence in sentences for key in sentence} - {'es', 'v', 'sig'}):
                translations = [sentence.get(lang) for sentence in sentences]
                locales.setdefault(lang, {})[field] = translations[0] if field == 'anchor' else translations
            for sentence in translated:
                sentence.pop('de', None)
        mc = shared.pop('mc')
        # Author a single shared Spanish option set unless a locale supplies its own traps.
        active_overrides = any(f'{lang}_es' in entry.get('mc', {}) for lang, entry in locales.items() if lang != 'de')
        if not active_overrides:
            shared['mc'] = {'de_es': mc['de_es']}
            german.get('mc', {}).pop('de_es', None)
        if mc['es_de'] is None:
            shared.setdefault('mc', {})['es_de'] = None
        shared['i18n'] = locales
        result['cards'].append(shared)
    return result
