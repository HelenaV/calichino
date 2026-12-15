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
    ('caliche-02', 'caliche-02', 'caliche', 'Caliche & Mittelamerika 2', 'calichino-v1.5'),
    ('wendungen-02', 'wendungen-02', 'wendungen', 'Alltagswendungen 2', 'calichino-v1.5'),
    ('literatur-01', 'literatur-01', 'literatur', 'Literatur 1 – Wörter aus dem Lesen (nur passiv)', 'calichino-v1.5'),
    # v1.12.19: eigene Konjugationspakete für die drei Modi + „Im Wechsel“ (Signalwörter-Paket: tools/src/modo-signal.txt, eigenes Format)
    ('modo-subjuntivo', 'modo-subjuntivo', 'verben', 'Subjuntivo', 'calichino-v1.12.19'),
    ('modo-imperativo', 'modo-imperativo', 'verben', 'Imperativo', 'calichino-v1.12.19'),
    ('modo-condicional', 'modo-condicional', 'verben', 'Condicional', 'calichino-v1.12.19'),
    ('modo-wechsel', 'modo-wechsel', 'verben', 'Im Wechsel', 'calichino-v1.12.19'),
    # v1.12.21: Objektpronomen (lo/la/le, Stellung, se lo) + „Usted: le“ – Satzkarten ohne Verbtabelle
    ('modo-pronomen', 'modo-pronomen', 'verben', 'Objektpronomen', 'calichino-v1.12.21'),
    ('modo-ustedle', 'modo-ustedle', 'verben', 'Usted: le', 'calichino-v1.12.21'),
]
# v1.12.19: which Modo pack a source file feeds (card field `modo`), and the id prefix of the mixed pack
MODO_OF = {'modo-subjuntivo': 'subjuntivo', 'modo-imperativo': 'imperativo', 'modo-condicional': 'condicional', 'modo-wechsel': 'wechsel', 'modo-pronomen': 'pronomen', 'modo-ustedle': 'ustedle'}
ID_PREFIX_OF = {'modo-wechsel': 'vw'}
MODO_TENSES = {'subjuntivo': {'Subjuntivo'}, 'imperativo': {'Imperativo', 'Imperativo negativo'}, 'condicional': {'Condicional'},
               'wechsel': {'Subjuntivo', 'Imperativo', 'Imperativo negativo', 'Condicional'}}
PREFIX = {'verben': 'v', 'wortschatz': 'w', 'caliche': 'c', 'wendungen': 'e', 'themen': 't', 'literatur': 'l'}
OLD_THEME_FILES = set('themen-markt themen-fruta themen-infancia themen-perros themen-jardin themen-deseos themen-preguntar themen-lluvia themen-salud themen-bus themen-animales'.split())
# genuinely Salvadoran items in files that predate the T: caliche convention
CALICHE_IDS = set('t-el-guineo t-el-jocote t-el-maranon t-el-guisquil t-el-alguashte t-el-torogoz t-la-tacuacina t-cuanto-se-hace t-el-chile-verde c-ya-estuvo c-andar-pelado'.split())

