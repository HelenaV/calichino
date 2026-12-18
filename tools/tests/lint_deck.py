#!/usr/bin/env python3
"""Report deck audit findings from the shipped JSON packs."""

import argparse
from collections import Counter, defaultdict
from functools import cache
import json
from pathlib import Path
import re
import unicodedata

from lint_distractors import PACKS, fold
from lint_notes import split_segs
from lint_synonym_traps import SIDES, marked, norm
from build_packs import tile_words
from conj_tables import RULES, table
from es_stress import same_pronunciation, strip_acutes
import notes_policy as P


RULE_NAMES = (
    'VOS', 'VOSOTROS', 'TRAP_IS_ACCEPTED', 'HIGHLIGHT_MISMATCH',
    'NOTE_FOREIGN_WORD', 'SPLIT_HIGHLIGHT', 'NOTE_SPAIN', 'TILES', 'TILE_ACCENT_TWIN',
    'MC_SPELLING_TWIN', 'MISSING_FIELDS',
)
ROLES = ('correct', 'near', 'wrong', 'wrong2')
MARK = re.compile(r'\[\[([^\[\]]+)\]\]')
TILE_DIACRITICS = re.compile(r'n[\u0300-\u036f]*\u0303[\u0300-\u036f]*|[\u0300-\u036f]')
WORD = re.compile(r'[^\W\d_]+')
NOTE_WORD = re.compile(r'[¿¡]?[^\W\d_]+')
QUOTES = re.compile(r'„([^“]+)“|"([^"]+)"')
SPANISH_MARK = re.compile(r'[áéíóúñ¿¡]', re.I)
SPAIN = re.compile(r'Spanien|España|spanisch aus Spanien|Kastili|Iberi|peninsular|Spain', re.I)
VOS_WORDS = {'vos', 'sos', 'ponete', 'andate', 'venite', 'sentate', 'quedate', 'levantate'}
VOS_IMPERATIVES = set('andá mirá vení decí hacé poné tené comé hablá'.split())
VOS_AMBIGUOUS = {'salí', 'oí', 'viví'}
VOS_ALLOW = set('''
    más además demás nomás detrás atrás través después interés inglés francés quizás jamás
    revés estés estás está acá allá ahí así sí sé tú mí té café bebé papá mamá sofá ojalá
    papás mamás país compás ciempiés cafés bebés chirís descortés arnés kermés cortés
    japonés portugués holandés danés irlandés escocés burgués marqués entremés anís París
'''.lower().split())
VOSOTROS_WORDS = set('vosotros vosotras vuestro vuestra vuestros vuestras os idos sois vais dais veis'.split())
VOSOTROS_END = re.compile(r'(?:áis|éis|íais|í+i+s)$')
VOSOTROS_ALLOW = set('''
    caos dios adios adiós guineos cuilios cambios vidrios precios horarios varios negocios
    microbios principios feos columpios sucios videos rodeos estudios nervios museos deseos
    empleos paseos correos recreos trofeos envíos míos tíos ríos líos fríos vacíos
    serios medios sitios patios genios barrios episodios incendios
'''.split())
DE_ARTICLES = set('der die das den dem des ein eine einen einem einer eines'.split())
NOTE_HOMOGRAPHS = set('a am an da de die du es in la las los me no so son te tu un'.split())


def string(value):
    return value if isinstance(value, str) else ''


def mapping(value):
    return value if isinstance(value, dict) else {}


def items(value):
    return value if isinstance(value, list) else []


def words(value):
    return WORD.findall(value.lower())


def sentences(card, key):
    return [mapping(s) for s in ([card.get(key)] if key == 'anchor' else items(card.get(key)))]


def option_texts(options, roles=ROLES):
    return [string(options.get(role)) for role in roles] + list(map(string, items(options.get('accept'))))


def tile_fold_key(tile):
    decomposed = unicodedata.normalize('NFD', tile.strip().lower())
    return unicodedata.normalize('NFC', TILE_DIACRITICS.sub(lambda m: 'ñ' if m[0][0] == 'n' else '', decomposed))


def tile_accent_twins(fit, wrong):
    by_key = defaultdict(list)
    for tile in fit:
        key = tile_fold_key(tile)
        if key:
            by_key[key].append(tile)
    for tile in wrong:
        for match in by_key.get(tile_fold_key(tile), ()):
            yield f'{match!r} / {tile!r}'


def phonetic_key(text):
    text = strip_acutes(text).lower()
    text = ''.join(ch for ch in text if not unicodedata.category(ch).startswith('P'))
    text = text.replace('ll', 'y').replace('v', 'b').replace('z', 's')
    text = re.sub(r'c(?=[ei])', 's', text)
    text = re.sub(r'g(?=[ei])', 'j', text)
    text = re.sub(r'qu(?=[ei])|c(?=[aou])', 'k', text)
    return fold(re.sub(r'ch|h', lambda match: 'ch' if match[0] == 'ch' else '', text))


