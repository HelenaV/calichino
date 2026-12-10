#!/usr/bin/env python3
"""Lint card notes against the learner's note policy (see tools/notes_policy.py).

Default for a note is EMPTY. A note stays only if it explains something
genuinely worth it (Salvadoran specifics, a surprising second meaning, a
grammar pitfall, a real etymology). Checks:
  - mentions Spain / Spain-Spanish, cerilla-style Spain words
  - advice / filler ("Wichtig:", "Tipp", "Sicherheit", "nie Wasser ...")
  - claims she already knows something
  - starts with / defines its own target ("el fósforo = Streichholz"): the
    main vocab is already shown highlighted under the translation
  - glosses another card's word ("X = Y" where X is Spanish and not part of this
    card's own term or sentences) = leaked expression
  - longer than one short line
"""
import json, re, sys, glob, os
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import notes_policy as P

def split_segs(n):
    n = n.replace('z.B.', 'z§B§').replace('z. B.', 'z§ B§')
    return [s.replace('§', '.').strip() for s in re.split(r'(?<!\d)\.\s+(?=\S)|;\s+', n) if s.strip()]

def own_stems(c):
    return {w[:5] for w in re.findall(r'[a-záéíóúñü]{4,}', P.own_text(c))}

def leaked_gloss(c):
    if c.get('kind') == 'konjugation':
        return None
    """Segment 'X = Y' whose Spanish head X has content words foreign to this card."""
    os_ = own_stems(c)
    for s in split_segs(c['note']):
        if '=' not in s: continue
        head = re.sub(r'\([^)]*\)', '', s.split('=')[0]).strip()
        head = head.replace('„','').replace('“','').strip()
        if re.match(r'(?:im|in|auch|mit|ohne|nicht|bei|vor|nach|als|dazu|von|zum|zur|der|die|das|ein|eine|wörtlich|ursprünglich)\b', head): continue
        head = re.sub(r'^(?:Achtung|Vorsicht|Auch|Dazu|Verwandt|Nicht mit|Mit|Ohne|In \w+)\s*[:,]?\s*', '', head)
        if not head or re.match(r'[A-ZÄÖÜ]', head) and not re.match(r'[¡¿]', head):
            continue
        words = re.findall(r'[a-záéíóúñü]{4,}', P.norm(head))
        if words and not any(w[:5] in os_ for w in words):
            return head
    return None

def main():
    cards = []
    for p in sorted(glob.glob(os.path.join(os.environ.get('CALICHINO_PACKS') or os.path.join(HERE, '..', '..', 'data', 'packs'), '*.json'))):
        cards += json.load(open(p, encoding='utf-8'))['cards']
    bad = []
    for c in cards:
        n = c.get('note') or ''
        if not n: continue
        iss = P.note_issues(c)
        accepts = any(bool(((c.get('mc') or {}).get(sd) or {}).get('accept')) for sd in ('de_es', 'es_de')) or 'beides' in (c.get('themes') or [])
        if accepts:  # v1.12.11: the note must compare the standard and the colloquial form, so naming them is its job
            iss = [i for i in iss if not i.startswith(('repeats target', 'glosses'))]
        # repeats target only when the note STARTS with it or defines it ("X = ...")
        if any(i.startswith('repeats target') for i in iss):
            nn = P.norm(n)
            r = P.repeats_target(c)
            if not (nn.startswith(r) or re.search(re.escape(r) + r'\s*(\([^)]*\))?\s*=', n.lower())):
                iss = [i for i in iss if not i.startswith('repeats target')]
        g = None if accepts else leaked_gloss(c)
        if g: iss.append(f'glosses another card\'s word "{g}"')
        if iss: bad.append((c['id'], iss, n))
    empty = sum(1 for c in cards if not c.get('note'))
    for cid, iss, n in bad:
        print(f'  {cid}: {"; ".join(iss)}\n      {n[:140]}')
    print(('FAIL' if bad else 'PASS') + f' lint_notes: {len(cards)} cards, {empty} without note, {len(bad)} note issue(s)')
    sys.exit(1 if bad else 0)

if __name__ == '__main__':
    main()
