"""Shared policy for card notes (the learner's rules, v1.12.3).

A note exists only if something is genuinely worth explaining: Salvadoran
specifics, a surprising second meaning, a grammar pitfall, a real etymology.
Default = EMPTY. A note never repeats the target word (it is already shown
highlighted under the translation), never mentions Spain / Spain-Spanish,
never glosses other cards' words, never gives life advice, and is at most one
short line.
"""
import re

MAX_LEN = 130

SPAIN = re.compile(r'Spanien|spanisch(?!e Sprache)|España|Spain|Kastilisch|Iberisch|\bcerilla\b', re.I)
ADVICE = re.compile(r'Wichtig\s*:|Wichtig,|\bTipp\b|Merke\s*:|Merk dir|Hinweis\s*:|Sicherheit|sicherheitshalber|'
                    r'\bnie\b Wasser|brennend|frag (?:lieber|nach)|zeig drauf|am besten|solltest|sollte man|Pass auf', re.I)
KNOWN = re.compile(r'schon bekannt|bereits bekannt|kennst du schon|hast du schon', re.I)

def norm(s):
    s = re.sub(r'\[\[|\]\]', '', s.lower())
    return re.sub(r'\s+', ' ', re.sub(r'[¿?¡!.,;:„“"()\[\]]', '', s)).strip()

def strip_art(w):
    return re.sub(r'^(el|la|los|las|un|una)\s+', '', w)

def term_variants(term):
    out = set()
    for v in re.split(r'/', re.sub(r'\([^)]*\)', '', term)):
        v = norm(v)
        if v: out.add(v); out.add(strip_art(v))
    return {v for v in out if len(v) >= 3}

def own_text(c):
    parts = [c['term']]
    for s in ([c['anchor']] if c.get('anchor') else []) + list(c.get('alts', [])):
        parts.append(s['es'])
    return norm(' '.join(parts))

def repeats_target(c):
    """Note contains the card's own target (full normalized term, article optional)."""
    if c.get('kind') == 'konjugation':
        return None
    n = ' ' + norm(c['note']) + ' '
    for v in term_variants(c['term']):
        if len(v.split()) == 1 and len(v) < 4: continue
        if re.search(r'(?<![a-záéíóúñ])' + re.escape(v) + r'(?![a-záéíóúñ])', n):
            return v
    return None

def note_issues(c):
    n = c.get('note') or ''
    out = []
    if not n: return out
    if SPAIN.search(n): out.append('mentions Spain/Spain-Spanish')
    if ADVICE.search(n): out.append('advice / filler pattern')
    if KNOWN.search(n): out.append('claims she already knows it')
    if len(n) > MAX_LEN and c.get('kind') != 'konjugation': out.append(f'too long ({len(n)} > {MAX_LEN})')
    if len(n) > 200: out.append(f'too long ({len(n)})')
    r = repeats_target(c)
    if r: out.append(f'repeats target "{r}"')
    return out
