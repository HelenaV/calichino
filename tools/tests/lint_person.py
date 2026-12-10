#!/usr/bin/env python3
"""v1.12.19: Modo packs – all four options of a card are forms of the same verb AND of the person the card asks for
(e.g. "Me gustaría un café": gustaría / gustará / gustaba / gusta, not gustarían). Attached pronouns (dígame, deme) are allowed."""
import json, os, sys, glob
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
from conj_tables import table
def np_(p): return 'él/ella/usted' if p in ('usted', '(unpersönlich)') else ('ellos/ustedes' if p == 'ustedes' else p)
CLIT = ('me', 'te', 'le', 'lo', 'la', 'se', 'nos')
bad, n = [], 0
for f in sorted(glob.glob(os.path.join(HERE, '..', '..', 'data', 'packs', 'modo-*.json'))):
    if 'signal' in f or f.endswith(('modo-pronomen.json', 'modo-ustedle.json')): continue   # v1.12.21: pronoun packs have no verb tables
    for c in json.load(open(f))['cards']:
        n += 1
        v = c['verb']
        fm = {}
        inf = v['inf']
        if inf.endswith('se') and len(inf) > 4: inf = inf[:-2]       # reflexives: the pronoun stands outside the gap (no te preocupes)
        for t in ['Presente', 'Indefinido', 'Imperfecto', 'Futuro', 'Condicional', 'Subjuntivo', 'Imperativo']:
            for p, form in table(inf, t):
                fm.setdefault(form.lower(), set()).add(np_(p))
        if v['inf'] == 'haber': fm.setdefault('hay', set()).add('él/ella/usted')
        ap = np_(v['table']['rows'][v['table']['hi']][0])
        for k in ('correct', 'near', 'wrong', 'wrong2'):
            x = c['mc']['de_es'][k].lower().strip()
            if x.startswith('me '): x = x[3:]
            ps = fm.get(x)
            if ps is None:
                # attached clitic: dígame -> diga, tráeme -> trae
                for cl in CLIT:
                    if x.endswith(cl):
                        base = x[:-len(cl)]
                        hit = [g for g in fm if g.replace('á', 'a').replace('é', 'e').replace('í', 'i').replace('ó', 'o') == base.replace('á', 'a').replace('é', 'e').replace('í', 'i').replace('ó', 'o')]
                        if hit: ps = set().union(*[fm[g] for g in hit]); break
            if not ps: bad.append(f"{c['id']}: option {x!r} is not a form of {v['inf']}")
            elif ap not in ps: bad.append(f"{c['id']} (asked {ap}): option {x!r} is {'/'.join(sorted(ps))}")
print(f'lint_person: {n} Modo conjugation cards checked for same-person options')
for b in bad: print('FAIL', b)
print('FAIL count', len(bad))
sys.exit(1 if bad else 0)