def mc_spelling_twins(mc):
    correct = string(mc.get('correct'))
    key = phonetic_key(correct)
    if not key:
        return
    accentless = strip_acutes(fold(correct)).lower()
    for role in ROLES[1:]:
        trap = string(mc.get(role))
        if phonetic_key(trap) != key:
            continue
        if strip_acutes(fold(trap)).lower() == accentless and not same_pronunciation(correct, trap):
            continue
        yield f'{role}: {correct!r} / {trap!r}'


def german_stems(value):
    plain = unicodedata.normalize('NFD', value.lower().replace('ß', 'ss'))
    plain = ''.join(ch for ch in plain if not unicodedata.combining(ch))
    return [w[:5] for w in words(plain) if w not in DE_ARTICLES]


@cache
def verb_words(inf):
    try:
        return {w for tense in RULES for _, form in table(inf, tense) for w in words(form)}
    except ValueError:
        return set()


def dialect_hits(text, standard, infinitives):
    vos, vosotros = set(), set()
    tokens = words(text)
    for word in tokens:
        ar_base = word[:-1] + 'ar'
        present = word.endswith(('ás', 'és', 'ís')) and (
            not word.endswith('rás') or word[:-2] + 'ar' in infinitives or word[:-1] in VOS_IMPERATIVES
        )
        if word in VOS_WORDS or (word not in VOS_ALLOW and word not in standard and (
            present or word in VOS_IMPERATIVES
            or (word in VOS_AMBIGUOUS and len(tokens) == 1)
            or (word.endswith('á') and (not word.endswith('rá') or ar_base in infinitives))
            or (word.endswith('é') and word[:-1] + 'er' in infinitives and ar_base not in infinitives)
        )):
            vos.add(word)
        if word in VOSOTROS_WORDS or (word not in VOSOTROS_ALLOW and (
            VOSOTROS_END.search(word) or word.endswith(('aos', 'eos', 'ios', 'íos'))
        )):
            vosotros.add(word)
    return vos, vosotros


def missing_fields(card, options, examples):
    issues = [key for key in ('id', 'term', 'meaning', 'kind', 'type') if not string(card.get(key)).strip()]
    if not card.get('rank') or not str(card['rank']).strip():
        issues.append('rank')
    if not isinstance(card.get('note'), str):
        issues.append('note (string)')

    def has_mark(sentence, lang):
        return any(m.strip() for m in MARK.findall(string(sentence.get(lang))))

    anchor = examples[0]
    issues.extend(f'anchor.{lang} highlight' for lang in ('es', 'de') if not has_mark(anchor, lang))
    if sum(all(has_mark(s, lang) for lang in ('es', 'de')) for s in examples[1:]) < 2:
        issues.append('fewer than 2 highlighted alts')
    raw_mc = mapping(card.get('mc'))
    for lang, side in SIDES.items():
        if side == 'es_de' and card.get('kind') == 'konjugation' and side in raw_mc and raw_mc[side] is None:
            continue
        values = [fold(string(options[lang].get(role))).lower() for role in ROLES]
        if not options[lang]:
            issues.append(f'mc.{side} missing or empty')
        else:
            issues.extend(f'mc.{side}.{role}' for role, value in zip(ROLES, values) if not value)
            present = [value for value in values if value]
            if len(set(present)) != len(present):
                issues.append(f'mc.{side} duplicate options')
    return issues


def note_glosses(note):
    for segment in split_segs(note):
        head, equals, gloss = segment.partition('=')
        if equals:
            head = re.sub(r'\s*\([^()]*\)\s*$', '', head)
            yield re.split(r'[:,(]', head)[-1].strip(), gloss.strip()


