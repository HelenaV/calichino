#!/usr/bin/env python3
"""Analyze a Calichino usage log exported from the app (Mehr → Log exportieren).

Usage:
  python3 tools/analyze_log.py calichino-log-YYYY-MM-DD.json

The log never leaves the phone on its own. This script only reads a file that
was exported and given to you. It prints a short report: usage by day and hour,
accuracy per theme, slowest and most-missed cards, spelling/tense traps, and
where sessions were abandoned.
"""
from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median


def load(path: Path):
    raw = path.read_text(encoding='utf-8').lstrip('\ufeff')
    if not raw.strip():
        raise SystemExit('empty file')
    if raw.lstrip().startswith('{'):
        data = json.loads(raw)
        if isinstance(data, dict) and 'events' in data:
            return data, data['events']
        raise SystemExit('JSON has no "events" list')
    # JSONL: optional header line, then one event per line
    events = []
    header = {}
    for i, line in enumerate(raw.splitlines()):
        line = line.strip()
        if not line:
            continue
        obj = json.loads(line)
        if i == 0 and isinstance(obj, dict) and obj.get('app') == 'calichino' and 'events' not in obj and 'type' not in obj:
            header = obj
            continue
        if 'events' in obj and isinstance(obj['events'], list):
            header = {k: v for k, v in obj.items() if k != 'events'}
            events.extend(obj['events'])
        else:
            events.append(obj)
    return header, events


def day_of(t):
    return str(t or '')[:10]


def hour_of(t):
    # 2026-12-01T19:04:12.000-06:00
    s = str(t or '')
    if 'T' in s and len(s) >= 13:
        try:
            return int(s[11:13])
        except ValueError:
            return None
    return None


def pct(ok, n):
    if not n:
        return '  —'
    return f'{100.0 * ok / n:5.1f}%'


def tokens(s):
    import re
    return re.findall(r"[A-Za-zÀ-ÿñÑüÜ0-9]+", str(s or '').lower())


def compact(s):
    return ''.join(ch for ch in str(s or '').lower() if ch.isalnum() or ch in 'áéíóúüñäöß')


SPELL_PAIRS = (
    ('ll', 'y'), ('ll', 'l'), ('y', 'll'), ('l', 'll'),
    ('rr', 'r'), ('r', 'rr'),
    ('b', 'v'), ('v', 'b'),
    ('qu', 'k'), ('c', 'k'),
    ('h', ''),  # silent h additions are handled loosely
)


def spelling_kind(correct, chosen):
    a, b = compact(correct), compact(chosen)
    if not a or not b or a == b:
        return None
    # token-level ll/y/l and rr/r
    ta, tb = tokens(correct), tokens(chosen)
    for x in ta:
        for y in tb:
            if x == y:
                continue
            if 'll' in x and (x.replace('ll', 'y', 1) == y or x.replace('ll', 'l', 1) == y):
                return 'll/y/l'
            if 'll' in y and (y.replace('ll', 'y', 1) == x or y.replace('ll', 'l', 1) == x):
                return 'll/y/l'
            if 'y' in x and x.replace('y', 'll', 1) == y:
                return 'll/y/l'
            if 'rr' in x and x.replace('rr', 'r', 1) == y:
                return 'rr/r'
            if 'rr' in y and y.replace('rr', 'r', 1) == x:
                return 'rr/r'
            if x.replace('b', 'v') == y or x.replace('v', 'b') == y:
                if x.replace('b', 'v') != x or x.replace('v', 'b') != x:
                    return 'b/v'
    # whole-string close misspelling with those letters involved
    if any(k in a or k in b for k in ('ll', 'y')) and abs(len(a) - len(b)) <= 2:
        return 'll/y/l?'
    return None


