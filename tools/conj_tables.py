"""v1.12.14: full conjugation tables for the Konjugation answer pages (requested by the learner, 8 Dec).

Built at build time by tools/build_packs.py (no runtime guessing in the app).
Rows: yo, tú, él/ella/usted, nosotros, ellos/ustedes (no vos, no vosotros).
Imperativo: tú, usted, nosotros, ustedes – yo is left out (there is no yo imperative).

A rule-based conjugator handles regular verbs, stem changes (e→ie, o→ue, e→i, u→ue),
orthographic changes and the strong preterites; a small set of FULL overrides covers the
forms that no rule gets right (ser, ir, ver, dar, decir, oír …). Every form of every verb
used in the Konjugation pack is checked by tools/tests/conj.test.mjs against a hand-written list.
"""
import re, unicodedata

P5 = ['yo', 'tú', 'él/ella/usted', 'nosotros', 'ellos/ustedes']
P_IMP = ['tú', 'usted', 'nosotros', 'ustedes']
ACC = {'a': 'á', 'e': 'é', 'i': 'í', 'o': 'ó', 'u': 'ú'}

def _unacc(s):
    return ''.join(ch for ch in unicodedata.normalize('NFD', s) if unicodedata.category(ch) != 'Mn')

def split_inf(inf):
    refl = inf.endswith('se') and (len(inf) >= 4 or inf in ('irse',)) and inf[-4:-2] in ('ar', 'er', 'ir', 'ír')
    base = inf[:-2] if refl else inf
    end = {'ar': 'ar', 'er': 'er', 'ir': 'ir', 'ír': 'ir'}.get(base[-2:])
    if not end: raise ValueError('not an infinitive: ' + inf)
    return base, base[:-2], end, refl

# ---------- irregular data ----------
STEM = {  # diphthong/vowel change in stressed syllables
    'querer': 'ie', 'empezar': 'ie', 'entender': 'ie', 'cerrar': 'ie', 'costar': 'ue', 'sentir': 'ie', 'venir': 'ie', 'tener': 'ie',
    'poder': 'ue', 'llover': 'ue', 'dormir': 'ue', 'volver': 'ue', 'encontrar': 'ue', 'jugar': 'ue',
    'pedir': 'i', 'seguir': 'i', 'servir': 'i',
}
PRES_YO = {  # irregular yo of the presente (also the subjuntivo stem)
    'conocer': 'conozco', 'caber': 'quepo', 'hacer': 'hago', 'poner': 'pongo', 'salir': 'salgo',
    'tener': 'tengo', 'venir': 'vengo', 'traer': 'traigo',
}
STRONG = {  # strong indefinido: stem + e/iste/o/imos/ieron
    'tener': 'tuv', 'estar': 'estuv', 'andar': 'anduv', 'poder': 'pud', 'poner': 'pus',
    'saber': 'sup', 'caber': 'cup', 'haber': 'hub', 'querer': 'quis', 'venir': 'vin', 'hacer': 'hic',
}
J_STEM = {'decir': 'dij', 'traer': 'traj'}   # + e/iste/o/imos/eron
FUT_STEM = {
    'tener': 'tendr', 'poner': 'pondr', 'venir': 'vendr', 'salir': 'saldr', 'poder': 'podr',
    'saber': 'sabr', 'haber': 'habr', 'caber': 'cabr', 'querer': 'querr', 'hacer': 'har', 'decir': 'dir', 'valer': 'valdr',
}
IMP_TU = {'decir': 'di', 'hacer': 'haz', 'ir': 've', 'poner': 'pon', 'salir': 'sal', 'ser': 'sé',
          'tener': 'ten', 'venir': 'ven'}
PP_IRR = {'hacer': 'hecho', 'decir': 'dicho', 'ver': 'visto', 'poner': 'puesto', 'volver': 'vuelto',
          'abrir': 'abierto', 'escribir': 'escrito', 'romper': 'roto', 'morir': 'muerto'}