def audit(cards):
    hits = {rule: [] for rule in RULE_NAMES}
    missing = defaultdict(list)
    taught = defaultdict(list)
    deck_es, deck_de, infinitives = set(), set(), set()
    seen_tiles = set()
    ids = Counter(string(c.get('id')).strip() for _, c in cards)
    prepared = []

    for card_id, card in cards:
        kind = card.get('kind')
        term = string(card.get('term'))
        meaning = string(card.get('meaning'))
        options = {lang: mapping(mapping(card.get('mc')).get(side)) for lang, side in SIDES.items()}
        answers = {lang: option_texts(mc, ('correct',)) for lang, mc in options.items()}
        examples = sentences(card, 'anchor') + sentences(card, 'alts')
        builds = sentences(card, 'build')
        de_lines = [string(s.get('de')) for s in examples + builds]
        deck_de.update(words(' '.join(de_lines + option_texts(options['de']) + [term if kind == 'synonym' else meaning])))
        if kind != 'konjugation':
            context = {
                'es': set(w[:5] for w in words(' '.join([term, *answers['es']])) if len(w) >= 4),
                'de': {w for w in german_stems(' '.join([meaning, *answers['de']])) if len(w) >= 4},
            }
            for lang in SIDES:
                terms = set(map(norm, answers[lang]))
                if lang == ('de' if kind == 'synonym' else 'es'):
                    terms.add(norm(term))
                for key in sorted(terms - {''}):
                    taught[lang, key].append((card_id, term if kind == 'synonym' else meaning, context))
        else:
            context = {}

        all_sentences = examples + builds
        es_lines = [string(s.get('es')) for s in all_sentences] + option_texts(options['es'])
        es_lines += [string(v) for s in all_sentences for v in items(s.get('v'))]
        sig_lines = [string(mapping(s).get('es')) for s in items(mapping(card.get('sig')).get('items'))]
        own_es = [*es_lines, *sig_lines]
        if kind != 'synonym':
            own_es.append(P.own_text({'term': term, 'alts': [{'es': string(s.get('es'))} for s in examples]}))
        inf = string(mapping(card.get('verb')).get('inf')).lower()
        bases = (w.removesuffix('se') for w in words(f'{term} {inf}'))
        infinitives.update(w for w in bases if w.endswith(('ar', 'er', 'ir', 'ír')))
        deck_es.update(words(' '.join(own_es)))
        prepared.append((card_id, card, options, answers, examples, builds, es_lines, own_es, de_lines, context))

    note_es = deck_es - deck_de - NOTE_HOMOGRAPHS
    for card_id, card, options, answers, examples, builds, es_lines, own_es, de_lines, context in prepared:
        kind = card.get('kind')
        verb = mapping(card.get('verb'))
        rows = items(mapping(verb.get('table')).get('rows'))
        inf = string(verb.get('inf')).lower()
        standard = verb_words(inf) | {w for row in rows for cell in items(row) for w in words(string(cell))}
        # The standalone synonym index has members; the exercise tiles live on pack cards.
        syn = mapping(card.get('syn'))
        fit = [string(mapping(t).get('t')) if isinstance(t, dict) else string(t) for t in items(syn.get('fit'))]
        wrong = list(map(string, items(syn.get('wrong'))))
        tiles = fit + wrong
        hits['TILE_ACCENT_TWIN'].extend((card_id, msg) for msg in tile_accent_twins(fit, wrong))
        hits['MC_SPELLING_TWIN'].extend((card_id, msg) for msg in mc_spelling_twins(options['es']))
        # Signal cards show the infinitive in place of the highlighted form.
        sig_fit, sig_wrong = [], []
        for raw in items(mapping(card.get('sig')).get('items')):
            item = mapping(raw)
            text = MARK.sub(lambda _: string(item.get('inf')), string(item.get('es')), count=1)
            (sig_fit if item.get('subj') else sig_wrong).append(text)
        hits['TILE_ACCENT_TWIN'].extend((card_id, msg) for msg in tile_accent_twins(sig_fit, sig_wrong))
        for s in builds:
            es = string(s.get('es'))
            if MARK.search(es):
                tiles.extend(tile_words(es))
            for variant in items(s.get('v')):
                tiles.extend(tile_words(f'[[{string(variant)}]]'))
        for line in dict.fromkeys(es_lines + tiles):
            for rule, tokens in zip(RULE_NAMES[:2], dialect_hits(line, standard, infinitives)):
                if tokens:
                    hits[rule].append((card_id, f'{", ".join(sorted(tokens))} in {line}'))
        for tile in tiles:
            if tile not in seen_tiles and any(ch.isupper() or (
                ch not in '¿¡?!' and unicodedata.category(ch).startswith('P')
            ) for ch in tile):
                seen_tiles.add(tile)
                hits['TILES'].append((card_id, tile))

        if kind != 'konjugation':
            for lang, mc in options.items():
                valid = set(map(norm, answers[lang]))
                other_lang = 'de' if lang == 'es' else 'es'
                for trap in dict.fromkeys(string(mc.get(role)) for role in ROLES[1:]):
                    key = norm(trap)
                    if key and key not in valid:
                        trap_stems = german_stems(trap) if lang == 'de' else [w[:5] for w in words(trap)]
                        overlaps_answer = context[lang].intersection(trap_stems)
                        for other_id, meaning, other_context in taught[lang, key]:
                            # Reuse elsewhere is common in the deck. Keep possible collisions
                            # whose wording or translation also overlaps this card's answer.
                            overlaps = overlaps_answer or context[other_lang] & other_context[other_lang]
                            if other_id != card_id and overlaps:
                                hits['TRAP_IS_ACCEPTED'].append((card_id, f'{SIDES[lang]} {trap!r} → {other_id} ({meaning})'))

        seen_splits = set()
        for line in de_lines:
            pieces = tuple(map(norm, MARK.findall(line)))
            if len(pieces) >= 2 and pieces not in seen_splits:
                seen_splits.add(pieces)
                hits['SPLIT_HIGHLIGHT'].append((card_id, line))
        de_answers = set(german_stems(' '.join(answers['de'])))
        highlights = set()
        if kind != 'konjugation':
            highlights = {stem for line in de_lines[:len(examples)] for stem in german_stems(marked({'de': line}, 'de'))}
            if de_answers and highlights and highlights.isdisjoint(de_answers):
                line = next(line for line in de_lines[:len(examples)] if MARK.search(line))
                hits['HIGHLIGHT_MISMATCH'].append((card_id, line))

        note = string(card.get('note'))
        glosses = list(note_glosses(note))
        if kind != 'konjugation' and (de_answers or highlights):
            for head, gloss in glosses:
                stems = german_stems(gloss)
                head_es = SPANISH_MARK.search(head) or note_es.intersection(words(head))
                gloss_es = not gloss[:1].isupper() and note_es.intersection(words(gloss)[:1])
                if head_es and not gloss_es and stems and stems[0] not in (de_answers | highlights):
                    hits['HIGHLIGHT_MISMATCH'].append((card_id, f'{head} = {gloss}'))

        if note:
            own = set(words(' '.join([*own_es, *de_lines, *option_texts(options['de']), inf,
                                     string(card.get('term')), string(card.get('meaning'))]))) | standard
            quoted = [a or b for a, b in QUOTES.findall(note)]
            candidates = NOTE_WORD.findall(' '.join(quoted + [head for head, _ in glosses]).lower())
            foreign = {w.lstrip('¿¡') for w in candidates if SPANISH_MARK.search(w) or w in note_es} - own
            if foreign:
                hits['NOTE_FOREIGN_WORD'].append((card_id, f'{", ".join(sorted(foreign))} in {note}'))
        for key in ('note', 'term', 'meaning'):
            value = string(card.get(key))
            if SPAIN.search(value):
                hits['NOTE_SPAIN'].append((card_id, f'{key}: {value}'))

        issues = missing_fields(card, options, examples)
        if ids[string(card.get('id')).strip()] > 1 and string(card.get('id')).strip():
            issues.append('duplicate id')
        if issues:
            missing[(string(kind) or 'unknown', ', '.join(issues))].append(card_id)

    missing_count = sum(map(len, missing.values()))
    for (kind, issues), card_ids in sorted(missing.items()):
        if missing_count > 40 and len(card_ids) > 1:
            hits['MISSING_FIELDS'].append((card_ids[0], f'{kind}: {issues} ({len(card_ids)} cards, first ID shown)'))
        else:
            hits['MISSING_FIELDS'].extend((cid, f'{kind}: {issues}') for cid in card_ids)
    counts = {rule: len(hits[rule]) for rule in RULE_NAMES}
    counts['MISSING_FIELDS'] = missing_count
    return hits, counts


