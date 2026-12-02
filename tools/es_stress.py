#!/usr/bin/env python3
"""Spanish syllables and stress — catch sound-identical accent traps.

A written accent is only a fair distractor if it changes the sound: a different
stressed syllable, or a different number of syllables (hiatus versus diphthong).
Pairs such as dio/dió, vi/ví, fui/fuí, tú/tu sound the same and must not appear
as competing options. Accents on the wrong syllable (dío vs dio, café vs cáfe,
estábamos vs estabamos) stay, because you can hear the difference.

Usage:  python3 tools/es_stress.py   # self-test
"""
from __future__ import annotations
import re
import sys
import unicodedata

ACUTE = {
    'á': 'a', 'é': 'e', 'í': 'i', 'ó': 'o', 'ú': 'u',
    'Á': 'a', 'É': 'e', 'Í': 'i', 'Ó': 'o', 'Ú': 'u',
}
# ü is not an acute accent: in güe/güi it makes the u audible.
ONSETS = {
    'pr', 'br', 'fr', 'tr', 'dr', 'cr', 'gr', 'kr',
    'pl', 'bl', 'fl', 'cl', 'gl', 'kl',
}
DIGRAPHS = ('ch', 'll', 'rr')


def _nfc(s: str) -> str:
    return unicodedata.normalize('NFC', s or '')


def strip_acutes(s: str) -> str:
    """Drop only acute accents. ñ and ü stay, because they change the sound."""
    return ''.join(ACUTE.get(ch, ch) for ch in _nfc(s))


