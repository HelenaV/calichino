#!/usr/bin/env python3
"""CAL-12: exactly one Konjugation option may be correct.

German Präteritum/Perfekt fits both Imperfecto and Indefinido (and the
perfecto compuesto), so every sentence of a past-tense Konjugation card needs
context that rules out the competing tenses:
  - Indefinido  -> a bounded, completed event: a past point/limit (ayer, anoche,
    el lunes, hace…, de repente, por fin, esa noche …), a sequence (después, y …)
    or a 'cuando' event. A bare sentence would also accept the imperfect or 'he …'.
  - Imperfecto  -> a background frame: 'cuando/mientras' + event, de niño/a,
    antes, todos los días, en esa época, hasta que …
The check is a heuristic on the sentence text; it cannot judge meaning, so every
card in verben-01 was also read by hand (see README v1.12.9).
"""
import json, re, sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, '..', '..', 'data', 'packs')

DAYS = r'lunes|martes|miércoles|jueves|viernes|sábado|domingo'
INDEF = re.compile(
    r'\b(ayer|anoche|anteayer|antier|esta mañana|el (?:' + DAYS + r')|(?:' + DAYS + r') pasado|'
    r'(?:año|mes|verano|invierno) pasado|hace\b|en (?:19|20)\d\d|esa (?:noche|tarde|vez|semana|mañana)|'
    r'de repente|de pronto|de golpe|por fin|apenas|después|luego|primero|cuando|al (?:entrar|sacar|llegar|salir)|'
    r'a las \w+ (?:empez|volv|cay)|toda la (?:noche|tarde|mañana)|todo el día|un buen rato|una hora|'
    r'en solo un año|en qué año|dos horas|tres veces)', re.I)
IMPERF = re.compile(
    r'\b(cuando|mientras|de niñ[oa]s?|antes|todos los días|todas las (?:tardes|mañanas)|cada|siempre|'
    r'en esa época|hasta que|justo|ya\b|a veces|buenos días)', re.I)

def main():
    bad = []; n = 0
    for f in sorted(os.listdir(DATA)):
        if not f.startswith('verben'): continue
        for c in json.load(open(os.path.join(DATA, f)))['cards']:
            if c.get('kind') != 'konjugation': continue
            t = c['verb']['tense'].lower()
            if t not in ('indefinido', 'imperfecto'): continue
            n += 1
            rx = INDEF if t == 'indefinido' else IMPERF
            for s in [c['anchor']] + c['alts']:
                es = re.sub(r'\[\[|\]\]', '', s['es'])
                if not rx.search(es):
                    bad.append(f"{c['id']} ({t}): no disambiguating context → {es}")
    print(f"lint_konj_tense: {n} past-tense Konjugation cards checked")
    for b in bad: print('FAIL', b)
    print('FAIL count', len(bad))
    sys.exit(1 if bad else 0)

if __name__ == '__main__':
    main()
