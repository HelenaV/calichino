#!/usr/bin/env python3
"""Build data/packs/*.json + data/index.json from tools/src/*.txt and validate.

Usage:  python3 tools/build_packs.py          (build + validate)
        python3 tools/build_packs.py --check  (validate only, no writing)
Pack meta (title, deck) comes from PACKS below; add a line there for a new pack.
"""
import json, re, sys, unicodedata, hashlib, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'tools' / 'src'
OUT = ROOT / 'data'

PACKS = [  # id, file stem, deck, title, source
    ('verben-01', 'verben-01', 'verben', 'Unregelmäßige Verben 1', 'calichino-v1'),
    ('wortschatz-01', 'wortschatz-01', 'wortschatz', 'Wortschatz B1/B2 – Alltag, Markt & Backen', 'calichino-v1'),
    ('caliche-01', 'caliche-01', 'caliche', 'Caliche & lateinamerikanische Ausdrücke 1', 'calichino-v1'),
    ('wendungen-01', 'wendungen-01', 'wendungen', 'Alltagswendungen 1', 'calichino-v1.2'),
]
PREFIX = {'verben': 'v', 'wortschatz': 'w', 'caliche': 'c', 'wendungen': 'e', 'themen': 't'}

# ---- Themen des Tages: id, emoji, title, grammar focus, own source file (or None), existing ids that belong to it ----
THEMES = [
 ('preise', '🛒', 'Preise & Handeln', 'usted-Formen & Pronomen: se lo dejo, ¿me lo deja?', 'themen-markt',
  'w-el-puesto w-el-vuelto w-cambio w-la-rebajita w-fiado w-el-pedido w-la-libra w-a-como-esta w-agotado w-sobrar w-cobrar '
  'w-la-ganancia w-la-clientela w-la-casera w-se-lo-envuelvo w-el-recibo e-costar-un-ojo-de-la-cara c-regaleme c-a-la-orden '
  'c-no-andar-pisto c-de-choto v-dar-imperativo-usted v-traer-presente-yo'),
 ('fruta', '🥭', 'Obst, Gemüse & Essen', 'estar + Zustand (maduro, pasado) & Mengen', 'themen-fruta',
  'c-el-loroco c-el-curtido c-las-riguas c-el-atol-de-elote c-la-pupusa-revuelta c-el-casamiento w-picar w-crudo w-un-fresco c-la-minuta'),
 ('infancia', '🧒', 'Als ich klein war', 'Imperfecto: Gewohnheiten von früher', 'themen-infancia',
  'v-ser-imperfecto-yo v-ir-imperfecto-yo v-ver-imperfecto-nosotros v-conocer-imperfecto-nosotros v-estar-imperfecto-nosotros '
  'c-la-piscucha c-cipote c-bicho c-chiris w-acordarse e-echar-de-menos w-extranar'),
 ('perros', '🐕', 'Hunde: Charakter & Ausrüstung', 'ser vs. estar & Imperativ', 'themen-perros',
  'c-chucho e-hacer-caso v-traer-imperativo-tu v-venir-imperativo-tu v-encontrar-indefinido-ellos-ellas c-ya-estuvo'),
 ('jardin', '🌱', 'Im Garten', 'Reflexiv mit se: se secó, se marchitó', 'themen-jardin',
  'w-huele-a v-ver-indefinido-yo c-que-chulo w-el-verano'),
 ('ayer', '📅', 'Was gestern passiert ist', 'Indefinido: abgeschlossene Ereignisse', None,
  'v-ser-indefinido-el-ella v-estar-indefinido-yo v-ir-indefinido-nosotros v-tener-indefinido-nosotros v-hacer-indefinido-el-ella '
  'v-poder-indefinido-yo v-querer-indefinido-el-ella v-decir-indefinido-ellos-ellas v-venir-indefinido-el-ella v-poner-indefinido-yo '
  'v-saber-indefinido-yo v-salir-indefinido-el-ella v-dar-indefinido-el-ella v-traer-indefinido-el-ella v-conocer-indefinido-yo '
  'v-pedir-indefinido-el-ella v-pedir-indefinido-ellos-ellas v-dormir-indefinido-el-ella v-dormir-indefinido-ellos-ellas '
  'v-seguir-indefinido-el-ella v-oir-indefinido-el-ella v-andar-indefinido-yo v-andar-indefinido-ustedes-ellos v-haber-indefinido-unpersonlich '
  'v-volver-indefinido-el-ella v-empezar-indefinido-yo v-caer-indefinido-el-ella e-de-repente w-se-me-olvido w-me-di-cuenta'),
 ('deseos', '💐', 'Gute Wünsche & Höflichkeit', 'que + Subjuntivo für Wünsche', 'themen-deseos',
  'v-tener-subjuntivo-usted v-dormir-subjuntivo-tu v-estar-subjuntivo-tu v-volver-subjuntivo-tu v-ser-subjuntivo-el-ella '
  'v-haber-subjuntivo-unpersonlich c-con-mucho-gusto c-dios-se-lo-pague c-primero-dios c-como-amanecio e-que-pena'),
 ('preguntar', '❓', 'Nachfragen & Bitten', 'Condicional & höfliche Fragen', 'themen-preguntar',
  'v-poder-condicional-usted v-saber-condicional-usted v-hacer-condicional-usted v-decir-imperativo-usted v-querer-imperfecto-yo '
  'c-mande c-no-sea-malo w-donde-queda w-averiguar c-fijese-que'),
 ('lluvia', '🌧️', 'Regenzeit & Wetter', 'Wetter mit hacer / estar / haber', 'themen-lluvia',
  'w-el-invierno w-el-aguacero e-llover-a-cantaros w-se-fue-la-luz w-la-sombrilla v-haber-indefinido-unpersonlich'),
 ('horno', '🍞', 'In der Backstube', 'Imperativ tú & Küchenverben', None,
  'w-la-levadura w-amasar w-hornear w-la-mantequilla w-batir w-derretir w-el-molde w-dejar-reposar w-quemado w-crudo w-la-bandeja '
  'w-la-olla w-hervir w-rendir w-casero v-empezar-presente-nosotros v-poner-imperativo-tu v-salir-indefinido-el-ella v-hacer-futuro-yo '
  'v-poder-futuro-nosotros v-caber-presente-el-ella v-salir-imperativo-tu v-construir-indefinido-ellos-ellas'),
 ('salud', '🩺', 'Beim Arzt', 'doler funktioniert wie gustar', 'themen-salud',
  'v-sentir-indefinido-el-ella w-embarazada c-me-chime w-aguantar'),
 ('bus', '🚌', 'Unterwegs', 'Präpositionen & Wegbeschreibung', 'themen-bus',
  'w-el-pasaje w-la-cuadra w-donde-queda w-hacer-fila v-ir-imperativo-usted v-seguir-imperativo-tu w-tardar c-dar-jalon '
  'v-salir-futuro-nosotros c-ya-mero w-apurarse e-andar-con-prisa'),
 ('chisme', '💬', 'Gefühle & Tratsch', 'Gefühle wie gustar: me cae bien, me da …', None,
  'c-el-chambre e-caer-bien e-dar-risa e-no-me-digas e-hacerse-el-loco e-echar-la-culpa e-sacar-de-quicio e-meter-la-pata '
  'e-tomar-el-pelo e-estar-harto-de c-me-da-colera c-me-vale w-me-da-pena c-hablar-paja c-a-la-gran c-puchica c-una-babosada '
  'v-saber-indefinido-yo v-decir-indefinido-ellos-ellas c-echar-los-perros e-llevarse-bien e-que-suerte-la-mia e-lo-que-faltaba'),
 ('animales', '🦎', 'Tiere', 'Vergleiche: más … que, tan … como', 'themen-animales',
  'c-el-zope c-el-tunco c-el-chompipe c-chucho v-ver-indefinido-yo'),
 ('cheros', '👯', 'Mit Freunden', 'Caliche-Grüße & Verabredungen', None,
  'c-chero c-chera c-cherita c-que-onda c-quiubo c-va-pues c-dale c-va c-la-cherada c-maje c-chivo c-cachimbon c-simon c-cabal '
  'c-nombre e-que-tal-si e-dar-una-vuelta c-pupusear e-ponerse-de-acuerdo e-estar-de-acuerdo c-mi-jana'),
 ('planes', '💼', 'Arbeit & Pläne', 'Futuro & ir a + Infinitiv', None,
  'c-chamba c-chambear c-ponerse-las-pilas c-a-todo-mecate e-estar-a-punto-de e-iba-a-infinitiv v-poner-futuro-yo v-decir-futuro-yo '
  'v-venir-futuro-ellos-ellas v-tener-futuro-tu v-saber-futuro-tu v-ser-futuro-el-ella v-querer-futuro-el-ella v-haber-futuro-unpersonlich '
  'w-lograr w-ahorrar w-el-exito w-realizar w-quedamos-en e-por-si-acaso e-a-lo-mejor'),
]
for _t in THEMES:
    if _t[4]: PACKS.append((_t[4], _t[4], 'themen', f'Thema: {_t[2]}', 'calichino-v1.3'))


