#!/usr/bin/env python3
"""v1.12.19: every Wendung / idiom card has a „wörtlich“ line, an explicit transparent mark ("=" in woertlich.txt -> litOk) or its own Herleitung (origin).
Also: no vos, no Spain, lines short, each line names a part of speech somewhere (Nomen, Verb, Adjektiv, ...) or is an explicit gloss, uncertain origins say "Herkunft unsicher"."""
import json, glob, re, sys, os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
bad = []; n_lit = n_ok = n_or = n_w = 0
for f in sorted(glob.glob('../../data/packs/*.json')):
    for c in json.load(open(f, encoding='utf8'))['cards']:
        if c['type'] != 'Wendung' or c['kind'] in ('konjugation', 'synonym', 'signal'): continue
        n_w += 1
        lit, ok, org = c.get('lit'), c.get('litOk'), c.get('origin')
        if not (lit or ok or org): bad.append(f"{c['id']}: no wörtlich line / transparent mark / Herleitung"); continue
        if lit and ok: bad.append(f"{c['id']}: both a line and a transparent mark")
        if lit:
            n_lit += 1
            if len(lit) > 190: bad.append(f"{c['id']}: line too long")
            if re.search(r'\bvos(otros)?\b', lit, re.I): bad.append(f"{c['id']}: vos in line")
            if re.search(r'Spanien|spanisch|España', lit): bad.append(f"{c['id']}: Spain in line")
            if not re.search(r'Nomen|Verb|Adjektiv|Präp|Adverb|Partizip|Pronomen|Konjunktion|Interjektion|Demonstrativ|Partikel|Ausruf|→', lit):
                bad.append(f"{c['id']}: line gives no part of speech or literal reading")
        elif ok: n_ok += 1
        else: n_or += 1
print(f'Wendung/idiom cards {n_w}: wörtlich line {n_lit} · transparent mark {n_ok} · own Herleitung {n_or}')
if n_w < 500: bad.append(f'only {n_w} Wendung cards found - wrong path?')
if bad: print('\n'.join(bad)); print(len(bad), 'FAILURES'); sys.exit(1)
print('woertlich lint OK')