# full overrides: (verb, tense) -> 5 forms (Imperativo: 4 forms tú/usted/nosotros/ustedes)
FULL = {
    ('ser', 'Presente'): ['soy', 'eres', 'es', 'somos', 'son'],
    ('estar', 'Presente'): ['estoy', 'estás', 'está', 'estamos', 'están'],
    ('ir', 'Presente'): ['voy', 'vas', 'va', 'vamos', 'van'],
    ('haber', 'Presente'): ['he', 'has', 'ha', 'hemos', 'han'],
    ('dar', 'Presente'): ['doy', 'das', 'da', 'damos', 'dan'],
    ('ver', 'Presente'): ['veo', 'ves', 've', 'vemos', 'ven'],
    ('saber', 'Presente'): ['sé', 'sabes', 'sabe', 'sabemos', 'saben'],
    ('oír', 'Presente'): ['oigo', 'oyes', 'oye', 'oímos', 'oyen'],
    ('decir', 'Presente'): ['digo', 'dices', 'dice', 'decimos', 'dicen'],
    ('ser', 'Indefinido'): ['fui', 'fuiste', 'fue', 'fuimos', 'fueron'],
    ('ir', 'Indefinido'): ['fui', 'fuiste', 'fue', 'fuimos', 'fueron'],
    ('dar', 'Indefinido'): ['di', 'diste', 'dio', 'dimos', 'dieron'],
    ('ver', 'Indefinido'): ['vi', 'viste', 'vio', 'vimos', 'vieron'],
    ('oír', 'Indefinido'): ['oí', 'oíste', 'oyó', 'oímos', 'oyeron'],
    ('ser', 'Imperfecto'): ['era', 'eras', 'era', 'éramos', 'eran'],
    ('ir', 'Imperfecto'): ['iba', 'ibas', 'iba', 'íbamos', 'iban'],
    ('ver', 'Imperfecto'): ['veía', 'veías', 'veía', 'veíamos', 'veían'],
    ('ser', 'Subjuntivo'): ['sea', 'seas', 'sea', 'seamos', 'sean'],
    ('ir', 'Subjuntivo'): ['vaya', 'vayas', 'vaya', 'vayamos', 'vayan'],
    ('haber', 'Subjuntivo'): ['haya', 'hayas', 'haya', 'hayamos', 'hayan'],
    ('saber', 'Subjuntivo'): ['sepa', 'sepas', 'sepa', 'sepamos', 'sepan'],
    ('dar', 'Subjuntivo'): ['dé', 'des', 'dé', 'demos', 'den'],
    ('estar', 'Subjuntivo'): ['esté', 'estés', 'esté', 'estemos', 'estén'],
    ('ir', 'Imperativo'): ['ve', 'vaya', 'vamos', 'vayan'],
    ('construir', 'Presente'): ['construyo', 'construyes', 'construye', 'construimos', 'construyen'],
    ('construir', 'Subjuntivo'): ['construya', 'construyas', 'construya', 'construyamos', 'construyan'],
    ('construir', 'Imperativo'): ['construye', 'construya', 'construyamos', 'construyan'],
    ('seguir', 'Subjuntivo'): ['siga', 'sigas', 'siga', 'sigamos', 'sigan'],
}

def stem_change(stem, kind):
    """replace the stressed stem vowel (last non-silent vowel) by ie/ue/i/u."""
    if not kind: return stem
    for i in range(len(stem) - 1, -1, -1):
        ch = stem[i]
        if ch == 'u' and i > 0 and stem[i - 1] in 'gq' and (i + 1 == len(stem) or stem[i + 1] in 'ei'):
            continue   # silent u in gu/qu (seguir → sigu-)
        if ch in 'aeiou':
            return stem[:i] + kind + stem[i + 1:]
    return stem

def _vowel_final(stem):
    return bool(stem) and stem[-1] in 'aeo'

def presente(base, stem, end):
    endings = {'ar': ['o', 'as', 'a', 'amos', 'an'], 'er': ['o', 'es', 'e', 'emos', 'en'], 'ir': ['o', 'es', 'e', 'imos', 'en']}[end]
    ch = STEM.get(base)
    out = []
    for i, e in enumerate(endings):
        s = stem_change(stem, ch) if (ch and i != 3) else stem
        if i == 0:
            if base in PRES_YO: out.append(PRES_YO[base]); continue
            if end in ('er', 'ir'):
                if s.endswith('gu'): out.append(s[:-2] + 'go'); continue      # seguir → sigo
                if s.endswith('c'): out.append(s[:-1] + 'zo'); continue
            if end == 'ir' and s.endswith('u') and _vowel_final(s[:-1]):      # construir → construyo
                out.append(s + 'yo'); continue
        elif end == 'ir' and stem.endswith('u') and _vowel_final(stem[:-1]) and i != 3:
            out.append(s + 'y' + e); continue                                  # construyes
        out.append(s + e)
    return out

def indefinido(base, stem, end):
    if base in STRONG:
        o = [STRONG[base] + e for e in ['e', 'iste', 'o', 'imos', 'ieron']]
        if base == 'hacer': o[2] = 'hizo'
        return o
    if base in J_STEM:
        return [J_STEM[base] + e for e in ['e', 'iste', 'o', 'imos', 'eron']]
    if end == 'ar':
        s0 = stem
        if stem.endswith('c'): s0 = stem[:-1] + 'qu'
        elif stem.endswith('g'): s0 = stem[:-1] + 'gu'
        elif stem.endswith('z'): s0 = stem[:-1] + 'c'
        return [s0 + 'é', stem + 'aste', stem + 'ó', stem + 'amos', stem + 'aron']
    vf = _vowel_final(stem)                                                          # ca-, o-: caíste, oíste
    uy = stem.endswith('u') and len(stem) > 1 and stem[-2] in 'aeo'                  # constru-: construyó
    out = []
    for i in range(5):
        s = stem
        if end == 'ir' and i in (2, 4):
            ch = STEM.get(base)
            if ch in ('ie', 'i'): s = stem_change(s, 'i')
            elif ch == 'ue': s = stem_change(s, 'u')
        e = ['í', 'íste' if vf else 'iste', 'ió', 'ímos' if vf else 'imos', 'ieron'][i]
        if (vf or uy) and i in (2, 4): e = e.replace('ió', 'yó').replace('ie', 'ye')   # cayó, construyeron
        out.append(s + e)
    return out