def report(hits, counts, markdown=False):
    lines = []
    for rule, findings in hits.items():
        lines.extend([f'## {rule}', ''] if markdown else [rule])
        for card_id, message in findings:
            short = ' '.join(message.split())
            if len(short) > 200:
                short = short[:199] + '…'
            lines.append(f'{"- " if markdown else ""}{rule} | {card_id} | {short}')
        lines.append('')
    lines.extend(['## Counts', '', '| Rule | Hits |', '| --- | ---: |'] if markdown else ['Rule | Hits', '--- | ---:'])
    lines.extend(f'| {rule} | {count} |' if markdown else f'{rule} | {count}' for rule, count in counts.items())
    return '\n'.join(lines) + '\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--md', type=Path, help='also write the report to this Markdown file')
    parser.add_argument('--strict', action='store_true', help='exit 1 if any findings are reported')
    args = parser.parse_args()
    cards = []
    for path in sorted(PACKS.glob('*.json')):
        for index, card in enumerate(json.loads(path.read_text(encoding='utf-8'))['cards'], 1):
            card_id = string(card.get('id')).strip() or f'{path.stem}#{index}'
            cards.append((card_id, card))
    hits, counts = audit(cards)
    print(report(hits, counts), end='')
    if args.md:
        args.md.write_text(report(hits, counts, markdown=True), encoding='utf-8')
    return int(counts['TILE_ACCENT_TWIN'] > 0 or counts['MC_SPELLING_TWIN'] > 0 or (args.strict and any(counts.values())))


if __name__ == '__main__':
    raise SystemExit(main())