# ---- Themen des Tages: id, emoji, title, grammar focus, own source file (or None), existing ids that belong to it ----
THEMES = [
 ('preise', '🛒', 'Preise & Handeln', 'usted-Formen & Pronomen: se lo dejo, ¿me lo deja?', 'themen-markt',
  'w-el-puesto w-el-vuelto w-cambio w-la-rebajita w-fiado w-el-pedido w-la-libra w-a-como-esta w-agotado w-sobrar w-cobrar '
  'w-la-ganancia w-la-clientela w-la-casera w-se-lo-envuelvo w-el-recibo e-costar-un-ojo-de-la-cara c-regaleme c-a-la-orden '
  'c-no-andar-pisto c-de-choto t-agregar-al-pedido t-el-tocino '),
 ('fruta', '🥭', 'Obst, Gemüse & Essen', 'estar + Zustand (maduro, pasado) & Mengen', 'themen-fruta themen-fruta2',
  'c-el-loroco c-el-curtido c-las-riguas c-el-atol-de-elote c-la-pupusa-revuelta c-el-casamiento w-picar w-crudo w-un-fresco c-la-minuta'),
 ('infancia', '🧒', 'Als ich klein war', 'Imperfecto: Gewohnheiten von früher', 'themen-infancia',
  ''
  'c-la-piscucha c-cipote c-bicho c-chiris w-acordarse e-echar-de-menos w-extranar'),
 ('perros', '🐕', 'Hunde: Charakter & Ausrüstung', 'ser vs. estar & Imperativ', 'themen-perros themen-perros2',
  'c-chucho e-hacer-caso c-ya-estuvo c-el-cadejo'),
 ('jardin', '🌱', 'Im Garten', 'Reflexiv mit se: se secó, se marchitó', 'themen-jardin themen-jardin2',
  'w-huele-a c-que-chulo w-el-verano c-la-cuma'),
 ('tiempo', '⏳', 'Zeit: seit wann, wie lange, wie oft', 'hace / desde hace / llevar + Zeit', 'themen-tiempo',
  'e-hace-zeit e-llevar-zeit e-de-repente e-por-fin e-al-rato c-ya-mero c-ahorita w-el-ratito e-en-cuanto'),
 ('deseos', '💐', 'Gute Wünsche & Höflichkeit', 'que + Subjuntivo für Wünsche', 'themen-deseos',
  ''
  'c-con-mucho-gusto c-dios-se-lo-pague c-primero-dios c-como-amanecio e-que-pena'),
 ('preguntar', '❓', 'Nachfragen & Bitten', 'Condicional & höfliche Fragen', 'themen-preguntar',
  ''
  'c-mande c-no-sea-malo w-donde-queda w-averiguar c-fijese-que t-desde-cuando t-cada-cuanto t-cuanto-dura t-y-eso t-como-te-fue'),
 ('lluvia', '🌧️', 'Regenzeit & Wetter', 'Wetter mit hacer / estar / haber', 'themen-lluvia',
  'w-el-invierno w-el-aguacero e-llover-a-cantaros w-se-fue-la-luz w-la-sombrilla '),
 ('horno', '🍞', 'In der Backstube', 'Imperativ tú & Küchenverben', 'themen-horno',
  'w-la-levadura w-amasar w-hornear w-la-mantequilla w-batir w-derretir w-el-molde w-dejar-reposar w-quemado w-crudo w-la-bandeja '
  'w-la-olla w-hervir w-rendir w-casero '
  ''),
 ('salud', '🩺', 'Beim Arzt', 'doler funktioniert wie gustar', 'themen-salud themen-salud2',
  'w-embarazada c-me-chime w-aguantar'),
 ('bus', '🚌', 'Unterwegs', 'Präpositionen & Wegbeschreibung', 'themen-bus',
  'w-el-pasaje w-la-cuadra w-donde-queda w-hacer-fila w-tardar c-dar-jalon '
  'c-ya-mero w-apurarse e-andar-con-prisa'),
 ('chisme', '💬', 'Gefühle & Tratsch', 'Gefühle wie gustar: me cae bien, me da …', 'themen-chisme',
  'c-el-chambre e-caer-bien e-dar-risa e-no-me-digas e-hacerse-el-loco e-echar-la-culpa e-sacar-de-quicio e-meter-la-pata '
  'w-se-me-olvido w-me-di-cuenta e-tomar-el-pelo e-estar-harto-de c-me-da-colera c-me-vale w-me-da-pena c-hablar-paja c-a-la-gran c-puchica c-una-babosada '
  'c-echar-los-perros e-llevarse-bien e-que-suerte-la-mia e-lo-que-faltaba'),
 ('animales', '🦎', 'Tiere', 'Vergleiche: más … que, tan … como', 'themen-animales',
  'c-el-zope c-el-tunco c-el-chompipe c-chucho c-el-cusuco c-el-garrobo '),
 ('cheros', '👯', 'Mit Freunden', 'Caliche-Grüße & Verabredungen', 'themen-cheros',
  'c-chero c-chera c-cherita c-que-onda c-quiubo c-va-pues c-dale c-va c-la-cherada c-maje c-chivo c-cachimbon c-simon c-cabal '
  'c-nombre e-que-tal-si e-dar-una-vuelta c-pupusear e-ponerse-de-acuerdo e-estar-de-acuerdo c-mi-jana c-la-birria e-hacer-bulla c-chambroso'),
 ('planes', '💼', 'Arbeit & Pläne', 'Futuro & ir a + Infinitiv', 'themen-planes',
  'c-chamba c-chambear c-ponerse-las-pilas c-a-todo-mecate e-estar-a-punto-de e-iba-a-infinitiv '
  ''
  'w-lograr w-ahorrar w-el-exito w-realizar w-quedamos-en e-por-si-acaso e-a-lo-mejor t-despedir t-jubilarse t-llegar-a-ser t-el-trato t-convenir'),
 ('cuerdas', '🪢', 'Schnüre, Seile, Draht & Stöcke', 'Genus & Verkleinerung: palo / palito, rama / ramita', 'themen-cuerdas', ''),
 ('suelo', '🪱', 'Boden & Bodenleben', 'Passiv mit se: se descompone, se forma', 'themen-suelo', ''),
 ('escape', '🐾', 'Ausbüxen & Durchzwängen', 'Reflexive Verben: se zafó, se coló, se metió', 'themen-escape', ''),
 ('llevar', '🤲', 'Geben, Nehmen, Holen', 'llevar vs. traer, Pronomen: se lo llevo', 'themen-llevar', ''),
 ('poner', '📦', 'Hinstellen, Reintun, Wegwerfen', 'poner / meter / echar / dejar – und se me cayó', 'themen-poner', ''),
 ('kaputt', '🔧', 'Kaputt & alle', 'se me … (ohne Schuld): se me arruinó, se acabó', 'themen-kaputt', 'w-descompuesto c-ya-estuvo'),
 ('strom', '⚡', 'Strom & Technik', 'Imperativ usted: prenda, deslice, revise', 'themen-strom', 'w-se-fue-la-luz'),
 ('casa', '🏠', 'Haus, Putzen & Reparaturen', 'hay que + Infinitiv', 'themen-casa', 't-la-gotera c-el-cuchumbo c-el-guacal c-el-pichel c-que-despelote'),
 ('tramites', '🏦', 'Amt, Bank & Nachrichten', 'Höfliches usted & Passiv in der Zeitung', 'themen-tramites', 'w-la-factura w-el-recibo w-reclamar w-el-permiso'),
 ('conectores', '🔗', 'Satzverbinder', 'Wann Subjuntivo? aunque, para que, hasta que', 'themen-conectores', 'e-por-si-acaso e-en-cuanto'),
 ('refranes', '📜', 'Sprichwörter', 'Feste Formen: más vale …, el que …', 'themen-refranes', ''),
 ('cuerpo', '💪', 'Körper & Aussehen', 'doler & Reflexiv: me torcí el tobillo', 'themen-cuerpo', ''),
 ('dia', '☀️', 'Kleine Sätze für jeden Tag', 'Ausrufe mit ¡Qué …!', 'themen-dia', 'c-puchica c-ni-modo c-que-clavo'),
 ('gente', '🧑‍🤝‍🧑', 'Menschen & Charakter', 'ser + Charakter, Steigerung mit bien', 'themen-gente', ''),
 ('ropa', '👕', 'Wäsche, Kleidung & Stoffe', 'quedar bei Kleidung: me queda flojo', 'themen-ropa', 't-la-tela t-la-pila'),
 ('acciones', '🏃', 'Verben für jeden Tag', 'Verb + Präposition: acabar de, dejar de, ponerse a', 'themen-acciones', ''),
 ('cocina', '🍳', 'Küche: Geschirr & Zubereiten', 'Imperativ usted in der Küche: ralle, pique, revuelva', 'themen-cocina', 'w-la-olla w-hervir'),
 ('herramientas', '🛠️', 'Werkzeug: Hammer, Zange, Schraube', 'apretar vs. aflojar, tornillo vs. clavo', 'themen-herramientas', ''),
 ('recipientes', '🪣', 'Behälter: Eimer, Kiste, Tüte, Glas', 'cubeta vs. balde, caja vs. cajón, echar en', 'themen-recipientes', 't-el-balde t-el-bidon w-el-tambo-de-gas'),
 ('roturas', '🧱', 'Löcher, Risse & Flecken', 'grieta / raja / rendija / agujero – und remendar', 'themen-roturas', 't-el-hueco t-el-hoyo t-la-mancha'),
 ('trafico', '🚗', 'Verkehr & Auto', 'parquear, pincharse la llanta, ceder el paso', 'themen-trafico', ''),
 ('tienda', '🛍️', 'Einkaufen & Laden', 'en oferta, por mayor / al detalle, cambiar vs. devolver', 'themen-tienda', 'w-agotado w-el-recibo'),
 ('dinero', '💸', 'Geld & Bezahlen', 'deber, pedir prestado, no me alcanza', 'themen-dinero', 'w-el-vuelto w-prestar t-hacer-una-transferencia c-no-andar-pisto'),
 ('animos', '💛', 'Gefühle genauer', 'estar de mal humor, dar vergüenza, ofenderse', 'themen-animos', 'e-estar-harto-de w-me-da-pena t-orgulloso'),
 ('familia', '👨‍👩‍👧‍👦', 'Familie, Verwandtschaft & Feste', 'suegro, compadre, fiestas patronales', 'themen-familia', 'c-cipote t-una-parranda t-apapachar'),
 ('lumbre', '🔥', 'Licht & Feuer', 'prender / encender / apagar, ya dio luz', 'themen-lumbre', 'w-se-fue-la-luz t-prender-apagar'),
 ('pronomen', '🧩', 'lo, la, le & se lo', 'wen? (lo/la) oder wem? (le) – se lo, Stellung, Verdopplung', 'themen-pronomen', ''),
 ('vida', '🌞', 'Mi estilo de vida', 'Sonne, Licht & Strahlung: me asoleo, desenchufo, bien bronceada', 'themen-vida', ''),
 ('beides', '🗣️', 'Beides geht', 'Standard- und Alltagsform: beide sind richtig', 'themen-beides', ''),
]