def imperfecto(base, stem, end):
    if end == 'ar': return [stem + e for e in ['aba', 'abas', 'aba', 'ábamos', 'aban']]
    return [stem + e for e in ['ía', 'ías', 'ía', 'íamos', 'ían']]

def futuro(base, stem, end):
    st = FUT_STEM.get(base, base)
    return [st + e for e in ['é', 'ás', 'á', 'emos', 'án']]

def condicional(base, stem, end):
    st = FUT_STEM.get(base, base)
    return [st + e for e in ['ía', 'ías', 'ía', 'íamos', 'ían']]

def subjuntivo(base, stem, end):
    yo = forms_of(base, 'Presente')[0]
    if not yo.endswith('o'): raise ValueError('cannot derive subjuntivo stem for ' + base)
    core = yo[:-1]
    endings = ['e', 'es', 'e', 'emos', 'en'] if end == 'ar' else ['a', 'as', 'a', 'amos', 'an']
    ch = STEM.get(base)
    out = []
    for i, e in enumerate(endings):
        s = core
        if end == 'ar':
            if core.endswith('g'): s = core[:-1] + 'gu'
            elif core.endswith('z'): s = core[:-1] + 'c'
            elif core.endswith('c'): s = core[:-1] + 'qu'
        elif i == 3 and end != 'ar':
            # nosotros: no diphthong. -ir keeps the weak change (durmamos, sintamos, pidamos, sigamos);
            # verbs with an irregular yo keep that stem (tengamos, vengamos, pongamos); -er stem changers use the plain stem (queramos, podamos)
            if end == 'ir' and ch and base not in PRES_YO:
                s = stem_change(stem, 'u' if ch == 'ue' else 'i')
                if s.endswith('gu'): s = s[:-1]
            elif base not in PRES_YO:
                s = stem
        out.append(s + e)
    return out

def subj_imperfecto(base, stem, end):
    ellos = forms_of(base, 'Indefinido')[4]
    st = ellos[:-3]                                        # ellos form minus -ron: hablaron→habla-, dijeron→dije-, fueron→fue-
    nos = st + 'ramos'
    # the stressed syllable is the one before -ramos: put an accent on its vowel (habláramos, tuviéramos, fuéramos)
    k = len(st)
    j = k - 1
    while j >= 0 and st[j] not in 'aeiouáéíóú': j -= 1
    if j >= 0 and st[j] not in 'áéíóú':
        # diphthong: accent the strong vowel (fueron → fuéramos)
        if j > 0 and st[j] in 'iu' and st[j - 1] in 'aeo': j -= 1
        nos = st[:j] + ACC[st[j]] + st[j + 1:] + 'ramos'
    return [st + 'ra', st + 'ras', st + 'ra', nos, st + 'ran']

def imperativo(base, stem, end):
    pr = forms_of(base, 'Presente'); sj = forms_of(base, 'Subjuntivo')
    return [IMP_TU.get(base, pr[2]), sj[2], sj[3], sj[4]]

def participio(base, stem, end):
    if base in PP_IRR: return PP_IRR[base]
    if end == 'ar': return stem + 'ado'
    return stem + ('ído' if _vowel_final(stem) else 'ido')

def perfecto(base, stem, end):
    pp = participio(base, stem, end)
    return [h + ' ' + pp for h in ['he', 'has', 'ha', 'hemos', 'han']]

def pluscuamperfecto(base, stem, end):
    pp = participio(base, stem, end)
    return [h + ' ' + pp for h in ['había', 'habías', 'había', 'habíamos', 'habían']]

RULES = {'Presente': presente, 'Indefinido': indefinido, 'Imperfecto': imperfecto, 'Futuro': futuro,
         'Condicional': condicional, 'Subjuntivo': subjuntivo, 'Subjuntivo imperfecto': subj_imperfecto,
         'Imperativo': imperativo, 'Perfecto': perfecto, 'Pluscuamperfecto': pluscuamperfecto}

