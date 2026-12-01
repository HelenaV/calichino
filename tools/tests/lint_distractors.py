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

Konjugation is allowed to use other persons, tenses or a similar verb as traps,
so agreement / inflection / substring checks are skipped there. Placeholders,
empties and duplicates still fail.

Usage:  python3 tools/tests/lint_distractors.py
Exit 1 if any issue is found.
"""
from __future__ import annotations
import json, re, sys, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACKS = ROOT / 'data' / 'packs'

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
    if kind == 'konjugation':
        return found  # other-person / other-tense traps are wanted
    corr = vals[0]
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
            if german_die_mismatch(corr, v):
                found.append(f'agreement {r}={v!r} vs correct {corr!r} (der/die/das)')
        if contains_correct(corr, v):
            found.append(f'substring {r}={v!r} contains correct {corr!r}')
        if mechanical_inflection(corr, v, lang):
            found.append(f'inflection {r}={v!r} of correct {corr!r}')
    lo = length_outlier(vals)
    if lo:
        found.append(f'length outlier {lo!r} in {vals}')
    return found

def load_cards():
    cards = []
    for p in sorted(PACKS.glob('*.json')):
        data = json.loads(p.read_text())
        for c in data.get('cards') or []:
            c['_pack'] = p.name
            cards.append(c)
    return cards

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
                problems.append(f"{c.get('id')} {side}: {msg}")
    # notes must not claim what the learner already knows (the app cannot know that)
    for c in cards:
        txt = ' '.join(str(c.get(k) or '') for k in ('note', 'meaning'))
        m = KNOWN_CLAIM.search(txt)
        if m:
            problems.append(f"{c.get('id')} note: claims prior knowledge {m.group(0)!r}")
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