for _t in THEMES:
    for _stem in (_t[4] or '').split():
        if _stem not in [p[1] for p in PACKS]:
            PACKS.append((_stem, _stem, 'literatur' if _stem.startswith('literatur') else 'themen', f'Thema: {_t[2]}', 'calichino-v1.3' if _stem in OLD_THEME_FILES else 'calichino-v1.5'))


# ---- difficulty / frequency rank: 1 = sehr häufig/leicht … 5 = selten/schwer ----
VERB_TIER = {v: 0 for v in 'ser estar ir tener hacer poder decir querer haber dar ver saber'.split()}
VERB_TIER.update({v: 1 for v in 'venir poner salir conocer traer pedir dormir seguir volver encontrar empezar sentir jugar servir'.split()})
TENSE_W = {'Presente': 0, 'Indefinido': 1, 'Imperfecto': 1, 'Imperativo': 2, 'Imperativo negativo': 3, 'Futuro': 2, 'Condicional': 2, 'Subjuntivo': 3}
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

DUP_OK = set()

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
        card_id = None  # ID: full legacy id, including deck prefix
        sents, es, de, tags, note, ctype, accept = [], None, None, [], '', None, []
        builds, last = [], None   # v1.12.15: B: = extra long build-only sentences; V: = accepted variants of the sentence above
        for l in lines[1:]:
            k, _, v = l.partition(':')
            v = v.strip()
            if k == 'ES': es = [x.strip() for x in v.split(';')]
            elif k == 'ID':
                prefix = ID_PREFIX_OF.get(path.stem, PREFIX[deck])
                if card_id is not None or not re.fullmatch(prefix + r'(?:-[a-z0-9]+)+', v):
                    raise ValueError(f'{path.name}: invalid or repeated ID: {v!r}')
                card_id = v
            elif k == 'DE': de = [x.strip() for x in v.split(';')]
            elif k == 'S':
                a, _, bb = v.partition('||')
                last = {'es': a.strip(), 'de': bb.strip()}
                sents.append(last)
            elif k == 'B':
                a, _, bb = v.partition('||')
                last = {'es': a.strip(), 'de': bb.strip()}
                builds.append(last)
            elif k == 'V':
                if last is None: raise ValueError(f'{path.name}: V: without a sentence above: {l!r}')
                last.setdefault('v', []).extend(x.strip() for x in v.split(';') if x.strip())
            elif k == 'G':   # v1.12.19: the signal in the sentence above (Im Wechsel)
                if last is None: raise ValueError(f'{path.name}: G: without a sentence above: {l!r}')
                last['sig'] = v
            elif k == 'T': tags = [x.strip() for x in v.split(',') if x.strip()]
            elif k == 'N': note = v
            elif k == 'OK': accept = [x.strip() for x in v.split(';') if x.strip()]  # v1.12.11: further correct ES options (de_es)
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
            c['id'] = f"{ID_PREFIX_OF.get(path.stem, PREFIX[deck])}-{slug(inf)}-{slug(tense)}-{slug(person)}"
        else:
            term, meaning = head[0], head[1]
            c['term'] = term
            c['meaning'] = meaning
            c['id'] = f"{PREFIX[deck]}-{slug(term)}"
        if card_id: c['id'] = card_id
        if tags: c['tags'] = tags
        if path.stem in MODO_OF: c['modo'] = MODO_OF[path.stem]; c['ord'] = len(cards)
        if ctype and ctype not in ('Wort', 'Wendung'): raise ValueError(f'{path.name}: bad Y: {ctype!r}')
        c['type'] = ctype or ('Wort' if 'verb' in c else infer_type(c['term']))
        c['rank'] = rank_for(c); c.pop('_rank', None)
        # v1.5 data model: kind (learning pack), caliche flag, passive-only flag
        c['kind'] = 'konjugation' if 'verb' in c else ('wendung' if c['type'] == 'Wendung' else 'vokabel')
        if 'caliche' in tags or c['id'] in CALICHE_IDS: c['caliche'] = True
        if 'passiv' in tags or deck == 'literatur': c['passiveOnly'] = True
        c['anchor'] = sents[0] if sents else None
        c['alts'] = sents[1:]
        if builds: c['build'] = builds
        c['note'] = note
        if accept and sents and all(x.get('v') for x in sents) and c.get('modo') in ('pronomen', 'ustedle'): c['bv'] = True   # v1.12.21: builder accepts the other word order via V:
        mk = lambda o: {'correct': o[0], 'near': o[1], 'wrong': o[2], 'wrong2': o[3]} if o and len(o) == 4 else o
        c['mc'] = {'de_es': mk(es), 'es_de': mk(de)}
        if c.get('modo') and de is None: c['mc']['es_de'] = None   # v1.12.19: Modo packs ask DE→ES only
        # v1.12.11/12: OK: lists further correct options; each goes to the side (de_es = ES options, es_de = DE options) that offers it
        for a in accept:
            placed = False
            for d in ('de_es', 'es_de'):
                o = c['mc'].get(d)
                if isinstance(o, dict) and norm(a) in {norm(o.get(k) or '') for k in ('near', 'wrong', 'wrong2')}:
                    o.setdefault('accept', []).append(a); placed = True
            if not placed and isinstance(c['mc'].get('de_es'), dict):
                c['mc']['de_es'].setdefault('accept', []).append(a)   # reported by the check below
        cards.append(c)
    return cards