# ---------- hand-written paradigms for the verbs of the Konjugation pack (override the rules) ----------
HAND = {
    'ser': {
        'Presente': ['soy', 'eres', 'es', 'somos', 'son'],
        'Indefinido': ['fui', 'fuiste', 'fue', 'fuimos', 'fueron'],
        'Imperfecto': ['era', 'eras', 'era', 'éramos', 'eran'],
        'Futuro': ['seré', 'serás', 'será', 'seremos', 'serán'],
        'Condicional': ['sería', 'serías', 'sería', 'seríamos', 'serían'],
        'Subjuntivo': ['sea', 'seas', 'sea', 'seamos', 'sean'],
        'Imperativo': ['sé', 'sea', 'seamos', 'sean'],
    },
    'estar': {
        'Presente': ['estoy', 'estás', 'está', 'estamos', 'están'],
        'Indefinido': ['estuve', 'estuviste', 'estuvo', 'estuvimos', 'estuvieron'],
        'Imperfecto': ['estaba', 'estabas', 'estaba', 'estábamos', 'estaban'],
        'Futuro': ['estaré', 'estarás', 'estará', 'estaremos', 'estarán'],
        'Condicional': ['estaría', 'estarías', 'estaría', 'estaríamos', 'estarían'],
        'Subjuntivo': ['esté', 'estés', 'esté', 'estemos', 'estén'],
        'Imperativo': ['está', 'esté', 'estemos', 'estén'],
    },
    'ir': {
        'Presente': ['voy', 'vas', 'va', 'vamos', 'van'],
        'Indefinido': ['fui', 'fuiste', 'fue', 'fuimos', 'fueron'],
        'Imperfecto': ['iba', 'ibas', 'iba', 'íbamos', 'iban'],
        'Futuro': ['iré', 'irás', 'irá', 'iremos', 'irán'],
        'Condicional': ['iría', 'irías', 'iría', 'iríamos', 'irían'],
        'Subjuntivo': ['vaya', 'vayas', 'vaya', 'vayamos', 'vayan'],
        'Imperativo': ['ve', 'vaya', 'vamos', 'vayan'],
    },
    'haber': {
        'Presente': ['he', 'has', 'ha', 'hemos', 'han'],
        'Indefinido': ['hube', 'hubiste', 'hubo', 'hubimos', 'hubieron'],
        'Imperfecto': ['había', 'habías', 'había', 'habíamos', 'habían'],
        'Futuro': ['habré', 'habrás', 'habrá', 'habremos', 'habrán'],
        'Condicional': ['habría', 'habrías', 'habría', 'habríamos', 'habrían'],
        'Subjuntivo': ['haya', 'hayas', 'haya', 'hayamos', 'hayan'],
        'Imperativo': ['he', 'haya', 'hayamos', 'hayan'],
    },
    'tener': {
        'Presente': ['tengo', 'tienes', 'tiene', 'tenemos', 'tienen'],
        'Indefinido': ['tuve', 'tuviste', 'tuvo', 'tuvimos', 'tuvieron'],
        'Imperfecto': ['tenía', 'tenías', 'tenía', 'teníamos', 'tenían'],
        'Futuro': ['tendré', 'tendrás', 'tendrá', 'tendremos', 'tendrán'],
        'Condicional': ['tendría', 'tendrías', 'tendría', 'tendríamos', 'tendrían'],
        'Subjuntivo': ['tenga', 'tengas', 'tenga', 'tengamos', 'tengan'],
        'Imperativo': ['ten', 'tenga', 'tengamos', 'tengan'],
    },
    'hacer': {
        'Presente': ['hago', 'haces', 'hace', 'hacemos', 'hacen'],
        'Indefinido': ['hice', 'hiciste', 'hizo', 'hicimos', 'hicieron'],
        'Imperfecto': ['hacía', 'hacías', 'hacía', 'hacíamos', 'hacían'],
        'Futuro': ['haré', 'harás', 'hará', 'haremos', 'harán'],
        'Condicional': ['haría', 'harías', 'haría', 'haríamos', 'harían'],
        'Subjuntivo': ['haga', 'hagas', 'haga', 'hagamos', 'hagan'],
        'Imperativo': ['haz', 'haga', 'hagamos', 'hagan'],
    },
    'poder': {
        'Presente': ['puedo', 'puedes', 'puede', 'podemos', 'pueden'],
        'Indefinido': ['pude', 'pudiste', 'pudo', 'pudimos', 'pudieron'],
        'Imperfecto': ['podía', 'podías', 'podía', 'podíamos', 'podían'],
        'Futuro': ['podré', 'podrás', 'podrá', 'podremos', 'podrán'],
        'Condicional': ['podría', 'podrías', 'podría', 'podríamos', 'podrían'],
        'Subjuntivo': ['pueda', 'puedas', 'pueda', 'podamos', 'puedan'],
        'Imperativo': ['puede', 'pueda', 'podamos', 'puedan'],
    },
    'querer': {
        'Presente': ['quiero', 'quieres', 'quiere', 'queremos', 'quieren'],
        'Indefinido': ['quise', 'quisiste', 'quiso', 'quisimos', 'quisieron'],
        'Imperfecto': ['quería', 'querías', 'quería', 'queríamos', 'querían'],
        'Futuro': ['querré', 'querrás', 'querrá', 'querremos', 'querrán'],
        'Condicional': ['querría', 'querrías', 'querría', 'querríamos', 'querrían'],
        'Subjuntivo': ['quiera', 'quieras', 'quiera', 'queramos', 'quieran'],
        'Imperativo': ['quiere', 'quiera', 'queramos', 'quieran'],
    },
    'decir': {
        'Presente': ['digo', 'dices', 'dice', 'decimos', 'dicen'],
        'Indefinido': ['dije', 'dijiste', 'dijo', 'dijimos', 'dijeron'],
        'Imperfecto': ['decía', 'decías', 'decía', 'decíamos', 'decían'],
        'Futuro': ['diré', 'dirás', 'dirá', 'diremos', 'dirán'],
        'Condicional': ['diría', 'dirías', 'diría', 'diríamos', 'dirían'],
        'Subjuntivo': ['diga', 'digas', 'diga', 'digamos', 'digan'],
        'Imperativo': ['di', 'diga', 'digamos', 'digan'],
    },
    'venir': {
        'Presente': ['vengo', 'vienes', 'viene', 'venimos', 'vienen'],
        'Indefinido': ['vine', 'viniste', 'vino', 'vinimos', 'vinieron'],
        'Imperfecto': ['venía', 'venías', 'venía', 'veníamos', 'venían'],
        'Futuro': ['vendré', 'vendrás', 'vendrá', 'vendremos', 'vendrán'],
        'Condicional': ['vendría', 'vendrías', 'vendría', 'vendríamos', 'vendrían'],
        'Subjuntivo': ['venga', 'vengas', 'venga', 'vengamos', 'vengan'],
        'Imperativo': ['ven', 'venga', 'vengamos', 'vengan'],
    },
    'poner': {
        'Presente': ['pongo', 'pones', 'pone', 'ponemos', 'ponen'],
        'Indefinido': ['puse', 'pusiste', 'puso', 'pusimos', 'pusieron'],
        'Imperfecto': ['ponía', 'ponías', 'ponía', 'poníamos', 'ponían'],
        'Futuro': ['pondré', 'pondrás', 'pondrá', 'pondremos', 'pondrán'],
        'Condicional': ['pondría', 'pondrías', 'pondría', 'pondríamos', 'pondrían'],
        'Subjuntivo': ['ponga', 'pongas', 'ponga', 'pongamos', 'pongan'],
        'Imperativo': ['pon', 'ponga', 'pongamos', 'pongan'],
    },
    'saber': {
        'Presente': ['sé', 'sabes', 'sabe', 'sabemos', 'saben'],
        'Indefinido': ['supe', 'supiste', 'supo', 'supimos', 'supieron'],
        'Imperfecto': ['sabía', 'sabías', 'sabía', 'sabíamos', 'sabían'],
        'Futuro': ['sabré', 'sabrás', 'sabrá', 'sabremos', 'sabrán'],
        'Condicional': ['sabría', 'sabrías', 'sabría', 'sabríamos', 'sabrían'],
        'Subjuntivo': ['sepa', 'sepas', 'sepa', 'sepamos', 'sepan'],
        'Imperativo': ['sabe', 'sepa', 'sepamos', 'sepan'],
    },
    'salir': {
        'Presente': ['salgo', 'sales', 'sale', 'salimos', 'salen'],
        'Indefinido': ['salí', 'saliste', 'salió', 'salimos', 'salieron'],
        'Imperfecto': ['salía', 'salías', 'salía', 'salíamos', 'salían'],
        'Futuro': ['saldré', 'saldrás', 'saldrá', 'saldremos', 'saldrán'],
        'Condicional': ['saldría', 'saldrías', 'saldría', 'saldríamos', 'saldrían'],
        'Subjuntivo': ['salga', 'salgas', 'salga', 'salgamos', 'salgan'],
        'Imperativo': ['sal', 'salga', 'salgamos', 'salgan'],
    },
    'dar': {
        'Presente': ['doy', 'das', 'da', 'damos', 'dan'],
        'Indefinido': ['di', 'diste', 'dio', 'dimos', 'dieron'],
        'Imperfecto': ['daba', 'dabas', 'daba', 'dábamos', 'daban'],
        'Futuro': ['daré', 'darás', 'dará', 'daremos', 'darán'],
        'Condicional': ['daría', 'darías', 'daría', 'daríamos', 'darían'],
        'Subjuntivo': ['dé', 'des', 'dé', 'demos', 'den'],
        'Imperativo': ['da', 'dé', 'demos', 'den'],
    },
    'ver': {
        'Presente': ['veo', 'ves', 've', 'vemos', 'ven'],
        'Indefinido': ['vi', 'viste', 'vio', 'vimos', 'vieron'],
        'Imperfecto': ['veía', 'veías', 'veía', 'veíamos', 'veían'],
        'Futuro': ['veré', 'verás', 'verá', 'veremos', 'verán'],
        'Condicional': ['vería', 'verías', 'vería', 'veríamos', 'verían'],
        'Subjuntivo': ['vea', 'veas', 'vea', 'veamos', 'vean'],
        'Imperativo': ['ve', 'vea', 'veamos', 'vean'],
    },
    'traer': {
        'Presente': ['traigo', 'traes', 'trae', 'traemos', 'traen'],
        'Indefinido': ['traje', 'trajiste', 'trajo', 'trajimos', 'trajeron'],
        'Imperfecto': ['traía', 'traías', 'traía', 'traíamos', 'traían'],
        'Futuro': ['traeré', 'traerás', 'traerá', 'traeremos', 'traerán'],
        'Condicional': ['traería', 'traerías', 'traería', 'traeríamos', 'traerían'],
        'Subjuntivo': ['traiga', 'traigas', 'traiga', 'traigamos', 'traigan'],
        'Imperativo': ['trae', 'traiga', 'traigamos', 'traigan'],
    },
    'conocer': {
        'Presente': ['conozco', 'conoces', 'conoce', 'conocemos', 'conocen'],
        'Indefinido': ['conocí', 'conociste', 'conoció', 'conocimos', 'conocieron'],
        'Imperfecto': ['conocía', 'conocías', 'conocía', 'conocíamos', 'conocían'],
        'Futuro': ['conoceré', 'conocerás', 'conocerá', 'conoceremos', 'conocerán'],
        'Condicional': ['conocería', 'conocerías', 'conocería', 'conoceríamos', 'conocerían'],
        'Subjuntivo': ['conozca', 'conozcas', 'conozca', 'conozcamos', 'conozcan'],
        'Imperativo': ['conoce', 'conozca', 'conozcamos', 'conozcan'],
    },
    'pedir': {
        'Presente': ['pido', 'pides', 'pide', 'pedimos', 'piden'],
        'Indefinido': ['pedí', 'pediste', 'pidió', 'pedimos', 'pidieron'],
        'Imperfecto': ['pedía', 'pedías', 'pedía', 'pedíamos', 'pedían'],
        'Futuro': ['pediré', 'pedirás', 'pedirá', 'pediremos', 'pedirán'],
        'Condicional': ['pediría', 'pedirías', 'pediría', 'pediríamos', 'pedirían'],
        'Subjuntivo': ['pida', 'pidas', 'pida', 'pidamos', 'pidan'],
        'Imperativo': ['pide', 'pida', 'pidamos', 'pidan'],
    },
    'dormir': {
        'Presente': ['duermo', 'duermes', 'duerme', 'dormimos', 'duermen'],
        'Indefinido': ['dormí', 'dormiste', 'durmió', 'dormimos', 'durmieron'],
        'Imperfecto': ['dormía', 'dormías', 'dormía', 'dormíamos', 'dormían'],
        'Futuro': ['dormiré', 'dormirás', 'dormirá', 'dormiremos', 'dormirán'],
        'Condicional': ['dormiría', 'dormirías', 'dormiría', 'dormiríamos', 'dormirían'],
        'Subjuntivo': ['duerma', 'duermas', 'duerma', 'durmamos', 'duerman'],
        'Imperativo': ['duerme', 'duerma', 'durmamos', 'duerman'],
    },
    'seguir': {
        'Presente': ['sigo', 'sigues', 'sigue', 'seguimos', 'siguen'],
        'Indefinido': ['seguí', 'seguiste', 'siguió', 'seguimos', 'siguieron'],
        'Imperfecto': ['seguía', 'seguías', 'seguía', 'seguíamos', 'seguían'],
        'Futuro': ['seguiré', 'seguirás', 'seguirá', 'seguiremos', 'seguirán'],
        'Condicional': ['seguiría', 'seguirías', 'seguiría', 'seguiríamos', 'seguirían'],
        'Subjuntivo': ['siga', 'sigas', 'siga', 'sigamos', 'sigan'],
        'Imperativo': ['sigue', 'siga', 'sigamos', 'sigan'],
    },
    'oír': {
        'Presente': ['oigo', 'oyes', 'oye', 'oímos', 'oyen'],
        'Indefinido': ['oí', 'oíste', 'oyó', 'oímos', 'oyeron'],
        'Imperfecto': ['oía', 'oías', 'oía', 'oíamos', 'oían'],
        'Futuro': ['oiré', 'oirás', 'oirá', 'oiremos', 'oirán'],
        'Condicional': ['oiría', 'oirías', 'oiría', 'oiríamos', 'oirían'],
        'Subjuntivo': ['oiga', 'oigas', 'oiga', 'oigamos', 'oigan'],
        'Imperativo': ['oye', 'oiga', 'oigamos', 'oigan'],
    },
    'caber': {
        'Presente': ['quepo', 'cabes', 'cabe', 'cabemos', 'caben'],
        'Indefinido': ['cupe', 'cupiste', 'cupo', 'cupimos', 'cupieron'],
        'Imperfecto': ['cabía', 'cabías', 'cabía', 'cabíamos', 'cabían'],
        'Futuro': ['cabré', 'cabrás', 'cabrá', 'cabremos', 'cabrán'],
        'Condicional': ['cabría', 'cabrías', 'cabría', 'cabríamos', 'cabrían'],
        'Subjuntivo': ['quepa', 'quepas', 'quepa', 'quepamos', 'quepan'],
        'Imperativo': ['cabe', 'quepa', 'quepamos', 'quepan'],
    },
    'andar': {
        'Presente': ['ando', 'andas', 'anda', 'andamos', 'andan'],
        'Indefinido': ['anduve', 'anduviste', 'anduvo', 'anduvimos', 'anduvieron'],
        'Imperfecto': ['andaba', 'andabas', 'andaba', 'andábamos', 'andaban'],
        'Futuro': ['andaré', 'andarás', 'andará', 'andaremos', 'andarán'],
        'Condicional': ['andaría', 'andarías', 'andaría', 'andaríamos', 'andarían'],
        'Subjuntivo': ['ande', 'andes', 'ande', 'andemos', 'anden'],
        'Imperativo': ['anda', 'ande', 'andemos', 'anden'],
    },
    'volver': {
        'Presente': ['vuelvo', 'vuelves', 'vuelve', 'volvemos', 'vuelven'],
        'Indefinido': ['volví', 'volviste', 'volvió', 'volvimos', 'volvieron'],
        'Imperfecto': ['volvía', 'volvías', 'volvía', 'volvíamos', 'volvían'],
        'Futuro': ['volveré', 'volverás', 'volverá', 'volveremos', 'volverán'],
        'Condicional': ['volvería', 'volverías', 'volvería', 'volveríamos', 'volverían'],
        'Subjuntivo': ['vuelva', 'vuelvas', 'vuelva', 'volvamos', 'vuelvan'],
        'Imperativo': ['vuelve', 'vuelva', 'volvamos', 'vuelvan'],
    },
    'encontrar': {
        'Presente': ['encuentro', 'encuentras', 'encuentra', 'encontramos', 'encuentran'],
        'Indefinido': ['encontré', 'encontraste', 'encontró', 'encontramos', 'encontraron'],
        'Imperfecto': ['encontraba', 'encontrabas', 'encontraba', 'encontrábamos', 'encontraban'],
        'Futuro': ['encontraré', 'encontrarás', 'encontrará', 'encontraremos', 'encontrarán'],
        'Condicional': ['encontraría', 'encontrarías', 'encontraría', 'encontraríamos', 'encontrarían'],
        'Subjuntivo': ['encuentre', 'encuentres', 'encuentre', 'encontremos', 'encuentren'],
        'Imperativo': ['encuentra', 'encuentre', 'encontremos', 'encuentren'],
    },
    'empezar': {
        'Presente': ['empiezo', 'empiezas', 'empieza', 'empezamos', 'empiezan'],
        'Indefinido': ['empecé', 'empezaste', 'empezó', 'empezamos', 'empezaron'],
        'Imperfecto': ['empezaba', 'empezabas', 'empezaba', 'empezábamos', 'empezaban'],
        'Futuro': ['empezaré', 'empezarás', 'empezará', 'empezaremos', 'empezarán'],
        'Condicional': ['empezaría', 'empezarías', 'empezaría', 'empezaríamos', 'empezarían'],
        'Subjuntivo': ['empiece', 'empieces', 'empiece', 'empecemos', 'empiecen'],
        'Imperativo': ['empieza', 'empiece', 'empecemos', 'empiecen'],
    },
    'sentir': {
        'Presente': ['siento', 'sientes', 'siente', 'sentimos', 'sienten'],
        'Indefinido': ['sentí', 'sentiste', 'sintió', 'sentimos', 'sintieron'],
        'Imperfecto': ['sentía', 'sentías', 'sentía', 'sentíamos', 'sentían'],
        'Futuro': ['sentiré', 'sentirás', 'sentirá', 'sentiremos', 'sentirán'],
        'Condicional': ['sentiría', 'sentirías', 'sentiría', 'sentiríamos', 'sentirían'],
        'Subjuntivo': ['sienta', 'sientas', 'sienta', 'sintamos', 'sientan'],
        'Imperativo': ['siente', 'sienta', 'sintamos', 'sientan'],
    },
    'construir': {
        'Presente': ['construyo', 'construyes', 'construye', 'construimos', 'construyen'],
        'Indefinido': ['construí', 'construiste', 'construyó', 'construimos', 'construyeron'],
        'Imperfecto': ['construía', 'construías', 'construía', 'construíamos', 'construían'],
        'Futuro': ['construiré', 'construirás', 'construirá', 'construiremos', 'construirán'],
        'Condicional': ['construiría', 'construirías', 'construiría', 'construiríamos', 'construirían'],
        'Subjuntivo': ['construya', 'construyas', 'construya', 'construyamos', 'construyan'],
        'Imperativo': ['construye', 'construya', 'construyamos', 'construyan'],
    },
    'caer': {
        'Presente': ['caigo', 'caes', 'cae', 'caemos', 'caen'],
        'Indefinido': ['caí', 'caíste', 'cayó', 'caímos', 'cayeron'],
        'Imperfecto': ['caía', 'caías', 'caía', 'caíamos', 'caían'],
        'Futuro': ['caeré', 'caerás', 'caerá', 'caeremos', 'caerán'],
        'Condicional': ['caería', 'caerías', 'caería', 'caeríamos', 'caerían'],
        'Subjuntivo': ['caiga', 'caigas', 'caiga', 'caigamos', 'caigan'],
        'Imperativo': ['cae', 'caiga', 'caigamos', 'caigan'],
    },
    'servir': {
        'Presente': ['sirvo', 'sirves', 'sirve', 'servimos', 'sirven'],
        'Indefinido': ['serví', 'serviste', 'sirvió', 'servimos', 'sirvieron'],
        'Imperfecto': ['servía', 'servías', 'servía', 'servíamos', 'servían'],
        'Futuro': ['serviré', 'servirás', 'servirá', 'serviremos', 'servirán'],
        'Condicional': ['serviría', 'servirías', 'serviría', 'serviríamos', 'servirían'],
        'Subjuntivo': ['sirva', 'sirvas', 'sirva', 'sirvamos', 'sirvan'],
        'Imperativo': ['sirve', 'sirva', 'sirvamos', 'sirvan'],
    },
    'jugar': {
        'Presente': ['juego', 'juegas', 'juega', 'jugamos', 'juegan'],
        'Indefinido': ['jugué', 'jugaste', 'jugó', 'jugamos', 'jugaron'],
        'Imperfecto': ['jugaba', 'jugabas', 'jugaba', 'jugábamos', 'jugaban'],
        'Futuro': ['jugaré', 'jugarás', 'jugará', 'jugaremos', 'jugarán'],
        'Condicional': ['jugaría', 'jugarías', 'jugaría', 'jugaríamos', 'jugarían'],
        'Subjuntivo': ['juegue', 'juegues', 'juegue', 'juguemos', 'jueguen'],
        'Imperativo': ['juega', 'juegue', 'juguemos', 'jueguen'],
    },
    'vivir': {
        'Presente': ['vivo', 'vives', 'vive', 'vivimos', 'viven'],
        'Indefinido': ['viví', 'viviste', 'vivió', 'vivimos', 'vivieron'],
        'Imperfecto': ['vivía', 'vivías', 'vivía', 'vivíamos', 'vivían'],
        'Futuro': ['viviré', 'vivirás', 'vivirá', 'viviremos', 'vivirán'],
        'Condicional': ['viviría', 'vivirías', 'viviría', 'viviríamos', 'vivirían'],
        'Subjuntivo': ['viva', 'vivas', 'viva', 'vivamos', 'vivan'],
        'Imperativo': ['vive', 'viva', 'vivamos', 'vivan'],
    },
}

