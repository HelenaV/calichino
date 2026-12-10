#!/usr/bin/env python3
"""v1.12.19: Modo packs – every option is a real form of the card's verb (same verb, neighbouring tense/person),
no vos / vosotros, and the Signalwörter cards are balanced (1-3 of 4 need the Subjuntivo)."""
import json, os, re, sys, unicodedata
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
from conj_tables import table
DATA = os.path.join(HERE, '..', '..', 'data', 'packs')
TENSES = ['Presente', 'Indefinido', 'Imperfecto', 'Futuro', 'Condicional', 'Subjuntivo', 'Imperativo']
VOS = re.compile(r'\b(vos|vosotros|vosotras|tenés|sos|podés|querés|vení|hacés|decís|ponés|sabés|venís|tenéis|sois|estáis|habláis)\b', re.I)
def unacc(s): return ''.join(ch for ch in unicodedata.normalize('NFD', s) if unicodedata.category(ch) != 'Mn')
def forms(inf):
    out = set()
    for t in TENSES:
        for _, f in table(inf, t): out.add(f.lower().split()[-1])
    return out
bad, n = [], 0
for name in sorted(os.listdir(DATA)):
    if not name.startswith('modo-'): continue
    if name in ('modo-pronomen.json', 'modo-ustedle.json'): continue   # v1.12.21: pronoun packs have no verb tables
    for c in json.load(open(os.path.join(DATA, name)))['cards']:
        blob = json.dumps({k: v for k, v in c.items() if k != 'verb'}, ensure_ascii=False)
        if VOS.search(blob): bad.append(f"{c['id']}: vos/vosotros: {VOS.search(blob).group(0)}")
        if c.get('kind') == 'signal':
            k = sum(1 for x in c['sig']['items'] if x['subj'])
            if len(c['sig']['items']) != 4 or not 1 <= k <= 3: bad.append(f"{c['id']}: needs 4 sentences with 1-3 Subjuntivo")
            continue
        n += 1
        F = forms(c['verb']['inf'])
        if c['verb']['inf'] == 'haber': F |= {'hay'}           # unpersönlich: hay
        Fu = {unacc(x) for x in F}
        o = c['mc']['de_es']
        for key in ('correct', 'near', 'wrong', 'wrong2'):
            w = o[key].lower().split()[-1]                       # "me dice" -> dice
            if w in F: continue
            # attached pronouns: dígame = diga+me, deme = dé+me, dame = da+me
            if any(unacc(w).startswith(unacc(f)) and unacc(w)[len(unacc(f)):] in ('me', 'te', 'lo', 'la', 'le', 'se', 'nos') for f in F): continue
            bad.append(f"{c['id']}: option {o[key]!r} is not a form of {c['verb']['inf']}")
        if len({x.lower() for x in o.values() if isinstance(x, str)}) != 4: bad.append(f"{c['id']}: options not distinct")
print(f'lint_modos: {n} Modo conjugation cards checked')
for b in bad: print('FAIL', b)
print('FAIL count', len(bad))
sys.exit(1 if bad else 0)