VOS = re.compile(r'\b(vos|tenés|sos|vení|tené|podés|querés|hacés|decís|ponés|sabés|salís|andá|mirá|ponete|venís|estás vos)\b', re.I)

def is_wend(c): return c['type'] == 'Wendung' and c['kind'] not in ('konjugation', 'synonym', 'signal')

def apply_woertlich(allc):
    '''v1.12.19: merge tools/src/woertlich.txt ("wörtlich" lines) into the Wendung cards. Every Wendung card needs a line, "=" (word-for-word transparent / grammar only) or its own H: origin.'''
    errs, lines = [], {}
    f = SRC / 'woertlich.txt'
    for n, l in enumerate(f.read_text(encoding='utf-8').split('\n'), 1):
        l = l.strip()
        if not l or l.startswith('#'): continue
        k, sep, t = l.partition(' | ')
        if not sep: errs.append(f'woertlich.txt:{n}: expected "id | text"'); continue
        if k in lines: errs.append(f'woertlich.txt:{n}: duplicate id {k}')
        lines[k] = t.strip()
    byid = {c['id']: c for c in allc}
    for k, t in lines.items():
        c = byid.get(k)
        if not c: errs.append(f'woertlich.txt: unknown card {k}'); continue
        if not is_wend(c): errs.append(f'woertlich.txt: {k} is not a Wendung / idiom card')
        if t == '=': c['litOk'] = True; continue
        if VOS.search(t) or re.search(r'\bvosotros\b', t, re.I): errs.append(f'{k}: vos in the wörtlich line')
        if re.search(r'Spanien|spanisch|España|Madrid|Iberi', t): errs.append(f'{k}: Spain in the wörtlich line')
        if len(t) > 190: errs.append(f'{k}: wörtlich line too long ({len(t)} > 190)')
        c['lit'] = t
    for c in allc:
        if is_wend(c) and not (c.get('lit') or c.get('litOk') or c.get('origin')):
            errs.append(f"{c['id']}: Wendung without a wörtlich line (add it to woertlich.txt, or '=' if transparent)")
    print('wörtlich lines', sum(1 for c in allc if c.get('lit')), '· transparent marks', sum(1 for c in allc if c.get('litOk')))
    return errs