TENSE_HINTS = (
    ('pretérito / indefinido', ('ó', 'ió', 'uvo', 'izo', 'fue', 'estuvo', 'hizo', 'pudo', 'dijo', 'vino')),
    ('imperfecto', ('aba', 'ía', 'ía', 'era', 'iba', 'veía')),
    ('perfecto', ('ha ', 'he ', 'has ', 'han ', 'hemos ')),
    ('presente', ('o', 'as', 'es', 'a', 'e', 'amos', 'an', 'en')),
    ('subjuntivo', ('e', 'es', 'a', 'as', 'ara', 'ase', 'iera', 'iese')),
    ('futuro / condicional', ('rá', 'rás', 'rán', 'ría', 'rías', 'rían')),
)


def tense_guess(form):
    raw = str(form or '').lower().strip()
    if not raw:
        return None
    if raw.startswith(('ha ', 'he ', 'has ', 'han ', 'hemos ', 'había ', 'habías ', 'habían ', 'habíamos ')):
        return 'perfecto'
    irreg_imp = {'era', 'eras', 'éramos', 'eran', 'iba', 'ibas', 'ibais', 'íbamos', 'iban', 'veía', 'veías', 'veíamos', 'veían'}
    irreg_ind = {'fue', 'fui', 'fuiste', 'fuimos', 'fueron', 'estuvo', 'estuve', 'estuviste', 'estuvieron',
                 'hizo', 'hice', 'hiciste', 'hicieron', 'pudo', 'pude', 'dijo', 'dije', 'vino', 'vine',
                 'tuvo', 'tuve', 'puso', 'puse', 'supe', 'supo', 'quise', 'quiso', 'vi', 'vio', 'di', 'dio', 'anduvo'}
    if raw in irreg_imp or raw.endswith(('aba', 'abas', 'aban', 'ábamos', 'ía', 'ías', 'ían', 'íamos')):
        return 'imperfecto'
    if raw in irreg_ind or raw.endswith(('ó', 'ió', 'aron', 'ieron', 'aste', 'iste')):
        return 'indefinido'
    if raw.endswith(('rá', 'rás', 'rán', 'remos', 'éis')) and not raw.endswith(('aría', 'arás')):
        # 'éis' is too broad; prefer explicit future endings
        if raw.endswith(('rá', 'rás', 'rán', 'remos')):
            return 'futuro'
    if raw.endswith(('ría', 'rías', 'rían', 'ríamos')):
        return 'condicional'
    return None


def bar(n, maxn, width=16):
    if maxn <= 0 or n <= 0:
        return ''
    return '█' * max(1, round(width * n / maxn))


def section(title):
    print()
    print(title)
    print('-' * len(title))


