#!/usr/bin/env python3
import io
import json
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import lint_deck


def main():
    decomposed = '  Que\u0301  '
    syn = {
        'id': 'test-syn', 'kind': 'synonym',
        'syn': {'fit': [{'t': 'QUÉ'}, {'t': 'año'}], 'wrong': [decomposed, 'que', 'ano']},
        'mc': {'de_es': {'correct': 'sí', 'wrong': 'si'}},
    }
    signal = {
        'id': 'test-signal', 'kind': 'signal',
        'sig': {'items': [
            {'es': 'Sí [[viene]]', 'inf': 'venir', 'subj': False},
            {'es': 'Si [[venga]]', 'inf': 'venir', 'subj': True},
        ]},
    }
    hits, counts = lint_deck.audit([(card['id'], card) for card in (syn, signal)])
    assert counts['TILE_ACCENT_TWIN'] == 3, hits['TILE_ACCENT_TWIN']
    assert hits['TILE_ACCENT_TWIN'] == [
        ('test-syn', f"'QUÉ' / {decomposed!r}"), ('test-syn', "'QUÉ' / 'que'"),
        ('test-signal', "'Si venir' / 'Sí venir'"),
    ]
    assert hits['MC_SPELLING_TWIN'] == [('test-syn', "wrong: 'sí' / 'si'")]
    assert lint_deck.tile_fold_key('AN\u0301\u0303O') == 'año'

    for correct, wrong in (
        ('¡Calló!', 'cayó'), ('vaca', 'baca'), ('caza', 'casa'), ('cine', 'sine'),
        ('gente', 'jente'), ('queso', 'keso'), ('casa', 'kasa'), ('hecho', 'echo'),
    ):
        assert list(lint_deck.mc_spelling_twins({'correct': correct, 'near': wrong}))
    for correct, wrong in (
        ('ch', 'c'), ('año', 'ano'), ('trabaje', 'trabajé'), ('envio', 'envío'),
        ('vergüenza', 'verguenza'), ('¡!', '¿?'),
    ):
        assert not list(lint_deck.mc_spelling_twins({'correct': correct, 'near': wrong}))

    with TemporaryDirectory() as root, patch.object(lint_deck, 'PACKS', Path(root)):
        pack = Path(root) / 'test.json'
        # Isolate each rule to check that it fails the ordinary lint run.
        del syn['mc']
        pack.write_text(json.dumps({'cards': [syn]}), encoding='utf-8')
        with patch('sys.argv', ['lint_deck.py']), redirect_stdout(io.StringIO()) as output:
            assert lint_deck.main() == 1
            assert 'TILE_ACCENT_TWIN | 2' in output.getvalue()
        syn['syn']['wrong'] = ['ano']
        syn['mc'] = {'de_es': {'correct': '¿Cabe aquí?', 'wrong2': '¿Cave aquí?'}}
        pack.write_text(json.dumps({'cards': [syn]}), encoding='utf-8')
        with patch('sys.argv', ['lint_deck.py']), redirect_stdout(io.StringIO()) as output:
            assert lint_deck.main() == 1
            assert 'TILE_ACCENT_TWIN | 0' in output.getvalue()
            assert 'MC_SPELLING_TWIN | 1' in output.getvalue()
        syn['mc'] = {'de_es': {'correct': 'trabaje', 'near': 'trabajé'}}
        pack.write_text(json.dumps({'cards': [syn]}), encoding='utf-8')
        with patch('sys.argv', ['lint_deck.py']), redirect_stdout(io.StringIO()) as output:
            assert lint_deck.main() == 0
            assert 'TILE_ACCENT_TWIN | 0' in output.getvalue()
            assert 'MC_SPELLING_TWIN | 0' in output.getvalue()
        with patch('sys.argv', ['lint_deck.py', '--strict']), redirect_stdout(io.StringIO()):
            assert lint_deck.main() == 1
    print('PASS TILE_ACCENT_TWIN and MC_SPELLING_TWIN findings and exit status')


if __name__ == '__main__':
    main()