TILE_PUNCT = re.compile(r'[¡!¿?.,;:()«»"“”„…–—]')
def tile_words(es):
    '''the words that have to be built = the highlighted part (first [[ to last ]]), lowercase, no punctuation'''
    a, b = es.index('[['), es.rindex(']]')
    tgt = es[a + 2:b].replace('[[', '').replace(']]', '')
    return [TILE_PUNCT.sub('', w.lower()) for w in tgt.split() if TILE_PUNCT.sub('', w.lower())]

def check_sentence_variants(s, e, is_build=False):
    if '[[' not in s['es']: return
    main = tile_words(s['es'])
    if is_build and not (6 <= len(main) <= 10): e(f"B: sentence needs 6-10 tiles, has {len(main)}: {s['es']}")
    if not is_build and len(main) > 12: e(f'build target has {len(main)} tiles: {s["es"]}')
    seen = [main]
    for v in s.get('v', []):
        w = [TILE_PUNCT.sub('', x.lower()) for x in v.split() if TILE_PUNCT.sub('', x.lower())]
        if not w: e(f'empty variant in {s["es"]}'); continue
        if w in seen: e(f'variant {v!r} repeats another accepted version of {s["es"]}'); continue
        seen.append(w)
        if len(w) > 12: e(f'variant {v!r} has more than 12 tiles')
        if set(w) - set(main) and len(set(w) - set(main)) > 2: e(f'variant {v!r} brings more than 2 new tiles')
        if VOS.search(v): e(f'vos form in variant {v!r}')
        # same capitalisation as the highlight it replaces (sentence start vs. middle of the sentence)
        fm = re.search(r'[A-Za-zÁÉÍÓÚÑáéíóúñ]', s['es'][s['es'].index('[[') + 2:]); fv = re.search(r'[A-Za-zÁÉÍÓÚÑáéíóúñ]', v)
        if fm and fv and fm.group(0).isupper() != fv.group(0).isupper(): e(f'variant {v!r} has different capitalisation than the highlight in {s["es"]!r}')
    if len(s.get('v', [])) > 3: e(f'at most 3 variants: {s["es"]}')

def validate(all_cards):
    errs, ids, anchors = [], set(), set()
    for c in all_cards:
        cid = c['id']
        def e(msg): errs.append(f'{cid}: {msg}')
        if cid in ids: e('duplicate id')
        ids.add(cid)
        if c.get('rank') not in (1, 2, 3, 4, 5): e('rank must be 1-5')
        for f in ('term', 'meaning'):
            if not c.get(f): e(f'missing {f}')
        if not c['anchor']: e('no anchor'); continue
        if norm(c['anchor']['es']) in anchors: e('duplicate anchor sentence')
        anchors.add(norm(c['anchor']['es']))
        if not ((1 if c.get('passiveOnly') else 2) <= len(c['alts']) <= 3): e(f'{len(c["alts"])} alt sentences (want 2-3, passive 1-3)')
        for s in [c['anchor']] + c['alts'] + c.get('build', []):
            for lang in ('es', 'de'):
                if not s.get(lang): e(f'empty {lang} sentence')
                elif '[[' not in s[lang]: e(f'no [[marker]] in {lang}: {s[lang]}')
                if s.get(lang, '').count('[[') != s.get(lang, '').count(']]'): e(f'unbalanced marker: {s[lang]}')
        po = c.get('passiveOnly')
        if not po and not (2 <= len(c['alts']) <= 3): pass
        if c.get('build') and (po or c['kind'] != 'wendung'): e('B: build sentences only on Wendung cards that have a builder')
        for s in [c['anchor']] + c['alts'] + c.get('build', []):
            check_sentence_variants(s, e, is_build=s in c.get('build', []))
            if VOS.search(s['es']): e(f"vos form in {s['es']!r}")
        sides = ('es_de',) if po else ('de_es',) if (c.get('modo') and c['mc'].get('es_de') is None) else ('de_es', 'es_de')
        for d in sides:
            o = c['mc'].get(d)
            if not isinstance(o, dict): e(f'mc {d} needs exactly 4 options'); continue
            vals = [o['correct'], o['near'], o['wrong'], o['wrong2']]
            if o.get('accept'):
                # v1.12.11: a card may accept a second (or third) really natural option; the note must explain the nuance
                if len(o['accept']) > 2: e('at most 2 accepted extras')
                for a in o['accept']:
                    if norm(a) not in {norm(v) for v in vals[1:]}: e(f'accepted option {a!r} is not one of the 3 other options')
                if len((c.get('note') or '').strip()) < 12: e('card with accepted extras needs a note that explains the nuance')
            if any(not v for v in vals): e(f'mc {d} empty option')
            if len({norm(v) for v in vals}) != 4: e(f'mc {d} options not distinct: {vals}')
            if any('~' in v for v in vals): e(f'mc {d} placeholder')
        if isinstance(c['mc'].get('de_es'), dict) and norm(marked(c['anchor']['es'])) != norm(c['mc']['de_es']['correct']):
            e(f"anchor ES marker {marked(c['anchor']['es'])!r} != correct {c['mc']['de_es']['correct']!r}")
        blob = json.dumps(c, ensure_ascii=False)
        if VOS.search(blob.replace('vosotros', '')): e(f'vos form found: {VOS.search(blob).group(0)}')
        if '~' in blob: e('placeholder ~ found')
    return errs