def letters_plain(s: str) -> str:
    s = strip_acutes(s).lower()
    s = re.sub(r"[¡!¿?.,;:()«»\"“”…'’\-—–]+", ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def _is_strong(ch: str) -> bool:
    return ch in 'aeoáéó'


def _is_weak(ch: str) -> bool:
    return ch in 'iuíúü'


def _accented_weak(ch: str) -> bool:
    return ch in 'íú'


def _is_vowel_letter(ch: str) -> bool:
    return ch in 'aeiouáéíóúüy'


def _tokenize_word(word: str) -> list[str]:
    w = re.sub(r'[^a-záéíóúüñ]', '', _nfc(word).lower())
    out: list[str] = []
    i = 0
    while i < len(w):
        if w[i:i + 2] in DIGRAPHS:
            out.append(w[i:i + 2])
            i += 2
        else:
            out.append(w[i])
            i += 1
    return out


def _is_nucleus(tokens: list[str], i: int) -> bool:
    t = tokens[i]
    if t in ('ch', 'll', 'rr', 'ñ') or len(t) == 2:
        return False
    if t == 'ü':
        return True
    if t in ('u', 'ú'):
        prev = tokens[i - 1] if i else ''
        nxt = tokens[i + 1] if i + 1 < len(tokens) else ''
        # silent u in que/qui/gue/gui (without diaeresis)
        if prev in ('q', 'g') and nxt[:1] in 'eiéí':
            return False
        return True
    if t == 'y':
        nxt = tokens[i + 1] if i + 1 < len(tokens) else ''
        if nxt and nxt[0] in 'aeiouáéíóúü':
            return False  # consonant y in yo, leyes
        return True
    return t in 'aeioáéíóú'


def _split_vowels(vowels: list[str]) -> list[list[str]]:
    """Group a run of vowels into nuclei (diphthong, hiatus, triphthong)."""
    n = len(vowels)
    if n <= 1:
        return [vowels] if vowels else []
    groups: list[list[str]] = []
    i = 0
    while i < n:
        # triphthong: unaccented weak + strong + unaccented weak (cambiáis, buey)
        if (i + 2 < n
                and _is_weak(vowels[i]) and not _accented_weak(vowels[i])
                and _is_strong(vowels[i + 1])
                and _is_weak(vowels[i + 2]) and not _accented_weak(vowels[i + 2])):
            groups.append(vowels[i:i + 3])
            i += 3
            continue
        if i + 1 < n:
            a, b = vowels[i], vowels[i + 1]
            # Hiatus: two strong vowels, or a strong + an accented weak (país, dío, oír).
            # Two weaks stay a diphthong even with an accent (fuí, huí) — still one sound.
            if _is_strong(a) and _is_strong(b):
                groups.append([a])
                i += 1
                continue
            if (_accented_weak(a) and _is_strong(b)) or (_is_strong(a) and _accented_weak(b)):
                groups.append([a])
                i += 1
                continue
            # diphthong
            groups.append([a, b])
            i += 2
            continue
        groups.append([vowels[i]])
        i += 1
    return groups


def _split_onset(cluster: list[str]) -> tuple[list[str], list[str]]:
    if not cluster:
        return [], []
    if len(cluster) == 1:
        return cluster, []
    a, b = cluster[-2], cluster[-1]
    pair = a + b if len(a) == 1 and len(b) == 1 else ''
    if pair in ONSETS:
        return cluster[-2:], cluster[:-2]
    return cluster[-1:], cluster[:-1]


def syllabify_word(word: str) -> list[str]:
    tokens = _tokenize_word(word)
    if not tokens:
        return []
    is_v = [_is_nucleus(tokens, i) for i in range(len(tokens))]
    nuclei: list[list[int]] = []
    i = 0
    while i < len(tokens):
        if not is_v[i]:
            i += 1
            continue
        idxs = []
        while i < len(tokens) and is_v[i]:
            idxs.append(i)
            i += 1
        for g in _split_vowels([tokens[k] for k in idxs]):
            nuclei.append(idxs[:len(g)])
            idxs = idxs[len(g):]
    if not nuclei:
        return [''.join(tokens)]
    syl: list[str] = []
    for ni, nuc in enumerate(nuclei):
        prev_end = nuclei[ni - 1][-1] + 1 if ni else 0
        cluster = tokens[prev_end:nuc[0]]
        if ni == 0:
            onset = cluster
        else:
            onset, leftover = _split_onset(cluster)
            if leftover:
                syl[-1] += ''.join(leftover)
        syl.append(''.join(onset) + ''.join(tokens[n] for n in nuc))
    tail = nuclei[-1][-1] + 1
    if tail < len(tokens):
        syl[-1] += ''.join(tokens[tail:])
    return syl


def stressed_index(syllables: list[str]) -> int:
    if not syllables:
        return 0
    marked = [i for i, s in enumerate(syllables) if any(ch in s for ch in 'áéíóú')]
    if marked:
        return marked[-1]
    n = len(syllables)
    if n == 1:
        return 0
    last = strip_acutes(syllables[-1])
    end = last[-1] if last else ''
    # Default: stress the penultimate syllable when the word ends in a vowel, n or s;
    # otherwise the last syllable. Final y does not count as a vowel (convoy).
    if end in 'aeiouns':
        return n - 2
    return n - 1


def _words(text: str) -> list[str]:
    s = re.sub(r"[¡!¿?.,;:()«»\"“”…'’\-—–]+", ' ', _nfc(text).lower())
    return re.sub(r'\s+', ' ', s).strip().split()


def pronunciation(text: str) -> tuple:
    """Comparable key: accent-stripped letters + per-word (syllable count, stress)."""
    words = _words(text)
    info = []
    for w in words:
        syl = syllabify_word(w)
        info.append((len(syl), stressed_index(syl)))
    return (letters_plain(text), tuple(info))


def same_pronunciation(a: str, b: str) -> bool:
    """True when a and b would be spoken the same, even if the accents differ."""
    if not (a and b):
        return False
    return pronunciation(a) == pronunciation(b)


# ---------- self-test ----------
SAME = [
    ('dio', 'dió'), ('vi', 'ví'), ('ve', 'vé'), ('fue', 'fué'), ('fui', 'fuí'),
    ('vio', 'vió'), ('di', 'dí'), ('tu', 'tú'), ('si', 'sí'), ('el', 'él'),
    ('mas', 'más'), ('que', 'qué'), ('de', 'dé'), ('se', 'sé'), ('te', 'té'),
    ('mi', 'mí'), ('hablo', 'háblo'),
    ('Qué', 'que'), ('  vi. ', 'ví'),
]
DIFF = [
    ('dio', 'dío'), ('rio', 'río'), ('esta', 'está'), ('cafe', 'café'),
    ('cáfe', 'café'), ('arbol', 'árbol'), ('hablo', 'habló'),
    ('estábamos', 'estabamos'), ('ponga', 'pongá'), ('salió', 'salío'),
    ('pais', 'país'), ('fui', 'fuió'),
]


def _self_test() -> int:
    failed = []

    def eq(a, b, want, label):
        got = same_pronunciation(a, b)
        if got != want:
            failed.append(f'{label}: {a!r} vs {b!r} -> {got}, expected {want}  '
                          f'keys={pronunciation(a)} {pronunciation(b)}')

    for a, b in SAME:
        eq(a, b, True, 'same')
    for a, b in DIFF:
        eq(a, b, False, 'diff')

    # syllable / stress spot checks
    spots = {
        'dio': (['dio'], 0),
        'dió': (['dió'], 0),
        'dío': (['dí', 'o'], 0),
        'fue': (['fue'], 0),
        'fuí': (['fuí'], 0),
        'río': (['rí', 'o'], 0),
        'está': (['es', 'tá'], 1),
        'esta': (['es', 'ta'], 0),
        'café': (['ca', 'fé'], 1),
        'cafe': (['ca', 'fe'], 0),
        'estábamos': (['es', 'tá', 'ba', 'mos'], 1),
        'estabamos': (['es', 'ta', 'ba', 'mos'], 2),
        'ponga': (['pon', 'ga'], 0),
        'pongá': (['pon', 'gá'], 1),
        'salió': (['sa', 'lió'], 1),
        'salío': (['sa', 'lí', 'o'], 1),
        'guerra': (['gue', 'rra'], 0),
        'ahí': (['a', 'hí'], 1),
        'país': (['pa', 'ís'], 1),
        'hablar': (['ha', 'blar'], 1),
        'transcribir': (['trans', 'cri', 'bir'], 2),
    }
    for w, (want_syl, want_st) in spots.items():
        syl = syllabify_word(w)
        st = stressed_index(syl)
        # compare syllable counts and stress; spelling of nuclei may keep accents
        if len(syl) != len(want_syl) or st != want_st:
            failed.append(f'syllables {w}: got {syl} stress {st}, expected {want_syl} stress {want_st}')
        else:
            # stripped syllables should match stripped expected
            got_p = [strip_acutes(x) for x in syl]
            want_p = [strip_acutes(x) for x in want_syl]
            if got_p != want_p:
                failed.append(f'syllables {w}: got {syl}, expected {want_syl}')

    if failed:
        print(f'FAIL es_stress: {len(failed)} check(s)')
        for line in failed:
            print(' ', line)
        return 1
    print(f'PASS es_stress: {len(SAME)} same-sound pairs, {len(DIFF)} different, {len(spots)} syllable checks')
    return 0


if __name__ == '__main__':
    sys.exit(_self_test())