# ---- difficulty / frequency rank: 1 = sehr häufig/leicht … 5 = selten/schwer ----
VERB_TIER = {v: 0 for v in 'ser estar ir tener hacer poder decir querer haber dar ver saber'.split()}
VERB_TIER.update({v: 1 for v in 'venir poner salir conocer traer pedir dormir seguir volver encontrar empezar sentir jugar servir'.split()})
TENSE_W = {'Presente': 0, 'Indefinido': 1, 'Imperfecto': 1, 'Imperativo': 2, 'Futuro': 2, 'Condicional': 2, 'Subjuntivo': 3}
RANK = {
 1: 'w-embarazada w-el-exito w-actualmente w-molestar w-el-puesto w-el-vuelto w-cambio w-la-libra w-la-factura w-el-recibo '
    'w-se-me-olvido w-extranar w-la-propina w-el-permiso '
    'c-chivo c-cipote c-bicho c-pisto c-chero c-que-onda c-va-pues c-puchica c-chucho c-ahorita c-dale c-mande c-chele-chela '
    'c-guanaco c-con-mucho-gusto c-primero-dios c-la-pupusa-revuelta c-el-curtido c-el-loroco c-va c-chera '
    'e-a-lo-mejor e-por-si-acaso e-tener-razon e-estar-de-acuerdo e-hace-zeit e-por-fin e-tener-ganas-de e-dar-igual '
    'e-de-repente e-volver-a-infinitiv e-hacer-falta e-que-pena',
 2: 'w-me-da-pena w-la-carpeta w-a-como-esta w-el-pedido w-la-mantequilla w-hornear w-la-levadura w-el-molde w-la-bandeja '
    'w-el-aguacero w-la-cuadra w-el-pasaje w-se-fue-la-luz w-atender w-el-invierno w-el-verano w-acordarse w-me-falta '
    'w-quemado w-crudo w-la-sombrilla w-la-olla w-hervir w-la-ganancia w-huele-a w-apurarse w-el-ratito w-la-clientela w-mudarse '
    'c-a-la-gran c-fijese-que c-ni-modo c-a-la-orden c-cabal c-nombre c-chamba c-chunche c-yuca c-chiche c-que-chulo '
    'c-regaleme c-no-sea-malo c-como-amanecio c-que-pereza c-dar-jalon c-ponerse-las-pilas c-echar-la-mano c-dios-se-lo-pague '
    'c-no-andar-pisto c-ser-chucho c-cherita e-caer-bien e-al-rato e-iba-a-infinitiv e-no-me-digas e-hacer-caso e-dar-una-vuelta '
    'e-quedarse-con e-en-cuanto e-llevarse-bien e-valer-la-pena e-que-tal-si e-ni-hablar e-estar-a-punto-de',
 4: 'w-rendir w-averiguar w-aprovechar w-soler w-realizar w-derretir w-dejar-reposar w-reclamar w-quedamos-en w-sacar-la-cuenta '
    'w-fiado w-la-rebajita w-la-casera w-casero w-el-tambo-de-gas w-encargar w-agotado w-sobrar w-alcanzar w-aguantar '
    'w-el-mandado w-hacer-fila w-descompuesto w-la-colonia w-lograr w-batir w-amasar w-picar w-tardar w-donde-queda '
    'c-el-chambre c-bayunco c-un-cachimbo-de c-cachimbon c-de-choto c-el-bolado c-que-clavo c-ponerse-buzo c-ponerse-trucha '
    'c-hablar-paja c-la-piscucha c-los-caites c-la-pacha c-el-zope c-el-tunco c-las-riguas c-el-atol-de-elote c-shuco '
    'c-el-casamiento c-el-chompipe c-la-minuta c-andar-de-goma c-bolo c-el-guaro c-la-chumpa c-hacerse-el-maje c-maje c-la-mara',
 5: 'c-chiris c-colocho c-me-chime c-chulon c-mi-jana c-la-cherada c-a-todo-mecate c-pijudo',
}
RANK_OF = {cid: r for r, ids in RANK.items() for cid in ids.split()}