# ---------------------------------------------------------------------------------------------
# v1.12.16: Synonymgruppen (tools/src/synonyme.txt) -> Verwandten-Zeilen auf bestehenden Karten + Karten "Synonyme finden"
def parse_synonyme(path):
    groups, cards, cur, curc = [], [], None, None
    for raw in path.read_text(encoding='utf-8').split('\n'):
        l = raw.strip()
        if not l or l.startswith('#'): continue
        if l.startswith('=='):
            gid, _, de = l[2:].partition('|')
            cur = {'id': gid.strip(), 'de': de.strip(), 'members': []}; groups.append(cur); curc = None
        elif l.startswith('@@'):
            pr, _, gid = l[2:].partition('|')
            curc = {'prompt': pr.strip(), 'group': gid.strip(), 'fit': [], 'wrong': []}; cards.append(curc); cur = None
        elif curc is not None and l.startswith('FIT:'):
            curc['fit'] = [x.strip() for x in l[4:].split(';') if x.strip()]
        elif curc is not None and l.startswith('X:'):
            curc['wrong'] = [x.strip() for x in l[2:].split(';') if x.strip()]
        elif cur is not None:
            f = [x.strip() for x in l.split('|')]
            if len(f) != 3: raise ValueError(f'synonyme.txt: member line needs form | tag | card-id: {l!r}')
            cur['members'].append({'form': f[0], 'tag': f[1], 'card': None if f[2] == '-' else f[2]})
        else:
            raise ValueError(f'synonyme.txt: stray line {l!r}')
    return groups, cards

SIB_TAG_MAX = 44
def build_synonyme(groups, syncards, byid):
    """returns (errors, card dicts for the pack). Also adds card['sib'] to every carded group member."""
    errs = []
    gmap = {g['id']: g for g in groups}
    if len(gmap) != len(groups): errs.append('synonyme: duplicate group id')
    owner = {}
    for g in groups:
        if len(g['members']) < 2: errs.append(f"synonyme {g['id']}: needs at least 2 members")
        forms = [m['form'].lower() for m in g['members']]
        if len(set(forms)) != len(forms): errs.append(f"synonyme {g['id']}: duplicate member")
        if not any(m['card'] for m in g['members']) and not any(c['group'] == g['id'] for c in syncards):
            errs.append(f"synonyme {g['id']}: group is used by nothing (no carded member, no card)")
        for m in g['members']:
            if not m['tag'] or len(m['tag']) > SIB_TAG_MAX: errs.append(f"synonyme {g['id']}/{m['form']}: tag missing or longer than {SIB_TAG_MAX}")
            if re.search(r'spanien|españa|spain|kastili|castellan', m['tag'] + m['form'] + g['de'], re.I): errs.append(f"synonyme {g['id']}: mentions Spain")
            if m['card']:
                if m['card'] not in byid: errs.append(f"synonyme {g['id']}/{m['form']}: card {m['card']} does not exist")
                elif m['card'] in owner: errs.append(f"synonyme: card {m['card']} is in two groups ({owner[m['card']]}, {g['id']})")
                else: owner[m['card']] = g['id']
    for g in groups:      # sibling = the first other member of the group (most common one)
        for i, m in enumerate(g['members']):
            if m['card'] and m['card'] in byid:
                sib = next(x for j, x in enumerate(g['members']) if j != i)
                byid[m['card']]['sib'] = {'form': sib['form'], 'tag': sib['tag'], 'group': g['id']}
    out, seen = [], set()
    allforms = {g['id']: {m['form'].lower() for m in g['members']} for g in groups}
    for c in syncards:
        g = gmap.get(c['group'])
        pre = f"synonym card {c['prompt']!r}"
        if not g: errs.append(f'{pre}: unknown group {c["group"]}'); continue
        mem = {m['form'].lower(): m for m in g['members']}
        if not (1 <= len(c['fit']) <= 3): errs.append(f'{pre}: needs 1-3 fitting options, has {len(c["fit"])}')
        if not (4 <= len(c['fit']) + len(c['wrong']) <= 6): errs.append(f'{pre}: needs 4-6 tiles, has {len(c["fit"]) + len(c["wrong"])}')
        for f in c['fit']:
            if f.lower() not in mem: errs.append(f'{pre}: fitting {f!r} is not a member of group {g["id"]}')
        tiles = [t.lower() for t in c['fit'] + c['wrong']]
        if len(set(tiles)) != len(tiles): errs.append(f'{pre}: duplicate tile')
        # a wrong tile may not be a real synonym: no member of this group, and none of any group that holds one of the fitting forms
        bad = set(allforms[g['id']])
        for og in groups:
            if any(f.lower() in allforms[og['id']] for f in c['fit']): bad |= allforms[og['id']]
        for w in c['wrong']:
            if w.lower() in bad: errs.append(f'{pre}: wrong tile {w!r} is a real synonym (group member)')
        for t in c['fit'] + c['wrong']:
            if re.search(r'[.,;:!?()«»"“”„…–—]', t.replace('¿', '').replace('¡', '').replace('?', '').replace('!', '')): errs.append(f'{pre}: tile {t!r} must have no punctuation (¿? ¡! allowed; tiles are shown in lowercase)')
            if re.search(r'spanien|españa|spain', t, re.I): errs.append(f'{pre}: mentions Spain')
        cid = 's-' + slug(c['prompt'])
        if cid in seen: errs.append(f'{pre}: duplicate id {cid}')
        seen.add(cid)
        fit = [{'t': f, 'tag': mem[f.lower()]['tag']} for f in c['fit'] if f.lower() in mem]
        out.append({'id': cid, 'deck': 'synonyme', 'term': c['prompt'], 'meaning': ' · '.join(c['fit']), 'type': 'Wendung',
                    'rank': 3, 'kind': 'synonym', 'passiveOnly': True,
                    'anchor': {'es': '[[' + c['fit'][0] + ']]', 'de': '[[' + c['prompt'] + ']]'}, 'alts': [], 'note': '',
                    'mc': {'de_es': None, 'es_de': None},
                    'syn': {'group': g['id'], 'prompt': c['prompt'], 'fit': fit, 'wrong': c['wrong']}})
    return errs, out

