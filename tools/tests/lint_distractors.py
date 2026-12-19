#!/usr/bin/env python3
"""Fail if any shipped multiple-choice option is a placeholder or a cheap grammar giveaway.

Checks, on every existing MC side (es_de / de_es) of every card in data/packs:
  - placeholder / parenthetical meta labels such as "(falsch)", "(falsch, Plural)", TODO
  - empty options
  - duplicate options (case-insensitive)
  - article/gender mismatch (el vs la, der vs die/das) on noun-phrase options
  - number mismatch (el vs los, la vs las, un vs unos)
  - a distractor that contains the correct answer as a longer phrase
  - one option much longer than the others
  - mechanical inflection of the same lemma (el suegro / la suegra / las suegras)
  - a distractor that is only a paraphrase of the correct answer (same wording
    with fillers, or a known synonym pair such as anstehen / Schlange stehen)
  - a distractor that is only the correct answer with nicht/kein/nie/no added
    or removed (a mere polarity flip). One neighbouring antonym may stay if the
    wording is not a straight negation; all three wrongs must not be polarity flips.
  Future cards: exactly one option may be a valid translation of THIS sentence.
  Prefer traps that play on a literal translation, a false friend, a neighbouring
  situation, or a short joke — not only bland opposites. Humour should be clearly
  wrong, same form, and never crude for its own sake.

Konjugation is allowed to use other persons, tenses or a similar verb as traps,
so agreement / inflection / substring checks are skipped there. Placeholders,
empties, duplicates and sound-identical accent traps (dio/dió, vi/ví) still fail
on every card type, including Konjugation.

Usage:  python3 tools/tests/lint_distractors.py
Exit 1 if any issue is found.
"""
from __future__ import annotations
import json, re, sys, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACKS = ROOT / 'data' / 'packs'
TOOLS = ROOT / 'tools'
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))
from es_stress import same_pronunciation  # noqa: E402

ES_AGR = {
    'el': 'sg.m', 'un': 'sg.m',
    'la': 'sg.f', 'una': 'sg.f',
    'los': 'pl.m', 'unos': 'pl.m',
    'las': 'pl.f', 'unas': 'pl.f',
}
# German determiners that reliably signal gender/number. "die"/"den" are handled separately.
DE_AGR = {
    'der': 'sg.m', 'dem': 'sg.m', 'des': 'sg.m', 'einen': 'sg.m',
    'das': 'sg.n',
    'eine': 'sg.f', 'einer': 'sg.f',
}

PLACEHOLDER_RE = re.compile(
    r'^\s*\([^)]*\)\s*$'
    r'|\(falsch'
    r'|\(Plural\)'
    r'|\(TODO'
    r'|Kongruenz|Numerus ohne|überladen|als Option|schlecht gebildet|falsch geschrieben'
    r'|\(seltenes Femininum\)|\(falsch,',
    re.I,
)
KNOWN_CLAIM = re.compile(
    r'schon bekannt|bereits bekannt|schon bekannte|kennst du|hast du schon|wie gehabt|'
    r'schon gelernt|bereits gelernt|wie du weißt|wie du schon|schon als .{0,40}bekannt|'
    r'aus (?:dem )?Thema .{0,40}bekannt|als Sprichwort bekannt', re.I)
PLACEHOLDER_STRICT = re.compile(r'\bTODO\b|\bTBD\b|\bXXX\b')  # all-caps only, not German "todo"


def fold(s: str) -> str:
    s = unicodedata.normalize('NFC', s or '').strip()
    s = re.sub(r'\s+', ' ', s)
    return s

def first_word(s: str) -> str:
    s = fold(s)
    if not s:
        return ''
    return re.split(r'\s+', s, maxsplit=1)[0].lower().rstrip('.,;:¡!¿?')

def es_agr(s: str):
    return ES_AGR.get(first_word(s))

def de_agr(s: str):
    w = first_word(s)
    if w in DE_AGR:
        return DE_AGR[w]
    return None

def es_num(s: str):
    a = es_agr(s)
    return a.split('.')[0] if a else None

def is_placeholder(s: str, role: str) -> bool:
    t = fold(s)
    if not t:
        return True
    if PLACEHOLDER_RE.search(t) or PLACEHOLDER_STRICT.search(t):
        # real answers may carry a short register note: "Mistkerl (vulgär)"
        if role == 'correct' and re.search(r'\(vulgär\)|\(gehoben\)|\(ironisch\)|\(derb\)', t, re.I):
            if not re.search(r'falsch|TODO|Plural|Kongruenz|Numerus|überladen', t, re.I):
                return False
        return True
    return False

def edit_distance(a: str, b: str) -> int:
    a, b = a.lower(), b.lower()
    if a == b:
        return 0
    if abs(len(a) - len(b)) > 3:
        return 99
    dp = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        prev, dp[0] = dp[0], i
        for j, cb in enumerate(b, 1):
            cur = dp[j]
            dp[j] = prev if ca == cb else 1 + min(prev, dp[j], dp[j - 1])
            prev = cur
    return dp[-1]

def is_spelling_variant(a: str, b: str) -> bool:
    a, b = re.sub(r'^\s*(el|la|los|las|un|una|unos|unas)\s+', '', fold(a), flags=re.I), re.sub(r'^\s*(el|la|los|las|un|una|unos|unas)\s+', '', fold(b), flags=re.I)
    a, b = a.lower(), b.lower()
    if a == b or not a or not b:
        return False
    if abs(len(a) - len(b)) > 2:
        return False
    if edit_distance(a, b) <= 2:
        return True
    def norm_spell(x):
        x = x.replace('ll', 'y').replace('rr', 'r')
        return x
    return norm_spell(a) == norm_spell(b)

def lemma_key(s: str, lang: str) -> str:
    t = fold(s).lower()
    if lang == 'es':
        t = re.sub(r'^(el|la|los|las|un|una|unos|unas)\s+', '', t)
    else:
        t = re.sub(r'^(der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines)\s+', '', t)
    t = re.sub(r'[^a-zäöüßáéíóúüñ]', '', t)
    # rough stem: drop common plural / gender endings
    for end in ('innen', 'heiten', 'keiten', 'ungen', 'eiten', 'er', 'en', 'es', 'as', 'os', 's', 'e', 'a', 'o', 'n'):
        if len(t) - len(end) >= 4 and t.endswith(end):
            t = t[:-len(end)]
            break
    return t

def mechanical_inflection(corr: str, dist: str, lang: str) -> bool:
    if is_spelling_variant(corr, dist):
        return False
    ck, dk = lemma_key(corr, lang), lemma_key(dist, lang)
    if ck and ck == dk and fold(corr).lower() != fold(dist).lower():
        return True
    return False