def forms_of(base, tense):
    if tense in HAND.get(base, {}): return list(HAND[base][tense])
    if (base, tense) in FULL: return list(FULL[(base, tense)])
    _, stem, end, _ = split_inf(base)
    return RULES[tense](base, stem, end)

REFL5 = ['me', 'te', 'se', 'nos', 'se']
REFL_IMP = ['te', 'se', 'nos', 'se']

def _add_clitic_accent(form, clitic_syllables=1):
    """stress stays on the verb: add a written accent when the resulting word needs it."""
    if any(ch in 'áéíóú' for ch in form): return form
    groups = list(re.finditer(r'[aeiou]+', form))
    # syllables after the stressed one = clitic syllables (+1 if the verb ends in consonant? verbs end in vowel here)
    idx = len(groups) - 1 - clitic_syllables   # verb's own stressed syllable (penultimate for verbs ending in a vowel)
    if idx < 0: return form
    g = groups[idx]; chunk = g.group(0); i = g.start()
    for j, ch in enumerate(chunk):
        if ch in 'aeo': i = g.start() + j; break
    else:
        i = g.end() - 1
    return form[:i] + ACC[form[i]] + form[i + 1:]

def table(inf, tense):
    base, stem, end, refl = split_inf(inf)
    if tense == 'Imperativo negativo':
        # v1.12.19: no + Subjuntivo for tú / usted / nosotros / ustedes (no te vayas, no se preocupe)
        sj = forms_of(base, 'Subjuntivo')
        return [[p, 'no ' + (r + ' ' if refl else '') + f] for p, r, f in zip(P_IMP, REFL_IMP, [sj[1], sj[2], sj[3], sj[4]])]
    forms = forms_of(base, tense)
    if tense == 'Imperativo':
        rows = [[p, f] for p, f in zip(P_IMP, forms)]
        if refl:
            out = []
            for (p, f), r in zip(rows, REFL_IMP):
                if p == 'nosotros':
                    f2 = f[:-1] if f.endswith('s') else f          # levantemos + nos → levantémonos
                    out.append([p, _add_clitic_accent(f2, 1) + 'nos'])
                else:
                    out.append([p, _add_clitic_accent(f, 1) + r])
            rows = out
        return rows
    if refl:
        if tense in ('Perfecto', 'Pluscuamperfecto'):
            forms = [r + ' ' + f for r, f in zip(REFL5, forms)]
        else:
            forms = [r + ' ' + f for r, f in zip(REFL5, forms)]
    return [[p, f] for p, f in zip(P5, forms)]