# ---------------------------------------------------------------------------------------------
# v1.12.19: Modo packs – checks + the "Signalwörter Subjuntivo" multi-select cards (tools/src/modo-signal.txt)
def check_modos(cards):
    from conj_tables import table as ctable, person_row
    errs = []
    for c in cards:
        m = c.get('modo')
        if not m or m in ('pronomen', 'ustedle'): continue   # v1.12.21: Satzkarten ohne Verbtabelle
        def e(msg): errs.append(f"{c['id']}: {msg}")
        v = c['verb']
        if v['tense'] not in MODO_TENSES[m]: e(f"tense {v['tense']} does not belong in pack {m}")
        sents = [c['anchor']] + c['alts']
        for st in sents:
            if norm(marked(st['es'])) != norm(c['mc']['de_es']['correct']): e(f"gap differs from the answer: {st['es']}")
            if m == 'wechsel' and not st.get('sig'): e(f'no G: signal for {st["es"]}')
            if st.get('sig') and len(st['sig']) > 44: e(f"signal too long: {st['sig']}")
        if m == 'wechsel':
            # the Indikativ Präsens of the same verb + person must be one of the traps
            pres = ctable(v['inf'], 'Presente'); i = person_row(v['person'], 'Presente')
            want = pres[i][1].split()[-1]
            opts = [c['mc']['de_es'][k] for k in ('near', 'wrong', 'wrong2')]
            if norm(want) not in {norm(o) for o in opts}: e(f'Im Wechsel needs the indicativo presente {want!r} among the options {opts}')
    return errs

def parse_signal(path):
    cards, cur = [], None
    for raw in path.read_text(encoding='utf-8').split('\n'):
        l = raw.strip()
        if not l or l.startswith('#'): continue
        if l.startswith('@@'):
            cur = {'id': l[2:].strip(), 'items': []}; cards.append(cur)
        elif l[:1] in '+-' and cur is not None:
            f = [x.strip() for x in l[1:].split('|')]
            if len(f) != 4: raise ValueError(f'modo-signal.txt: needs + / - inf | sentence | signal | reason: {l!r}')
            cur['items'].append({'subj': l[0] == '+', 'inf': f[0], 'es': f[1], 'trigger': f[2], 'why': f[3]})
        else:
            raise ValueError(f'modo-signal.txt: stray line {l!r}')
    return cards

def build_signal(raw):
    from conj_tables import table as ctable
    errs, out, seen = [], [], set()
    for i, c in enumerate(raw):
        pre = f"signal card {c['id']}"
        cid = 'g-' + slug(c['id'])
        if cid in seen: errs.append(f'{pre}: duplicate id')
        seen.add(cid)
        it = c['items']
        if len(it) != 4: errs.append(f'{pre}: needs exactly 4 sentences, has {len(it)}')
        n = sum(1 for x in it if x['subj'])
        if not 1 <= n <= 3: errs.append(f'{pre}: 1-3 sentences must need the Subjuntivo, has {n}')
        for x in it:
            es = x['es']
            if es.count('[[') != 1 or es.count(']]') != 1: errs.append(f'{pre}: exactly one [[gap]] needed: {es}'); continue
            if VOS.search(es) or re.search(r'\bvosotros\b', es, re.I): errs.append(f'{pre}: vos / vosotros in {es}')
            if len(x['why']) > 34: errs.append(f"{pre}: reason longer than 34: {x['why']}")
            trig = re.sub(r'\s*\(.*?\)|\s*\+.*$|[¿?]', '', x['trigger']).strip().lower()
            if trig and trig not in ('kein signal', 'que', 'que …') and trig.split('…')[0].strip() not in plainlow(es):
                errs.append(f"{pre}: signal {x['trigger']!r} not found in {es!r}")
            form = norm(marked(es))
            try:
                sj = {norm(r[1].split()[-1]) for r in ctable(x['inf'], 'Subjuntivo')}
                ind = set()
                for t in ('Presente', 'Indefinido', 'Imperfecto', 'Futuro'):
                    ind |= {norm(r[1].split()[-1]) for r in ctable(x['inf'], t)}
            except Exception as ex:
                errs.append(f"{pre}: cannot conjugate {x['inf']}: {ex}"); continue
            infin = norm(re.sub(r'se$', '', x['inf'])) if x['inf'].endswith('se') else norm(x['inf'])
            if x['subj'] and form not in sj: errs.append(f"{pre}: {form!r} is not a Subjuntivo form of {x['inf']}")
            if not x['subj'] and (form in sj and form not in ind): errs.append(f"{pre}: {form!r} is a Subjuntivo form but marked '-'")
            if not x['subj'] and form not in ind and form != infin: errs.append(f"{pre}: {form!r} is not an indicative form / infinitive of {x['inf']}")
        out.append({'id': cid, 'deck': 'signal', 'term': 'Subjuntivo oder nicht?', 'meaning': 'Signalwörter für den Subjuntivo',
                    'type': 'Wendung', 'rank': 3, 'kind': 'signal', 'modo': 'signal', 'ord': i,
                    'anchor': {'es': it[0]['es'] if it else '', 'de': ''}, 'alts': [], 'note': '',
                    'mc': {'de_es': None, 'es_de': None},
                    'sig': {'items': [{'es': x['es'], 'inf': x['inf'], 'subj': x['subj'], 'trigger': x['trigger'], 'why': x['why']} for x in it]}})
    return errs, out