def contains_correct(corr: str, dist: str) -> bool:
    c, d = fold(corr).lower(), fold(dist).lower()
    if not c or not d or c == d or len(c) < 5:
        return False
    if is_spelling_variant(c, d):
        return False
    # article-only difference is not "contains"
    if re.sub(r'^(el|la|los|las|un|una|der|die|das|den|dem)\s+', '', c) == re.sub(r'^(el|la|los|las|un|una|der|die|das|den|dem)\s+', '', d):
        return False
    if c in d and len(d) >= len(c) + 3:
        return True
    return False

def length_outlier(opts: list[str]) -> str | None:
    lens = [len(fold(o)) for o in opts]
    for i, L in enumerate(lens):
        others = lens[:i] + lens[i + 1:]
        if not others:
            continue
        med = sorted(others)[len(others) // 2]
        if L >= max(med + 12, int(1.8 * max(med, 1))) and L >= max(others) + 6:
            return opts[i]
    return None

def german_die_mismatch(corr: str, dist: str) -> bool:
    """der/das/einen X vs die Y is a gender or number giveaway."""
    cw, dw = first_word(corr), first_word(dist)
    if cw in {'der', 'das', 'dem', 'des', 'einen', 'einem'} and dw == 'die':
        return True
    if cw == 'die' and dw in {'der', 'das', 'dem', 'des', 'einen', 'einem'}:
        return True
    if cw == 'das' and dw in {'der', 'eine', 'einer', 'einen'}:
        return True
    if cw in {'eine', 'einer'} and dw in {'der', 'das', 'den', 'einen'}:
        return True
    return False


# --- synonym / paraphrase traps (more than one option would be a valid answer) ---
# Only downtoners/intensifiers are ignored when comparing wording.
# Pronouns, prepositions and articles stay: they often change the meaning
# (mir vs Ihnen, de qué vs por qué, dar la vuelta vs dar una vuelta).
_FILL = {
    'also','gerade','aber','doch','gar','ganz','eben','wohl','etwas','sehr','schon',
    'noch','denn','nun','mal','auch','und','oder',
}
_CONTRAST = {
    'aus','ein','auf','zu','ab','an','weg','wieder','nicht','kein','keine','keinen','nie',
    'no','nunca','si','sí','mal','buen','bueno','buena','bien','mejor','peor','poco','mucho',
    'más','menos','nada','todo','antes','despues','después','siempre','dentro','fuera',
    'ja','wie','mir','uns','mich','dir','ihnen',
}
# known same-meaning pairs (folded, no accents)
_SYN_PAIRS = {
    frozenset({'der strom ist weg', 'der strom ist ausgefallen'}),
    frozenset({'der strom ist weg', 'es gibt einen stromausfall'}),
    frozenset({'der strom ist ausgefallen', 'es gibt einen stromausfall'}),
    frozenset({'se fue la luz', 'se corto la luz'}),
    frozenset({'se fue la luz', 'hay apagon'}),
    frozenset({'schlange stehen', 'anstehen'}),
    frozenset({'hacer fila', 'hacer cola'}),
    frozenset({'derzeit', 'augenblicklich'}),
    frozenset({'derzeit', 'zurzeit'}),
    frozenset({'storen', 'belastigen'}),
    frozenset({'eine runde drehen', 'spazieren gehen'}),
    frozenset({'so gott will', 'so gott es will'}),
}

def _fold_syn(s: str) -> str:
    s = unicodedata.normalize('NFC', (s or '').strip().lower()).replace('ß', 'ss')
    s = unicodedata.normalize('NFD', s)
    s = ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn')
    s = re.sub(r'[¿?¡!,.;:«»"“”„()/+\-\[\]]+', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()

def _syn_tokens(s: str) -> list[str]:
    return [w for w in _fold_syn(s).split() if w not in _FILL and len(w) > 1]

def _has_contrast(a: str, b: str) -> bool:
    sa, sb = set(_fold_syn(a).split()), set(_fold_syn(b).split())
    return bool((sa ^ sb) & _CONTRAST)

def almost_same_wording(a: str, b: str) -> bool:
    """True if a and b are the same answer with only fillers or word order changed."""
    if not a or not b or _has_contrast(a, b):
        return False
    ta, tb = _syn_tokens(a), _syn_tokens(b)
    if not ta or not tb:
        return False
    if ta == tb:
        return True
    sa, sb = set(ta), set(tb)
    if sa <= sb or sb <= sa:
        extra = sa.symmetric_difference(sb)
        soften = {'gerade','also','aber','auch','doch','mal','ganz','gar','eben','wohl','etwas','sehr','schon','noch','denn','nun','es'}
        if extra <= soften:
            return True
    return False

def known_synonym_pair(a: str, b: str) -> bool:
    if _has_contrast(a, b):
        return False
    fa, fb = _fold_syn(a), _fold_syn(b)
    return frozenset({fa, fb}) in _SYN_PAIRS

_NEG = {'nicht', 'kein', 'keine', 'keinen', 'keinem', 'keiner', 'nie', 'niemals',
        'no', 'nunca', 'nada', 'nein'}

def mere_negation(a: str, b: str) -> bool:
    """True if one option is the other with only a negation word added or removed."""
    ta = [t for t in _fold_syn(a).split() if t]
    tb = [t for t in _fold_syn(b).split() if t]
    if not ta or not tb or ta == tb:
        return False
    sa, sb = set(ta), set(tb)
    extra = sa.symmetric_difference(sb)
    shared = sa & sb
    return bool(extra) and extra <= _NEG and shared == (sa - _NEG) and shared == (sb - _NEG)

def issues_for_side(card, side, opts, kind):
    found = []
    roles = ('correct', 'near', 'wrong', 'wrong2')
    vals = [fold(opts.get(r, '') or '') for r in roles]
    lang = 'de' if side == 'es_de' else 'es'
    for r, v in zip(roles, vals):
        if is_placeholder(v, r):
            found.append(f'placeholder {r}={v!r}')
    lows = [v.lower() for v in vals]
    if any(vals) and len(set(lows)) < 4:
        found.append(f'duplicate options: {vals}')
    corr = vals[0]
    for r, v in zip(roles[1:], vals[1:]):
        if v and corr and same_pronunciation(corr, v) and lows[0] != v.lower():
            found.append(f'sound-identical accent {r}={v!r} vs correct {corr!r}')
    if kind == 'konjugation':
        return found  # other-person / other-tense traps are wanted
    ca = es_agr(corr) if lang == 'es' else de_agr(corr)
    cn = es_num(corr) if lang == 'es' else None
    for r, v in zip(roles[1:], vals[1:]):
        if not v:
            continue
        if lang == 'es':
            a = es_agr(v)
            if ca and a and a != ca:
                found.append(f'agreement {r}={v!r} vs correct {corr!r} ({a} vs {ca})')
            n = es_num(v)
            if cn and n and n != cn:
                found.append(f'number {r}={v!r} vs correct {corr!r}')
        else:
            a = de_agr(v)
            if ca and a and a != ca:
                found.append(f'agreement {r}={v!r} vs correct {corr!r} ({a} vs {ca})')
            if is_short_np(corr) and is_short_np(v) and german_die_mismatch(corr, v):
                found.append(f'agreement {r}={v!r} vs correct {corr!r} (der/die/das)')
        if contains_correct(corr, v):
            found.append(f'substring {r}={v!r} contains correct {corr!r}')
        if mechanical_inflection(corr, v, lang):
            found.append(f'inflection {r}={v!r} of correct {corr!r}')
    lo = length_outlier(vals)
    if lo:
        found.append(f'length outlier {lo!r} in {vals}')
    for r, v in zip(roles[1:], vals[1:]):
        if not v or not corr:
            continue
        if almost_same_wording(corr, v):
            found.append(f'synonym/paraphrase {r}={v!r} of correct {corr!r}')
        elif known_synonym_pair(corr, v):
            found.append(f'synonym pair {r}={v!r} of correct {corr!r}')
        elif mere_negation(corr, v):
            found.append(f'mere negation {r}={v!r} of correct {corr!r}')
    return found

def load_cards():
    cards = []
    for p in sorted(PACKS.glob('*.json')):
        data = json.loads(p.read_text())
        for c in data.get('cards') or []:
            if c.get('kind') == 'synonym': continue   # v1.12.16: checked in synonym.test.mjs (tiles, not 4 options)
            c['_pack'] = p.name
            cards.append(c)
    return cards



# ---------------------------------------------------------------------------
# v1.12.6: every option must fit the SAME gap and share the SAME form.
#  - de_es: the Spanish option is inserted into the Spanish gap sentence. The correct
#    option is exactly the marked text, so the slot form (article or none, case, ...)
#    is defined by the correct option; all traps must match it AND fit the words
#    around the gap (no doubled article/preposition/pronoun, gender and number agree).
#  - es_de: the German options are shown as one set, so they share article state,
#    capitalisation class, final punctuation and reflexive 'sich'.
# ---------------------------------------------------------------------------
_ES_ART = re.compile(r'^(el|la|los|las|un|una|unos|unas)\s+\S', re.I)
_DE_ART_W = {'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines', 'mein', 'meine', 'meinen',
             'meinem', 'meiner', 'dein', 'deine', 'deinen', 'deinem', 'deiner', 'sein', 'seine', 'seinen', 'seinem', 'seiner',
             'ihr', 'ihre', 'ihren', 'ihrem', 'ihrer', 'unser', 'unsere'}   # 'kein*' = negation, not counted

class _DeArt:
    """Article/possessive + (adjective) + capitalised noun; 'das heisst', 'ein bisschen' do not count."""
    @staticmethod
    def match(o):
        w = re.findall(r"[^\s]+", o or '')
        if len(w) >= 2 and w[0].lower() in _DE_ART_W and (w[1][:1].isupper() or (len(w) >= 3 and w[2][:1].isupper())):
            return True
        return None
_DE_ART = _DeArt
_ES_ARTW = {'el': 'm', 'un': 'm', 'la': 'f', 'una': 'f', 'los': 'pm', 'unos': 'pm', 'las': 'pf', 'unas': 'pf'}
_ES_LEFT = {
    'm': {'el', 'un', 'este', 'ese', 'aquel', 'otro', 'ningún', 'algún', 'todo', 'mucho', 'poco', 'tanto', 'cada'},
    'f': {'la', 'una', 'esta', 'esa', 'aquella', 'otra', 'ninguna', 'alguna', 'toda', 'mucha', 'poca', 'tanta'},
    'pm': {'los', 'unos', 'estos', 'esos', 'aquellos', 'otros', 'varios', 'muchos', 'pocos', 'todos', 'tantos', 'nuestros'},
    'pf': {'las', 'unas', 'estas', 'esas', 'aquellas', 'otras', 'varias', 'muchas', 'pocas', 'todas', 'tantas', 'nuestras'},
    'p': {'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'mis', 'tus', 'sus'},
    's': {'mi', 'tu', 'su', 'nuestro', 'nuestra'},
}
_ES_DET_ANY = set().union(*_ES_LEFT.values()) | {'cada'}
_ES_PREP = {'a', 'de', 'en', 'con', 'por', 'para', 'sin', 'sobre', 'hasta', 'desde', 'entre', 'hacia', 'según', 'ante', 'bajo', 'tras'}
_ES_SING_S = {'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'tos', 'mes', 'crisis', 'análisis', 'gas', 'país', 'compás',
              'dios', 'virus', 'paraguas', 'cumpleaños', 'sacacorchos', 'abrelatas', 'lavaplatos', 'parabrisas', 'autobús',
              'microbús', 'bus', 'pasadizo', 'jamás', 'más', 'menos', 'ciempiés', 'tos', 'atlas', 'brindis', 'paréntesis',
              'colibrís', 'rascacielos', 'dosis', 'tesis', 'síntesis', 'oasis', 'pus', 'rapidez'}
_ES_FEM_EXC = {'mano', 'foto', 'moto', 'radio', 'tribu', 'miel', 'sal', 'flor', 'leche', 'noche', 'sed', 'luz', 'cruz',
               'raíz', 'nariz', 'voz', 'paz', 'vez', 'piel', 'sangre', 'carne', 'gente', 'ley', 'fe', 'clase', 'llave',
               'calle', 'parte', 'torre', 'fuente', 'cumbre', 'serpiente', 'frente_f', 'tarde', 'nube', 'muerte',
               'suerte', 'fiebre', 'lumbre', 'masa', 'mente', 'cárcel', 'sartén', 'pared', 'red', 'sal', 'tos',
               'imagen', 'orden_f', 'razón', 'canción', 'lección', 'oración', 'nación', 'habitación', 'estación',
               'sesión', 'misión', 'visión', 'estufa', 'mesa', 'gripe', 'libra', 'ala', 'agua', 'águila', 'hambre',
               'hacha', 'arma', 'alma', 'área', 'aula', 'ave', 'azúcar_m'}
_ES_MASC_EXC = {'día', 'mapa', 'problema', 'sistema', 'tema', 'idioma', 'programa', 'clima', 'drama', 'poema', 'planeta',
                'cometa', 'colega', 'dilema', 'diploma', 'fantasma', 'pijama', 'esquema', 'trauma', 'lema', 'síntoma',
                'aroma', 'estigma', 'panorama', 'ayote', 'tomate', 'cacahuate', 'aguacate', 'chile', 'café', 'pie',
                'lápiz', 'maíz', 'avión', 'camión', 'sillón', 'jabón', 'balcón', 'colchón', 'cajón', 'pulmón', 'corazón',
                'azúcar', 'pulso', 'garrobo', 'colibrí', 'análisis', 'cantón', 'colón', 'tambor', 'tambo', 'pasaje',
                'paisaje', 'pasillo', 'puente', 'pasto', 'pueblo', 'mantel', 'papel', 'árbol', 'hotel', 'cartel',
                'cuchillo', 'sol', 'sofá', 'maní', 'alcohol', 'tapón', 'ladrón', 'ratón', 'mes', 'lunes', 'martes',
                'viernes', 'jueves', 'miércoles', 'paraguas', 'aguacero', 'vuelto', 'cinturón', 'cordón', 'botón',
                'rincón', 'cerrojo', 'ojo', 'foco', 'bombillo', 'candado', 'boleto', 'tiquete', 'ticket'}

def _toks(s: str):
    return re.findall(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+", s or '')

def es_noun_gender(word: str, lex: dict):
    w = (word or '').lower()
    if w in lex:
        return lex[w]
    if w in _ES_FEM_EXC:
        return 'f'
    if w in _ES_MASC_EXC:
        return 'm'
    if re.search(r'(ción|sión|dad|tad|tud|umbre|itis|ez|eza|ie)$', w):
        return 'f'
    if re.search(r'(aje|án|or|ambre|ma)$', w) and not w.endswith('ora'):
        return 'm'
    if w.endswith('a'):
        return 'f'
    if w.endswith('o'):
        return 'm'
    return None

def es_noun_number(word: str):
    w = (word or '').lower()
    if w in _ES_SING_S:
        return 's'
    return 'p' if w.endswith('s') and len(w) > 3 else 's'

def build_es_lexicon(cards):
    """Noun -> 'm'/'f' learned from every ES option or term that carries an article."""
    lex = {}
    try:
        lex.update(json.loads((ROOT / 'tools' / 'tests' / 'es_gender.json').read_text()))
    except Exception:
        pass
    def see(x):
        x = fold(x or '')
        m = re.match(r'^(el|la|un|una)\s+([a-záéíóúüñ]+)$', x, re.I)
        if m:
            lex.setdefault(m.group(2).lower(), 'm' if m.group(1).lower() in ('el', 'un') else 'f')
    for c in cards:
        see(c.get('term'))
        o = (c.get('mc') or {}).get('de_es')
        if isinstance(o, dict):
            for r in ('correct', 'near', 'wrong', 'wrong2'):
                see(o.get(r))
    return lex

def _is_np(opt: str) -> bool:
    """Short bare noun phrase (1-3 words, no finite verb markers, no punctuation)."""
    t = fold(opt)
    if re.search(r'[¿?¡!,;:]', t):
        return False
    ws = _toks(t)
    if not ws or len(ws) > 3:
        return False
    if len(ws) > 1 and ws[1].lower() in {'de', 'a', 'en', 'con', 'por', 'para', 'sin', 'se'}:
        return len(ws) <= 3
    return True

def gap_context(sent: str):
    """(left_text, right_text, n_spans) around the first marked span."""
    m = re.search(r'\[\[(.+?)\]\]', sent or '')
    if not m:
        return '', '', 0
    return sent[:m.start()], sent[m.end():], len(re.findall(r'\[\[(.+?)\]\]', sent))

def _case_class(opt: str) -> str:
    t = fold(opt).lstrip('¿¡„“"(')
    return 'U' if t[:1].isupper() else 'l'

def _end_punct(opt: str) -> str:
    t = fold(opt)
    m = re.search(r'([.!?…]+)$', t)
    return m.group(1)[-1] if m else ''

_VERB_END = ('ó', 'aron', 'ieron', 'ió', 'amos', 'ando', 'iendo')
_VERB_W = {'es', 'está', 'hay', 'va', 'fue', 'era', 'tiene', 'tengo', 'soy', 'estoy', 'voy', 'dijo', 'dice', 'son', 'están',
           'no', 'ya', 'se', 'me', 'te', 'lo', 'le', 'nos', 'sale', 'pasa', 'viene', 'quedó'}
_ES_ADJ = {'gruesa', 'grueso', 'nueva', 'nuevo', 'tranquila', 'tranquilo', 'mediana', 'mediano', 'grande', 'azul', 'honda',
           'hondo', 'larga', 'largo', 'corta', 'corto', 'fuerte', 'leve', 'fresca', 'fresco', 'viejo', 'vieja', 'rojo', 'roja',
           'pesado', 'pesada', 'caliente', 'frío', 'fría', 'enorme', 'pequeño', 'pequeña', 'delgada', 'delgado', 'fina', 'fino'}

def _np_like(opt: str) -> bool:
    """A bare (or articled) noun phrase, not a verb phrase or a clause."""
    t = fold(opt)
    if re.search(r'[¿?¡!,;:]', t):
        return False
    w = _toks(t)
    if not w or len(w) > 3:
        return False
    if any(x.lower().endswith(_VERB_END) for x in w):
        return False
    if any(x.lower() in _VERB_W for x in w[1:]):
        return False
    if w[0].lower() in ('se', 'me', 'te', 'nos', 'no', 'ya', 'hay', 'es', 'está'):
        return False
    return True

def _odd_one_out(feats, names):
    """Names of options whose feature value no other option shares (feats: list of 4 hashables)."""
    out = []
    for i, f in enumerate(feats):
        if f is None:
            continue
        others = [g for j, g in enumerate(feats) if j != i and g is not None]
        if len(others) >= 2 and all(g != f for g in others):
            out.append(names[i])
    return out

_NAMES = ('correct', 'near', 'wrong', 'wrong2')

_ES_COPULA = {'muy','bien','súper','super','tan','está','es','estaba','estás','eres','son','están','sea','ser','estuvo','estar','demasiado'}
def adj_agreement_es(card, opts, lex):
    """v1.12.6: a single-word adjectival option next to a noun / copula must agree in gender and number
    with that noun and with its sibling options (no 'una sonrisa chueco')."""
    found = []
    sent = (card.get('anchor') or {}).get('es', '')
    left, right, nsp = gap_context(sent)
    if not nsp:
        return found
    def ge(w):
        w = fold(w).lower().strip('¿?¡!.,… ')
        if ' ' in w or not w:
            return None
        m = re.search(r'([oa])(s?)$', w)
        return (m.group(1), m.group(2)) if m else None
    gs = [ge(o) for o in opts]
    if gs[0] is None:
        return found
    lt = _toks(left)
    l1 = lt[-1].lower() if lt else ''
    if re.search(r'[.!?…:,;]\s*[\"”»–—-]*\s*$', left.strip()):
        l1 = ''
    if l1 in lex:
        want = 'o' if lex[l1] == 'm' else 'a'
        if gs[0][0] == want:
            for o, g in zip(opts[1:], gs[1:]):
                if g is not None and g != gs[0] and ge(o)[0] != want and fold(o).lower() not in lex:
                    found.append(f"adjective agreement: '{o}' vs noun '{l1}' ({lex[l1]})")
    elif l1 in _ES_COPULA and not re.search(r'(i\u0301?sta|ísta|e)$', fold(opts[0]).lower()):
        for o, g in zip(opts[1:], gs[1:]):
            w = fold(o).lower()
            if g is not None and g != gs[0] and w not in lex and not re.search(r'(ista|ísta|ma)$', w):
                found.append(f"adjective agreement: '{o}' differs in gender/number from correct '{opts[0]}' after '{l1}'")
    return found

def gap_issues_es(card, opts, lex):
    """Spanish gap fit for de_es. opts = [correct, near, wrong, wrong2]."""
    found = []
    sent = (card.get('anchor') or {}).get('es', '')
    left, right, nsp = gap_context(sent)
    if not nsp:
        return found
    opts = [fold(o) for o in opts]
    lt, rt = _toks(left), _toks(right)
    l1 = lt[-1].lower() if lt else ''
    if re.search(r'[.!?…:,;]\s*[\"”»–—-]*\s*$', left.strip()):
        l1 = ''   # the gap opens a new sentence/turn
    r1 = rt[0].lower() if rt else ''
    # 1) same form: article state must be identical for all noun phrases
    nps = [_np_like(o) for o in opts]
    if all(nps):
        arts = [bool(_ES_ART.match(o)) for o in opts]
        if len(set(arts)) > 1:
            found.append(f'article form: options mix article and no article {opts}')
    # 2) odd-one-out surface giveaways (capital, final punctuation, reflexive/clitic start)
    for label, feats in (
        ('capitalisation', [(_case_class(o) if not o.lower().startswith('dios') else None) for o in opts]),
        ('final punctuation', [_end_punct(o) for o in opts]),
        ('parenthetical', ['(' in o for o in opts]),
        ('reflexive/clitic start', [fold(o).split()[0].lower() in ('se', 'me', 'te', 'nos') if not _np_like(o) else None for o in opts]),
    ):
        for who in _odd_one_out(feats, _NAMES):
            if label.startswith('reflexive') and who != 'correct':
                continue   # a lone reflexive trap only removes itself; a lone reflexive ANSWER gives it away
            found.append(f'{label}: {who}={opts[_NAMES.index(who)]!r} stands out in {opts}')
    # 3) boundary and agreement, for every option (the correct one included)
    for role, o in zip(_NAMES, opts):
        ow = _toks(o)
        if not ow:
            continue
        f0, fl = ow[0].lower(), ow[-1].lower()
        who = f'{role}={o!r}'
        if l1 and f0 == l1 and f0 not in {'no', 'que', 'ya', 'muy', 'más'}:
            found.append(f'doubled word at left gap edge: {l1!r} + {who}')
        if r1 and fl == r1 and fl not in {'no', 'que', 'ya', 'muy', 'más'}:
            found.append(f'doubled word at right gap edge: {who} + {r1!r}')
        if l1 in _ES_DET_ANY and _ES_ART.match(o) and l1 not in {'todo', 'toda', 'todos', 'todas', 'poco', 'mucho', 'mucha', 'otro', 'otra', 'otros', 'otras', 'tanto', 'tanta', 'cada'}:
            found.append(f'article after determiner {l1!r}: {who}')
        if l1 in {'tanto', 'tanta', 'tantos', 'tantas'} and _ES_ART.match(o):
            found.append(f'article after {l1!r}: {who}')
        if l1 in {'a', 'de'} and f0 == 'el':
            found.append(f'a el / de el (needs al/del): {who}')
        if l1 in _ES_PREP and f0 in _ES_PREP:
            found.append(f'preposition after preposition {l1!r}: {who}')
        if not _np_like(o):
            continue
        # number and gender of the head noun against the determiner before the gap
        art = _ES_ART.match(o)
        body = o[art.end():] if art else o
        bw = _toks(body)
        if not bw:
            continue
        if len(bw) >= 3 and bw[1].lower() in {'de', 'a', 'en', 'con', 'por', 'para', 'sin'}:
            head = bw[0].lower()
        elif len(bw) == 2:
            head = bw[0].lower()           # noun + adjective
        else:
            head = bw[-1].lower()
        g = es_noun_gender(head, lex) if (head in lex or head in _ES_FEM_EXC or head in _ES_MASC_EXC or re.search(r'(ción|sión|dad|tad|tud|umbre|aje|ambre)$', head)) else None
        n = es_noun_number(head)
        if art:
            g = {'el': 'm', 'un': 'm', 'la': 'f', 'una': 'f', 'los': 'm', 'unos': 'm', 'las': 'f', 'unas': 'f'}[art.group(1).lower()]
            n = 'p' if art.group(1).lower() in ('los', 'las', 'unos', 'unas') else 's'
        need_g = need_n = None
        for k, ws in _ES_LEFT.items():
            if l1 in ws:
                if k in ('m', 'f'):
                    need_g, need_n = k, 's'
                elif k in ('pm', 'pf'):
                    need_g, need_n = k[1], 'p'
                elif k == 'p':
                    need_n = 'p'
                elif k == 's':
                    need_n = 's'
        if need_n and n and n != need_n and head not in {'chirís'}:
            found.append(f'number vs {l1!r}: {who}')
        if need_g and g and g != need_g:
            found.append(f'gender vs {l1!r}: {who}')
        if r1 in _ES_ADJ and g:
            if (r1.endswith(('a', 'as')) and g == 'm') or (r1.endswith(('o', 'os')) and g == 'f'):
                found.append(f'gender vs following {r1!r}: {who}')
    return found

# v1.12.12: German colloquial / regional synonyms. A trap that a native German speaker would accept
# in the same sentence (Schädel = Kopf, Matsch = Schlamm ...) is flagged unless the card accepts it (OK:).
_DE_SYN_GROUPS = [
    {'kopf', 'schädel', 'birne', 'rübe'},
    {'schlamm', 'matsch', 'morast'},
    {'schwanz', 'rute'},
    {'socken', 'strümpfe'},
    {'bauch', 'magen', 'wanst'},
    {'kumpel', 'freund', 'kamerad'},
    {'auto', 'karre', 'wagen'},
    {'kriegen', 'bekommen'},
    {'gucken', 'kucken', 'schauen'},
    {'quatschen', 'plaudern', 'schwätzen'},
    {'geld', 'kohle', 'knete'},
    {'klamotten', 'kleidung'},
    {'handy', 'telefon'},
    {'mädchen', 'mädel'},
    {'junge', 'bub'},
    {'brötchen', 'semmel'},
    {'kartoffel', 'erdapfel'},
    {'sahne', 'rahm'},
    {'metzger', 'fleischer'},
    {'fegen', 'kehren'},
    {'klo', 'toilette'},
    {'pennen', 'schlafen'},
    {'kapieren', 'verstehen'},
    {'super', 'toll', 'klasse', 'spitze'},
    {'hund', 'köter'},
    {'klatsch', 'tratsch'},
]

def _de_words(s):
    return set(re.findall(r'[a-zäöüß]+', (s or '').lower()))

def de_synonym_traps(opts, accept):
    """opts = [correct, near, wrong, wrong2]; returns messages for traps that are German synonyms of the correct option."""
    found = []
    corr = _de_words(opts[0])
    acc = {fold(a).lower() for a in (accept or [])}
    for r, v in zip(('near', 'wrong', 'wrong2'), opts[1:]):
        if not v or fold(v).lower() in acc:
            continue
        vw = _de_words(v)
        for g in _DE_SYN_GROUPS:
            if (corr & g) and (vw & g) and not ((corr & g) & (vw & g)):
                found.append(f'German synonym {r}={v!r} of correct {opts[0]!r}')
                break
    return found

def gap_issues_de(card, opts):
    """Form consistency of the German option set (es_de)."""
    found = []
    opts = [fold(o) for o in opts]
    short = all(len(o.split()) <= 3 and not re.search(r'[!?,]', o) for o in opts)
    if short:
        arts = [bool(_DE_ART.match(o)) for o in opts]
        if len(set(arts)) > 1:
            found.append(f'article form: options mix article and no article {opts}')
        firsts = [o.split()[0].lower() for o in opts]
        obl = {'den', 'dem', 'einen', 'einem'}
        nom = {'der'}
        if any(f in obl for f in firsts) and any(f in nom for f in firsts) and all(arts):
            found.append(f'case form: options mix nominative and oblique articles {opts}')
    for label, feats in (
        ('capitalisation', [None if _DE_ART.match(o) else _case_class(o) for o in opts]),
        ('final punctuation', [_end_punct(o) for o in opts]),
        ('parenthetical', ['(' in o for o in opts]),
        ('reflexive sich', [bool(re.search(r'\bsich\b', o)) for o in opts]),
    ):
        for who in _odd_one_out(feats, _NAMES):
            if label.startswith('reflexive') and who != 'correct':
                continue
            found.append(f'{label}: {who}={opts[_NAMES.index(who)]!r} stands out in {opts}')
    return found

# --- v1.10: form match, no Spanish loans as German distractors, no unrelated lemmas in notes ---
SENT_RE = re.compile(
    r'^(Wir|Ich|Er|Sie|Es|Man)\b.*(ist|sind|hat|haben|wird|feiern|feiert|machen|kommt|gehen|muss|kann)\b'
    r'|^(Festejamos|Hay que|Vamos|Tengo|Está)\b'
    r'|\b(wir|ich|er|sie|es|man)\b.+\b(ist|sind|hat|haben|feiern|machen)\b',
    re.I,
)
def is_clause(s: str) -> bool:
    t = fold(s)
    if SENT_RE.search(t):
        return True
    if t.endswith('.') and len(t.split()) >= 4:
        return True
    return False

# clearly Spanish words that are not also everyday German
SPANISH_LOAN = {
    'posada','posadas','compadre','comadre','compadres','comadres','bautizo','padrino','madrina',
    'ahijado','ahijada','suegro','suegra','yerno','nuera','cuñado','cunado','cumpleaños','cumpleanos',
    'chero','chera','cherada','cipote','chivo','pisto','pupusa','pupusas','horchata','guacal',
    'cadejo','siguanaba','cipitío','cipitio','jocote','jocotes','torogoz','curtido','riguas','rigua',
    'loroco','piñata','pinata','parranda','chamba','maje','bolo','chele','chela',
}

def looks_spanish_loan(opt: str) -> bool:
    words = [w.lower() for w in re.findall(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+", opt or '')]
    return any(w in SPANISH_LOAN for w in words)

def is_short_np(s: str) -> bool:
    t = fold(s)
    if is_clause(t):
        return False
    words = t.split()
    # a finite verb means this is a clause, not a noun phrase (der Strom ist weg)
    if any(w.lower() in {'ist','sind','war','waren','hat','haben','wird','werden','geht','gehen','kam','kommt','liegt','steht'} for w in words):
        return False
    # Only article + noun (the suegro case). Longer phrases and verb phrases
    # may freely mix der/die/das ("die Lampe ist kaputt gegangen").
    if re.match(r'^(el|la|los|las|un|una|der|die|das|den|dem|des|ein|eine|einen|mein|meine|mi)\b', t) and len(words) <= 2:
        return True
    return len(words) == 1

def form_mismatch(corr: str, dist: str) -> bool:
    # only a clear word/NP versus a full clause (Lernerin: "ein Wort oben, unten ein Satz")
    if len(corr.split()) == len(dist.split()) == 1:
        return False
    return (is_clause(corr) and is_short_np(dist)) or (is_short_np(corr) and is_clause(dist))

# note lemmas "x = gloss" that are neither in the sentences/term nor a contrast/related form
_PREF = ('des','in','im','en','em','re','pre','con','com','sub','entre','ante','contra','sin')
_SUF = ('mente','ciones','ción','sión','idades','idad','ando','iendo','ados','adas','ado','ada','ido','ida','arse','erse','irse','ar','er','ir','os','as','es','s')
def _stem(w: str) -> str:
    w = re.sub(r'^(el|la|los|las|un|una|lo|al|del|mi|tu|su)\s+', '', (w or '').lower().strip())
    for p in _PREF:
        if w.startswith(p) and len(w) > len(p) + 3:
            w = w[len(p):]; break
    for s in _SUF:
        if len(w) > len(s) + 3 and w.endswith(s):
            w = w[:-len(s)]; break
    return w

def _related(a: str, b: str) -> bool:
    sa, sb = _stem(a), _stem(b)
    if not sa or not sb:
        return False
    if sa == sb or sa.startswith(sb) or sb.startswith(sa):
        return True
    if len(sa) >= 5 and len(sb) >= 5 and sa[:5] == sb[:5]:
        return True
    return False

NOTE_LEMMA = re.compile(
    r'(?i)\b((?:el|la|los|las|un|una|lo|al|del)\s+)?([a-záéíóúüñ]{3,}(?:\s+[a-záéíóúüñ]+){0,3})\s*='
)
NOTE_CONTRAST = re.compile(
    r'nicht verwechseln|im Gegensatz|Gegensatz|anders als|nicht dasselbe|vgl\.|\bvs\.|Gegenstück|nicht „',
    re.I,
)

def _edit_dist(a: str, b: str) -> int:
    if abs(len(a) - len(b)) > 2:
        return 99
    prev = list(range(len(a) + 1))
    for j, cy in enumerate(b, 1):
        cur = [j]
        for i, cx in enumerate(a, 1):
            cur.append(prev[i - 1] if cx == cy else 1 + min(prev[i - 1], prev[i], cur[-1]))
        prev = cur
    return prev[-1]

def _overlap(a: str, b: str) -> bool:
    """True if a and b look related (same family, look-alike, or shared stem chunk)."""
    a = re.sub(r'^(el|la|los|las|un|una|lo|al|del|mi)\s+', '', (a or '').lower())
    b = re.sub(r'^(el|la|los|las|un|una|lo|al|del|mi)\s+', '', (b or '').lower())
    if not a or not b:
        return False
    if a in b or b in a:
        return True
    if len(a) >= 4 and len(b) >= 4 and a[:4] == b[:4]:
        return True
    if min(len(a), len(b)) >= 4 and _edit_dist(a, b) <= 2:
        return True
    # any shared 3-letter chunk (zope / zopilote, mecate / metate)
    chunks = {a[i:i+3] for i in range(0, max(0, len(a) - 2)) if a[i:i+3].isalpha()}
    if any(b.find(ch) >= 0 for ch in chunks if len(ch) == 3):
        return True
    return False

def note_unrelated_lemmas(term: str, meaning: str, sentences: str, note: str):
    """Spanish 'x = …' glosses that are not in the card and not a contrast/look-alike of the target."""
    if not note:
        return []
    blob = ' '.join([term or '', meaning or '', sentences or '']).lower()
    found = []
    for m in NOTE_LEMMA.finditer(note):
        word = ((m.group(1) or '') + m.group(2)).strip()
        toks = re.findall(r'[a-záéíóúüñ]{4,}', word.lower())
        if any(tok in blob for tok in toks):
            continue
        if _related(word, term) or _related(word, meaning) or _overlap(word, term) or _overlap(word, meaning):
            continue
        i = m.start()
        window = note[max(0, i-48):i+80]
        if NOTE_CONTRAST.search(window):
            continue
        if re.search(r'(?i)subjuntivo|indikativ|gerundium|infinitiv|imperativ|imperfecto|indefinido|person', word):
            continue
        if re.search(r'[äöüß]', word):
            continue
        if re.search(r'(?i)^(allein|oder|und|auch|nicht|wenn|beim|für|aus|nach|person)$', word.strip()):
            continue
        # only flag clearly extra glosses (long enough Spanish lemmas)
        core = re.sub(r'^(el|la|los|las|un|una)\s+', '', word.lower())
        if len(core) < 6:
            continue
        found.append(word)
    return found

def load_source_cards():
    src = ROOT / 'tools' / 'src'
    out = []
    for f in sorted(src.glob('*.txt')):
        parts = re.split(r'(?=@ )', f.read_text())
        for card in parts[1:]:
            hm = re.match(r'@ ([^|\n]+)\|?([^\n]*)', card)
            term = hm.group(1).strip() if hm else ''
            meaning = hm.group(2).strip() if hm else ''
            nm = re.search(r'^N: (.*)$', card, re.M)
            sents = ' '.join(re.findall(r'^S: (.*)$', card, re.M))
            out.append({'file': f.name, 'term': term, 'meaning': meaning,
                        'note': nm.group(1) if nm else '', 'sents': sents, 'raw': card})
    return out

def main():
    if not PACKS.exists():
        print('FAIL no data/packs directory', file=sys.stderr)
        return 1
    cards = load_cards()
    if not cards:
        print('FAIL no cards in data/packs', file=sys.stderr)
        return 1
    problems = []
    for c in cards:
        mc = c.get('mc') or {}
        kind = c.get('kind') or ('konjugation' if c.get('verb') else 'vokabel')
        for side in ('es_de', 'de_es'):
            o = mc.get(side)
            if not isinstance(o, dict):
                continue
            for msg in issues_for_side(c, side, o, kind):
                # v1.12.8: clitic-pronoun cards (theme "pronomen") are deliberately built from lo/la/los/las,
                # le/les/se lo and word-order traps; noun agreement and "same words" heuristics do not apply.
                if side == 'de_es' and 'pronomen' in (c.get('themes') or []) and msg.startswith(('agreement', 'number', 'synonym/paraphrase')):
                    continue
                # v1.12.21: the Modo packs "Objektpronomen" / "Usted: le" are clitic cards too – the pronoun's gender and
                # number (la/las/lo/los, le/les) are the intended traps, so noun-agreement heuristics do not apply.
                if side == 'de_es' and c.get('modo') in ('pronomen', 'ustedle') and msg.startswith(('agreement', 'number', 'inflection')):
                    continue
                # v1.12.11: a card with accepted extras (mc.de_es.accept) deliberately mixes standard and colloquial
                # forms of different shape; those pairs are declared, so shape/synonym heuristics do not apply.
                if side == 'de_es' and o.get('accept') and msg.startswith(('form', 'synonym/paraphrase', 'agreement', 'number', 'length outlier', 'substring')):
                    continue
                # v1.12.13: Sprichwörter – options are whole German meanings/sayings of naturally different length,
                # not gap fillers; the proverb itself is fully highlighted, so length is no giveaway.
                if side == 'es_de' and 'refranes' in (c.get('themes') or []) and msg.startswith('length outlier'):
                    continue
                problems.append(f"{c.get('id')} {side}: {msg}")
    # v1.12.6: every option must FIT the gap sentence and share one form (see gap_issues_es / gap_issues_de)
    lex = build_es_lexicon(cards)
    for c in cards:
        mc = c.get('mc') or {}
        kon = (c.get('kind') == 'konjugation') or bool(c.get('verb'))
        o = mc.get('de_es')
        if isinstance(o, dict):
            opts = [o.get(k) or '' for k in ('correct', 'near', 'wrong', 'wrong2')]
            clitic = 'pronomen' in (c.get('themes') or []) or c.get('modo') in ('pronomen', 'ustedle')
            for msg in (gap_issues_es(c, opts, lex) + ([] if (kon or clitic) else adj_agreement_es(c, opts, lex))):
                if c.get('modo') in ('pronomen', 'ustedle') and msg.startswith('article form'):
                    continue   # v1.12.21: lo/la/los/las/le/les are pronouns here, not articles
                if kon and not msg.startswith(('doubled word', 'preposition after')):
                    continue
                if o.get('accept') and msg.startswith(('form', 'agreement', 'number')):
                    continue
                problems.append(f"{c.get('id')} de_es: gap fit: {msg}")
        o = mc.get('es_de')
        if isinstance(o, dict) and not kon:
            opts = [o.get(k) or '' for k in ('correct', 'near', 'wrong', 'wrong2')]
            for msg in gap_issues_de(c, opts):
                problems.append(f"{c.get('id')} es_de: form: {msg}")
            for msg in de_synonym_traps(opts, o.get('accept')):
                problems.append(f"{c.get('id')} es_de: {msg}")
        # every sentence of the card (anchor + alts) must stay grammatical with the marked text in place
        for s_ in [c.get('anchor') or {}] + list(c.get('alts') or []):
            es = s_.get('es') or ''
            if re.search(r'\b(a|de) \[\[(el)\b', es, re.I):
                problems.append(f"{c.get('id')} sentence: 'a el / de el' needs al / del: {es!r}")
            if re.search(r'\b(un|una|este|esta|ese|esa|aquel|aquella|mi|mis|tu|tus|su|sus|nuestro|nuestra|tanto|tanta)\s+\[\[(el|la|los|las|un|una)\s', es, re.I):
                problems.append(f"{c.get('id')} sentence: determiner doubled with an article inside the gap: {es!r}")
            flat = re.sub(r'\[\[|\]\]', '', es)
            m = re.search(r'\b([A-Za-záéíóúñÁÉÍÓÚÑ]{3,})\s+\1\b', flat, re.I)
            if m and m.group(1).lower() not in {'que', 'bien', 'muy', 'poco', 'nada'}:
                problems.append(f"{c.get('id')} sentence: doubled word {m.group(0)!r}: {es!r}")
            mm = re.search(r'\[\[', es)
            if mm:
                lft = es[:mm.start()].rstrip('¿¡„“"–—- ')
                first = es[mm.end():mm.end() + 1]
                if (lft == '' or lft[-1] in '.!?…') and first.isalpha() and first.islower():
                    problems.append(f"{c.get('id')} sentence: marked span starts a sentence but is lower-case: {es!r}")
            if re.search(r'\[\[[^\]]*\(', es):
                problems.append(f"{c.get('id')} sentence: parenthetical inside a marked Spanish span: {es!r}")

    # notes must not claim what the learner already knows (the app cannot know that)
    for c in cards:
        txt = ' '.join(str(c.get(k) or '') for k in ('note', 'meaning'))
        m = KNOWN_CLAIM.search(txt)
        if m:
            problems.append(f"{c.get('id')} note: claims prior knowledge {m.group(0)!r}")
    # form: a clause vs a single word/NP
    for c in cards:
        if (c.get('kind') == 'konjugation') or c.get('verb'):
            continue
        mc = c.get('mc') or {}
        for side in ('es_de', 'de_es'):
            o = mc.get(side)
            if not isinstance(o, dict):
                continue
            corr = o.get('correct') or ''
            for r in ('near', 'wrong', 'wrong2'):
                v = o.get(r) or ''
                refs = [corr] + (o.get('accept') or [])  # v1.12.11: declared accepted forms are valid shape references
                if v and all(form_mismatch(x, v) for x in refs):
                    problems.append(f"{c.get('id')} {side}: form mismatch {r}={v!r} vs correct {corr!r}")
                if side == 'es_de' and v and looks_spanish_loan(v) and not looks_spanish_loan(corr):
                    problems.append(f"{c.get('id')} {side}: spanish loan in German distractor {r}={v!r}")

    # Notes: Spanish "x = …" that appear neither in the card nor as a
    # contrast/look-alike of the target. Honest notes often gloss related
    # vocabulary (la estufa on el horno), so this is not a test failure.
    # True leaks (a foreign term plus its gloss from another card, like
    # convaleciente/apuro on el compadre) are still caught when the lemma
    # has no overlap with the target and is unused in the sentences — those
    # should be removed in the source. Helper: note_unrelated_lemmas().

    # tomar also means "to order" (especially drinks). It must never be a wrong option for pedir.
    TOMAR = {'tomar', 'tomo', 'tomas', 'toma', 'tomamos', 'toman', 'tomé', 'tomó', 'tomaste',
             'tomaron', 'tomaré', 'tomarás', 'tomará', 'tomaría', 'tome', 'tomes', 'tomen', 'tomando'}
    PEDIR = {'pedir', 'pido', 'pides', 'pide', 'pedimos', 'piden', 'pedí', 'pediste', 'pidió',
             'pidieron', 'pediré', 'pidas', 'pida', 'pidan', 'pidamos', 'pedido', 'pidiendo'}
    for c in cards:
        mc = (c.get('mc') or {}).get('de_es')
        if not isinstance(mc, dict):
            continue
        inf = ((c.get('verb') or {}).get('inf') or '').lower()
        corr = fold(mc.get('correct') or '').lower().strip()
        head = corr.split()[0] if corr else ''
        if inf != 'pedir' and head not in PEDIR:
            continue
        for r in ('near', 'wrong', 'wrong2'):
            v = fold(mc.get(r) or '').lower().strip()
            vhead = v.split()[0] if v else ''
            if vhead in TOMAR:
                problems.append(f"{c.get('id')} de_es: tomar-form {r}={mc.get(r)!r} is not a valid trap for pedir (tomar also means to order)")

    if problems:
        print(f'FAIL lint_distractors: {len(problems)} issue(s) on {len({p.split()[0] for p in problems})} cards')
        for line in problems[:80]:
            print(' ', line)
        if len(problems) > 80:
            print(f'  … {len(problems) - 80} more')
        return 1
    print(f'PASS lint_distractors: {len(cards)} cards, no placeholder or cheap-grammar distractors')
    return 0

if __name__ == '__main__':
    sys.exit(main())