def person_row(person, tense):
    p = person.lower().strip()
    if tense in ('Imperativo', 'Imperativo negativo'):
        if p.startswith('tú'): return 0
        if p.startswith('nosotros'): return 2
        if p.startswith('ustedes') or 'ellos' in p: return 3
        if p.startswith('usted'): return 1
        return None
    if p.startswith('yo'): return 0
    if p.startswith('tú'): return 1
    if p.startswith('nosotros'): return 3
    if p.startswith('ustedes') or 'ellos' in p: return 4
    if p.startswith('él') or p.startswith('usted') or 'unpersönlich' in p: return 2
    return None

def _tokens(s):
    return re.findall(r'\w+', s.lower())

def card_table(inf, tense, person, answer):
    rows = [list(r) for r in table(inf, tense)]
    hi = person_row(person, tense)
    ans = answer.lower().strip()
    if hi is None: raise ValueError(f'unknown person {person!r}')
    if ans not in _tokens(rows[hi][1]):
        # attached object pronoun, e.g. dígame = diga + me, deme = dé + me
        base_form = _unacc(rows[hi][1].lower())
        a = _unacc(ans)
        if a.startswith(base_form) or (base_form.endswith(('a', 'e')) and a.startswith(base_form)):
            rows[hi][1] = rows[hi][1] + ' / ' + ans
        else:
            raise ValueError(f'{inf} {tense} {person}: answer {answer!r} not in highlighted row {rows[hi][1]!r}')
    return {'rows': rows, 'hi': hi}