def rank_for(c):
    if 'verb' in c:
        v = c['verb']
        return 1 + min(4, VERB_TIER.get(v['inf'], 2) + TENSE_W.get(v['tense'], 2))
    if c.get('_rank'): return c['_rank']
    return RANK_OF.get(c['id'], 3)

ARTICLES = {'el', 'la', 'los', 'las', 'un', 'una'}
def infer_type(term):
    '''Wort = single term (article allowed), Wendung = multi-word expression / construction.'''
    t = term.split('/')[0].strip()
    w = [x for x in re.split(r'\s+', re.sub(r'[¡!¿?…]', ' ', t).strip()) if x]
    if w and w[0].lower() in ARTICLES: w = w[1:]
    return 'Wendung' if len(w) > 1 else 'Wort'

def slug(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')

def norm(s):
    return re.sub(r'[¿?¡!.,]', '', s).strip().lower()

def marked(s):
    return ' '.join(re.findall(r'\[\[(.+?)\]\]', s))

def parse(path, deck):
    blocks = [b for b in re.split(r'\n\s*\n', path.read_text(encoding='utf-8')) if b.strip()]
    cards = []
    for b in blocks:
        lines = [l.rstrip() for l in b.strip().split('\n') if not l.startswith('#')]
        if not lines or not lines[0].startswith('@'):
            continue
        head = [x.strip() for x in lines[0][1:].split('|')]
        c = {'deck': deck}
        sents, es, de, tags, note, ctype = [], None, None, [], '', None
        for l in lines[1:]:
            k, _, v = l.partition(':')
            v = v.strip()
            if k == 'ES': es = [x.strip() for x in v.split(';')]
            elif k == 'DE': de = [x.strip() for x in v.split(';')]
            elif k == 'S':
                a, _, bb = v.partition('||')
                sents.append({'es': a.strip(), 'de': bb.strip()})
            elif k == 'T': tags = [x.strip() for x in v.split(',') if x.strip()]
            elif k == 'N': note = v
            elif k == 'Y': ctype = v
            elif k == 'R': c['_rank'] = int(v)
            elif k == 'H': c['origin'] = v
            elif k == 'I': c['tone'] = v
            else: raise ValueError(f'{path.name}: unknown line {l!r}')
        if len(head) == 4:  # verb
            inf, tense, person, meaning = head
            c['term'] = es[0]
            c['meaning'] = meaning
            c['verb'] = {'inf': inf, 'tense': tense, 'person': person}
            c['id'] = f"{PREFIX[deck]}-{slug(inf)}-{slug(tense)}-{slug(person)}"
        else:
            term, meaning = head[0], head[1]
            c['term'] = term
            c['meaning'] = meaning
            c['id'] = f"{PREFIX[deck]}-{slug(term)}"
        if tags: c['tags'] = tags
        if ctype and ctype not in ('Wort', 'Wendung'): raise ValueError(f'{path.name}: bad Y: {ctype!r}')
        c['type'] = ctype or ('Wort' if 'verb' in c else infer_type(c['term']))
        c['rank'] = rank_for(c); c.pop('_rank', None)
        c['anchor'] = sents[0] if sents else None
        c['alts'] = sents[1:]
        c['note'] = note
        mk = lambda o: {'correct': o[0], 'near': o[1], 'wrong': o[2], 'wrong2': o[3]} if o and len(o) == 4 else o
        c['mc'] = {'de_es': mk(es), 'es_de': mk(de)}
        cards.append(c)
    return cards

VOS = re.compile(r'\b(vos|tenés|sos|vení|tené|podés|querés|hacés|decís|ponés|sabés|salís|andá|mirá|ponete|venís|estás vos)\b', re.I)

def validate(all_cards):
    errs, ids, anchors = [], set(), set()
    for c in all_cards:
        cid = c['id']
        def e(msg): errs.append(f'{cid}: {msg}')
        if cid in ids: e('duplicate id')
        ids.add(cid)
        if c.get('rank') not in (1, 2, 3, 4, 5): e('rank must be 1-5')
        for f in ('term', 'meaning', 'note'):
            if not c.get(f): e(f'missing {f}')
        if not c['anchor']: e('no anchor'); continue
        if norm(c['anchor']['es']) in anchors: e('duplicate anchor sentence')
        anchors.add(norm(c['anchor']['es']))
        if not (2 <= len(c['alts']) <= 3): e(f'{len(c["alts"])} alt sentences (want 2-3)')
        for s in [c['anchor']] + c['alts']:
            for lang in ('es', 'de'):
                if not s.get(lang): e(f'empty {lang} sentence')
                elif '[[' not in s[lang]: e(f'no [[marker]] in {lang}: {s[lang]}')
                if s.get(lang, '').count('[[') != s.get(lang, '').count(']]'): e(f'unbalanced marker: {s[lang]}')
        for d in ('de_es', 'es_de'):
            o = c['mc'].get(d)
            if not isinstance(o, dict): e(f'mc {d} needs exactly 4 options'); continue
            vals = [o['correct'], o['near'], o['wrong'], o['wrong2']]
            if any(not v for v in vals): e(f'mc {d} empty option')
            if len({norm(v) for v in vals}) != 4: e(f'mc {d} options not distinct: {vals}')
            if any('~' in v for v in vals): e(f'mc {d} placeholder')
        if norm(marked(c['anchor']['es'])) != norm(c['mc']['de_es']['correct']):
            e(f"anchor ES marker {marked(c['anchor']['es'])!r} != correct {c['mc']['de_es']['correct']!r}")
        blob = json.dumps(c, ensure_ascii=False)
        if VOS.search(blob.replace('vosotros', '')): e(f'vos form found: {VOS.search(blob).group(0)}')
        if '~' in blob: e('placeholder ~ found')
    return errs

def main():
    check_only = '--check' in sys.argv
    allc, index = [], {'app': 'calichino', 'format': 1, 'packs': []}
    packs = {}
    errs_pre = []
    for pid, stem, deck, title, source in PACKS:
        cards = parse(SRC / f'{stem}.txt', deck)
        packs[pid] = (stem, deck, title, source, cards)
        allc += cards
    # themes: own file -> theme; plus mapped existing ids
    byid = {c['id']: c for c in allc}
    theme_meta = []
    for tid, emoji, title, focus, stem, extra in THEMES:
        own = packs[stem][4] if stem else []
        for c in own: c.setdefault('themes', []).append(tid)
        for cid in extra.split():
            if cid not in byid: errs_pre.append(f'theme {tid}: unknown id {cid}'); continue
            if tid not in byid[cid].setdefault('themes', []): byid[cid]['themes'].append(tid)
        n = sum(1 for c in allc if tid in c.get('themes', []))
        theme_meta.append({'id': tid, 'emoji': emoji, 'title': title, 'focus': focus, 'count': n})
    index['themes'] = theme_meta
    errs = errs_pre + validate(allc)
    for t in theme_meta: print(f"theme {t['id']:10s} {t['count']:3d}")
    print('with Herleitung:', sum(1 for c in allc if c.get('origin')))
    for pid, (stem, deck, title, source, cards) in packs.items():
        print(f'{pid:15s} {deck:11s} {len(cards):4d} cards')
    print(f'total {len(allc)} cards')
    from collections import Counter
    print('types', sorted(Counter(c["type"] for c in allc).items()))
    print('rank distribution', sorted(Counter(c["rank"] for c in allc).items()))
    unknown = [k for k in RANK_OF if k not in {c['id'] for c in allc}]
    if unknown: errs.append('RANK ids not found: ' + ' '.join(unknown))
    if errs:
        print('\n'.join(errs)); print(f'{len(errs)} ERRORS'); sys.exit(1)
    print('validation OK')
    if check_only: return
    (OUT / 'packs').mkdir(parents=True, exist_ok=True)
    for pid, (stem, deck, title, source, cards) in packs.items():
        body = {'pack': pid, 'deck': deck, 'title': title, 'source': source, 'cards': cards}
        txt = json.dumps(body, ensure_ascii=False, indent=1)
        (OUT / 'packs' / f'{pid}.json').write_text(txt, encoding='utf-8')
        rev = hashlib.sha1(txt.encode()).hexdigest()[:8]
        index['packs'].append({'id': pid, 'file': f'packs/{pid}.json', 'deck': deck, 'title': title,
                               'source': source, 'count': len(cards), 'rev': rev})
    (OUT / 'index.json').write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding='utf-8')
    print('wrote data/index.json +', len(packs), 'packs')

if __name__ == '__main__':
    main()