def plainlow(s):
    return re.sub(r'\[\[|\]\]', '', s).lower()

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
        own = [c for st in (stem or '').split() for c in packs[st][4]]
        for c in own:
            if c['kind'] != 'konjugation': c.setdefault('themes', []).append(tid)  # themes = Vokabeln + Wendungen only
        for cid in extra.split():
            if cid not in byid: errs_pre.append(f'theme {tid}: unknown id {cid}'); continue
            if byid[cid]['kind'] == 'konjugation': errs_pre.append(f'theme {tid}: {cid} is a Konjugation card (themes = Vokabeln + Wendungen only)'); continue
            if tid not in byid[cid].setdefault('themes', []): byid[cid]['themes'].append(tid)
        n = sum(1 for c in allc if tid in c.get('themes', []))
        theme_meta.append({'id': tid, 'emoji': emoji, 'title': title, 'focus': focus, 'count': n})
    index['themes'] = theme_meta
    # v1.12.14: full conjugation table (built here, not at runtime) for every Konjugation card
    from conj_tables import card_table
    for c in allc:
        if c['kind'] == 'konjugation' and c.get('verb'):
            v = c['verb']
            try:
                v['table'] = card_table(v['inf'], v['tense'], v['person'], c['mc']['de_es']['correct'])
            except Exception as ex:
                errs_pre.append(f"{c['id']}: conjugation table: {ex}")
    errs = errs_pre + validate(allc)
    # v1.12.16: synonym groups -> sibling lines + the "Synonyme finden" pack
    sgroups, scards = parse_synonyme(SRC / 'synonyme.txt')
    serrs, syn_cards = build_synonyme(sgroups, scards, {c['id']: c for c in allc})
    errs += serrs
    packs['synonyme-01'] = ('synonyme-01', 'synonyme', 'Synonyme finden', 'calichino-v1.12.16', syn_cards)
    allc += syn_cards
    # v1.12.19: Modo packs (checks) + Signalwörter Subjuntivo (multi-select)
    errs += check_modos(allc)
    errs += apply_woertlich(allc)
    gerrs, sig_cards = build_signal(parse_signal(SRC / 'modo-signal.txt'))
    errs += gerrs
    packs['modo-signal'] = ('modo-signal', 'signal', 'Signalwörter Subjuntivo', 'calichino-v1.12.19', sig_cards)
    allc += sig_cards
    from collections import Counter as _C
    print('signal cards', len(sig_cards), '· Subjuntivo per card', sorted(_C(sum(1 for x in c['sig']['items'] if x['subj']) for c in sig_cards).items()))
    n_sib = sum(1 for c in allc if c.get('sib'))
    print(f'synonym groups {len(sgroups)} · sibling notes {n_sib} · synonym cards {len(syn_cards)}')
    # duplicate terms across packs (article / punctuation / Caliche spelling variants ignored)
    def tkey(t):
        t = norm(t.split('/')[0]); w = t.split()
        if w and w[0] in ARTICLES: w = w[1:]
        return ' '.join(w)
    seen = {}
    for c in allc:
        if c['kind'] in ('konjugation', 'signal'): continue
        k = tkey(c['term'])
        if k in seen and (seen[k], c['id']) not in DUP_OK: errs.append(f"{c['id']}: same term as {seen[k]} ({c['term']!r})")
        seen.setdefault(k, c['id'])
    for t in theme_meta: print(f"theme {t['id']:10s} {t['count']:3d}")
    print('with Herleitung:', sum(1 for c in allc if c.get('origin')))
    for pid, (stem, deck, title, source, cards) in packs.items():
        print(f'{pid:15s} {deck:11s} {len(cards):4d} cards')
    print(f'total {len(allc)} cards')
    from collections import Counter
    print('types', sorted(Counter(c["type"] for c in allc).items()))
    print('kinds', sorted(Counter(('literatur' if c['deck'] == 'literatur' else c['kind']) for c in allc).items()))
    print('caliche', sum(1 for c in allc if c.get('caliche')), '· passiveOnly', sum(1 for c in allc if c.get('passiveOnly')))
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
    (OUT / 'synonyme.json').write_text(json.dumps({'groups': sgroups}, ensure_ascii=False, indent=1), encoding='utf-8')
    (OUT / 'index.json').write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding='utf-8')
    print('wrote data/index.json +', len(packs), 'packs')

if __name__ == '__main__':
    main()
