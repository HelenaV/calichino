"""Flag competing translations in the built packs, in both directions."""
import json
import re
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / 'data'
SIDES = {'es': 'de_es', 'de': 'es_de'}


# These gaps specify a referent, event, direction or relationship that the
# translation alone cannot distinguish. Keep exceptions local to the contrast.
ALLOW = {
    'c-mi-jana': 'chera', 'c-chera': 'jaña',  # partner vs friend
    'v-la-llamo': 'le llamo',  # third person, not courtesy usted
    'v-la-ayudo': 'le ayudo',  # taught typical mistake (basic pack), never accepted
    'v-le-gusta': 'les gusta', 'v-les-gusta': 'le gusta',
    'v-verla': 'verlo', 'v-verlo': 'verla',
    't-fue-en-veranstaltung': 'estuvo',  # event location
    't-a-casa-de-donde-mi-tia': 'bei',  # destination
    'v-haber-futuro-unpersonlich': 'hay',  # conjecture: present hay is a different statement, trap on purpose
}
PRONOUNS = {
    'es': {'la', 'las', 'los', 'le', 'les'},
    'de': {'ihm', 'ihr', 'ihnen', 'sie', 'es', 'ihn', 'den', 'die',
           'es ihr', 'es ihm', 'sie ihr', 'sie ihm'},
}


def norm(text):
    return ' '.join(re.findall(r'\w+', text.lower()))


def answers(card, lang):
    mc = card['mc'][SIDES[lang]]
    if not mc:
        return set()
    return {norm(mc['correct']), *map(norm, mc.get('accept', []))}


def marked(sentence, lang):
    return norm(' '.join(re.findall(r'\[\[(.*?)\]\]', sentence[lang])))


def main():
    cards = [c for path in sorted((DATA / 'packs').glob('*.json'))
             for c in json.loads(path.read_text())['cards'] if c.get('mc')]
    translations = defaultdict(set)
    peers = defaultdict(set)
    for group in json.loads((DATA / 'synonyme.json').read_text())['groups']:
        forms = {norm(m['form']) for m in group['members']}
        for form in forms:
            peers['es', form].update(forms)

    for c in cards:
        # Tense alternatives depend on the time frame of this particular sentence.
        if c['kind'] == 'konjugation':
            for form in answers(c, 'es'):
                translations['es', form].add(norm(c['meaning']))
            continue
        es, de = answers(c, 'es'), answers(c, 'de')
        es.add(norm(c['term']))
        de.add(norm(c['meaning']))
        for lang, terms, glosses in [('es', es, de), ('de', de, es)]:
            for term in terms:
                peers[lang, term].update(terms)
                translations[lang, term].update(glosses)
            for s in [c['anchor'], *c['alts']]:
                if marked(s, lang):
                    translations[lang, marked(s, lang)].add(marked(s, 'de' if lang == 'es' else 'es'))

    count = 0
    for c in cards:
        for lang, side in SIDES.items():
            mc = c['mc'][side]
            if not mc:
                continue
            valid = answers(c, lang)
            other = 'de' if lang == 'es' else 'es'
            glosses = answers(c, other) | {norm(c['meaning' if lang == 'es' else 'term'])}
            glosses.update(marked(s, other) for s in [c['anchor'], *c['alts']])
            traps = {norm(mc[k]) for k in ('near', 'wrong', 'wrong2')} - valid
            for trap in sorted(traps):
                for word in sorted(valid):
                    if ALLOW.get(c['id']) == trap:
                        continue
                    # Case, gender and number are the point of these pronoun drills.
                    if (c['id'].startswith(('t-le-', 't-les-', 't-la-', 't-las-', 't-los-', 't-lo-', 't-se-'))
                            and {word, trap} <= PRONOUNS[lang]):
                        continue
                    shared = glosses & translations[lang, word] & translations[lang, trap] - {''}
                    if c['kind'] == 'konjugation':
                        shared &= {norm(c['meaning'])}
                    if trap in peers[lang, word] or shared:
                        print(c['id'], lang, word, 'vs', trap, sorted(shared))
                        count += 1
                        break
    print(f'lint_synonym_traps: {len(cards)} cards, {count} findings')
    return bool(count)


if __name__ == '__main__':
    raise SystemExit(main())