def main(argv):
    if len(argv) != 2 or argv[1] in {'-h', '--help'}:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    path = Path(argv[1])
    if not path.is_file():
        raise SystemExit(f'file not found: {path}')
    header, events = load(path)
    if not isinstance(events, list):
        raise SystemExit('events is not a list')

    # drop internal keys if present
    for e in events:
        if isinstance(e, dict):
            e.pop('k', None)

    summary = header.get('summary') if isinstance(header, dict) else {}
    version = header.get('version', '?') if isinstance(header, dict) else '?'
    cards = header.get('cards', '?') if isinstance(header, dict) else '?'
    exported = header.get('exported', '') if isinstance(header, dict) else ''

    answers = [e for e in events if e.get('type') == 'answer' and e.get('mode') != 'place']
    places = [e for e in events if e.get('type') == 'answer' and e.get('mode') == 'place']
    starts = [e for e in events if e.get('type') == 'session_start']
    ends = [e for e in events if e.get('type') == 'session_end']
    leaves = [e for e in events if e.get('type') == 'session_leave']
    resumes = [e for e in events if e.get('type') == 'session_resume']
    shown = [e for e in events if e.get('type') == 'card_shown']
    asks = [e for e in events if e.get('type') == 'ask_calichino']
    backs = [e for e in events if e.get('type') == 'back_arrow']
    stages = [e for e in events if e.get('type') == 'stage']
    opens = [e for e in events if e.get('type') == 'app_open']
    updates = [e for e in events if e.get('type') == 'app_update']

    ok_n = sum(1 for e in answers if e.get('ok'))
    near_n = sum(1 for e in answers if e.get('near'))
    dur = [e.get('durationMs') for e in ends if isinstance(e.get('durationMs'), (int, float))]

    print(f'Calichino-Log  {path.name}')
    print(f'App {version}  ·  {cards} Karten im Katalog  ·  exportiert {exported}')
    print(f'{len(events)} Ereignisse  ·  {len(starts)} Sitzungen  ·  {len(opens)} App-Starts')
    if updates:
        for u in updates:
            print(f'  Update: {u.get("from")} → {u.get("to")}  ({u.get("t")})')
    if answers:
        print(f'Antworten: {len(answers)}  ·  richtig {ok_n} ({pct(ok_n, len(answers)).strip()})  ·  knapp daneben {near_n}')
    if dur:
        print(f'Sitzungsdauer: Median {median(dur)/1000:.0f}s, max {max(dur)/1000:.0f}s')
    if asks:
        print(f'„Calichino fragen“: {len(asks)}×')
    if backs:
        print(f'Zurück-Pfeil: {len(backs)}×')
    if places:
        c = Counter(e.get('chosen') for e in places)
        print('Einstufen: ' + ', '.join(f'{k or "?"} {v}' for k, v in c.most_common()))
    if summary:
        print(f'(Kopf: {summary})')

    # usage by day
    section('Nutzung nach Tag')
    by_day = defaultdict(lambda: {'events': 0, 'sessions': 0, 'answers': 0, 'ok': 0, 'leave': 0, 'quit': 0})
    for e in events:
        d = day_of(e.get('t'))
        if not d:
            continue
        row = by_day[d]
        row['events'] += 1
        if e.get('type') == 'session_start':
            row['sessions'] += 1
        if e.get('type') == 'answer' and e.get('mode') != 'place':
            row['answers'] += 1
            if e.get('ok'):
                row['ok'] += 1
        if e.get('type') == 'session_leave':
            row['leave'] += 1
        if e.get('type') == 'session_end' and e.get('reason') == 'quit':
            row['quit'] += 1
    if not by_day:
        print('(keine Zeitstempel)')
    else:
        print(f'{"Tag":<12} {"Sitz.":>5} {"Antw.":>6} {"Treffer":>8}  Abbrüche')
        for d in sorted(by_day):
            r = by_day[d]
            ab = []
            if r['quit']:
                ab.append(f'{r["quit"]} beendet')
            if r['leave']:
                ab.append(f'{r["leave"]} verlassen')
            print(f'{d:<12} {r["sessions"]:5d} {r["answers"]:6d} {pct(r["ok"], r["answers"]):>8}  {", ".join(ab) or "–"}')

    section('Nutzung nach Uhrzeit (lokal)')
    hours = Counter(hour_of(e.get('t')) for e in events if hour_of(e.get('t')) is not None)
    if hours:
        m = max(hours.values())
        for h in range(24):
            n = hours.get(h, 0)
            if n:
                print(f'  {h:02d}h  {n:5d}  {bar(n, m)}')
    else:
        print('(keine Stundenangaben)')

    section('Trefferquote nach Thema')
    theme = defaultdict(lambda: {'n': 0, 'ok': 0, 'ms': []})
    for e in answers:
        t = e.get('theme') or 'ohne Thema'
        theme[t]['n'] += 1
        if e.get('ok'):
            theme[t]['ok'] += 1
        if isinstance(e.get('ms'), (int, float)):
            theme[t]['ms'].append(e['ms'])
    if not theme:
        print('(noch keine Antworten)')
    else:
        print(f'{"Thema":<32} {"n":>5} {"Treffer":>8} {"Median":>8}')
        for t, r in sorted(theme.items(), key=lambda kv: (-kv[1]['n'], kv[0])):
            med = f'{median(r["ms"])/1000:.1f}s' if r['ms'] else '—'
            print(f'{t[:32]:<32} {r["n"]:5d} {pct(r["ok"], r["n"]):>8} {med:>8}')

    section('Trefferquote nach Typ / Richtung / Stufe / Modus')
    for key, label in (('cardType', 'Typ'), ('dir', 'Richtung'), ('stage', 'Stufe'), ('mode', 'Modus'), ('kind', 'Kartenart')):
        bag = defaultdict(lambda: {'n': 0, 'ok': 0})
        for e in answers:
            bag[e.get(key) or '?']['n'] += 1
            if e.get('ok'):
                bag[e.get(key) or '?']['ok'] += 1
        parts = [f'{k} {pct(v["ok"], v["n"]).strip()} ({v["n"]})' for k, v in sorted(bag.items(), key=lambda kv: -kv[1]['n'])]
        if parts:
            print(f'{label}: ' + ' · '.join(parts))

    section('Langsamste Karten (Median, mind. 2 Antworten)')
    by_card = defaultdict(lambda: {'ms': [], 'n': 0, 'ok': 0, 'theme': '', 'cardType': '', 'wrong': Counter()})
    for e in answers:
        cid = e.get('id') or '?'
        row = by_card[cid]
        row['n'] += 1
        row['theme'] = e.get('theme') or row['theme']
        row['cardType'] = e.get('cardType') or row['cardType']
        if isinstance(e.get('ms'), (int, float)):
            row['ms'].append(e['ms'])
        if e.get('ok'):
            row['ok'] += 1
        else:
            row['wrong'][e.get('chosen') or '?'] += 1
    slow = []
    for cid, r in by_card.items():
        if len(r['ms']) >= 2:
            slow.append((median(r['ms']), cid, r))
    slow.sort(reverse=True)
    if not slow:
        print('(zu wenige wiederholte Karten)')
    else:
        for med, cid, r in slow[:15]:
            print(f'  {med/1000:5.1f}s  {cid}  ({r["cardType"]}, {r["theme"]})  {r["ok"]}/{r["n"]} richtig')

    section('Am häufigsten falsch (mit gewählten Optionen)')
    missed = [(r['n'] - r['ok'], cid, r) for cid, r in by_card.items() if r['n'] - r['ok'] > 0]
    missed.sort(key=lambda x: (-x[0], -x[2]['n'], x[1]))
    if not missed:
        print('(keine falschen Antworten)')
    else:
        for w, cid, r in missed[:20]:
            opts = ', '.join(f'„{t}“ ×{c}' for t, c in r['wrong'].most_common(3))
            print(f'  {w}× falsch / {r["n"]}  {cid}  ({r["theme"]})')
            if opts:
                print(f'      gewählt: {opts}')

    section('Fehlermuster')
    spell = Counter()
    tense = Counter()
    spell_ex = []
    tense_ex = []
    builder_err = 0
    near = 0
    for e in answers:
        if e.get('ok'):
            continue
        if e.get('near'):
            near += 1
        if e.get('mode') == 'builder':
            builder_err += 1
        sk = spelling_kind(e.get('correct'), e.get('chosen'))
        if sk:
            spell[sk] += 1
            if len(spell_ex) < 12:
                spell_ex.append((sk, e.get('id'), e.get('correct'), e.get('chosen')))
        if (e.get('cardType') or '') == 'Konjugation' or e.get('mode') == 'mc' and 'konj' in str(e.get('kind') or ''):
            a, b = tense_guess(e.get('correct')), tense_guess(e.get('chosen'))
            if a and b and a != b:
                tense[f'{b} statt {a}'] += 1
                if len(tense_ex) < 12:
                    tense_ex.append((e.get('id'), e.get('correct'), e.get('chosen'), a, b))
            elif (e.get('cardType') or '') == 'Konjugation':
                tense['sonstige Konjugation'] += 1
    print(f'Falsch insgesamt: {len(answers) - ok_n}  ·  davon als knapp daneben markiert: {near}')
    if spell:
        print('Rechtschreibung:')
        for k, n in spell.most_common():
            print(f'  {k}: {n}')
        for sk, cid, cor, ch in spell_ex[:8]:
            print(f'    {cid}: „{ch}“ statt „{cor}“ ({sk})')
    else:
        print('Keine klaren ll/y/l-, rr/r- oder b/v-Fallen in den falschen Antworten.')
    if tense:
        print('Zeitformen:')
        for k, n in tense.most_common():
            print(f'  {k}: {n}')
        for cid, cor, ch, a, b in tense_ex[:8]:
            print(f'    {cid}: „{ch}“ ({b}) statt „{cor}“ ({a})')
    if builder_err:
        print(f'Satzbausteine falsch: {builder_err}')

    section('Stufenwechsel')
    why = Counter((e.get('why') or '?') for e in stages)
    if stages:
        print(', '.join(f'{k} {v}' for k, v in why.most_common()))
        promoted = sum(1 for e in stages if (e.get('to') or 0) > (e.get('from') or 0) and not e.get('retired'))
        demoted = sum(1 for e in stages if (e.get('to') or 0) < (e.get('from') or 0) and not e.get('retired'))
        retired = sum(1 for e in stages if e.get('retired') or e.get('why') == 'retire')
        print(f'Stufe hoch: {promoted}  ·  runter: {demoted}  ·  aussortiert: {retired}')
    else:
        print('(keine)')

    # abandon points
    section('Abbrüche')
    by_sid = defaultdict(list)
    for e in events:
        if e.get('sid'):
            by_sid[e['sid']].append(e)
    abandons = []
    for sid, evs in by_sid.items():
        evs = sorted(evs, key=lambda e: e.get('t') or '')
        types = [e.get('type') for e in evs]
        end = next((e for e in reversed(evs) if e.get('type') == 'session_end'), None)
        leave = next((e for e in reversed(evs) if e.get('type') == 'session_leave'), None)
        resume_after = False
        if leave:
            lt = leave.get('t') or ''
            resume_after = any(e.get('type') in {'session_resume', 'answer', 'session_end'} and (e.get('t') or '') >= lt for e in evs if e is not leave)
        reason = None
        marker = None
        if end and end.get('reason') == 'quit':
            reason, marker = 'quit', end
        elif end and end.get('reason') and end.get('reason') not in {'finished'}:
            reason, marker = end.get('reason'), end
        elif leave and not resume_after and (not end or end.get('reason') != 'finished'):
            reason, marker = 'leave', leave
        if reason:
            last_show = next((e for e in reversed(evs) if e.get('type') == 'card_shown'), None)
            start = next((e for e in evs if e.get('type') == 'session_start'), None)
            abandons.append((reason, start, marker, last_show))
    # also session_end quit without sid (shouldn't happen)
    if not abandons:
        print('Keine Abbrüche erkannt (jede Sitzung endete mit „finished“ oder wurde fortgesetzt).')
    else:
        print(f'{len(abandons)} Abbrüche:')
        for reason, start, marker, last in abandons:
            theme = (start or {}).get('theme') or ''
            mode = (start or {}).get('mode') or (marker or {}).get('mode') or ''
            pos = (marker or {}).get('pos') or (marker or {}).get('done')
            total = (marker or {}).get('total') or (start or {}).get('queue')
            card = (last or {}).get('id') or '—'
            t = (marker or {}).get('t') or ''
            print(f'  {reason:<6}  {mode:<8}  {theme:<24}  Karte {pos or "?"}/{total or "?"}  zuletzt {card}  {t}')

    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv) or 0)
