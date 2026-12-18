#!/usr/bin/env python3
import io
import json
from contextlib import redirect_stdout
from copy import deepcopy
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1]
ROOT = TOOLS.parent
sys.path.insert(0, str(TOOLS))

import build_packs
from pack_toml import parse_toml_pack, to_v1_card, to_v2_pack, validate_toml_pack


class PackTomlTests(unittest.TestCase):
    def setUp(self):
        self.pilot = TOOLS / 'pilot' / 'themen-bus-pilot.toml'
        self.parsed, errors = parse_toml_pack(self.pilot)
        self.assertEqual(errors, [])
        verbs = self.read_json(ROOT / 'data' / 'packs' / 'verben-01.json')
        self.verb_ids = {card['id'] for card in verbs['cards'] if card['kind'] == 'konjugation'}

    @staticmethod
    def read_json(path):
        return json.loads(path.read_text(encoding='utf-8'))

    def test_pilot_extends_exact_legacy_cards(self):
        cards = self.parsed['cards']
        self.assertEqual(len(cards), 6)
        existing = self.read_json(ROOT / 'data' / 'packs' / 'themen-bus.json')
        self.assertNotIn('schemaVersion', existing)
        by_id = {card['id']: card for card in existing['cards']}
        for card, localized in zip(cards, to_v2_pack(self.parsed)['cards'], strict=True):
            with self.subTest(card=card['id']):
                expected = to_v1_card(card)
                expected['i18n'] = {'en': localized['i18n']['en']}
                self.assertEqual(expected, by_id[card['id']])
        self.assertTrue(any(card['type'] == 'Wendung' for card in cards))
        self.assertTrue(any(card['i18n']['de'].get('literal') for card in cards))

    def test_pilot_english_and_verb_refs(self):
        self.assertEqual(validate_toml_pack(self.parsed, self.verb_ids), [])
        theme = self.parsed['theme']
        self.assertEqual(theme['id'], 'bus')
        self.assertEqual(len(theme['verb_form_ids']), 3)
        self.assertTrue(set(theme['verb_form_ids']) <= self.verb_ids)
        self.assertTrue(theme['i18n']['en']['focus'])
        for card in self.parsed['cards']:
            with self.subTest(card=card['id']):
                english, german = (card['i18n'][lang] for lang in ('en', 'de'))
                self.assertNotEqual(english['meaning'], german['meaning'])
                self.assertTrue(all(sentence['en'] for sentence in [card['anchor'], *card['alts']]))
                self.assertTrue(all(english['mc']['es_en'][slot] for slot in ('correct', 'near', 'wrong', 'wrong2')))
                for field in ('note', 'origin', 'literal'):
                    if field in german:
                        self.assertNotEqual(english[field], german[field])

    def test_validation_failures(self):
        broken = deepcopy(self.parsed)
        broken['schema_version'] = 9
        broken['theme']['verb_form_ids'] = ['v-missing']
        first = broken['cards'][0]
        del first['anchor']['es'], first['alts'][0]['de'], first['i18n']['de']['meaning']
        del first['i18n']['en']['mc']['es_en']['wrong2']
        first['anchor']['en'] = 'The ]] malformed [[stop.'
        broken['cards'].append(deepcopy(first))
        errors = '\n'.join(validate_toml_pack(broken, self.verb_ids))
        for message in ('schema_version', 'duplicate card id', 'anchor.es', 'alts[0].de', 'i18n.de.meaning',
                        'theme.verb_form_ids: unknown card ID v-missing', 'mc.es_en', 'unbalanced [[marker]]'):
            self.assertIn(message, errors)

    def test_v2_output_is_deterministic_and_keeps_spanish_shared(self):
        before = deepcopy(self.parsed)
        output = to_v2_pack(self.parsed)
        parsed_again, errors = parse_toml_pack(self.pilot)
        self.assertEqual(errors, [])
        self.assertEqual(json.dumps(output, ensure_ascii=False), json.dumps(to_v2_pack(parsed_again), ensure_ascii=False))
        self.assertEqual(self.parsed, before)
        self.assertEqual((output['format'], output['schemaVersion']), ('calichino.pack', 2))
        for source, card in zip(self.parsed['cards'], output['cards'], strict=True):
            self.assertEqual(card['anchor'], {'es': source['anchor']['es']})
            self.assertEqual(card['alts'], [{'es': sentence['es']} for sentence in source['alts']])
            self.assertEqual(card['mc']['de_es'], source['i18n']['de']['mc']['de_es'])
            self.assertEqual(card['i18n']['de']['meaning'], source['i18n']['de']['meaning'])
            self.assertEqual(card['i18n']['en']['anchor'], source['anchor']['en'])
            self.assertEqual(card['i18n']['en']['mc'], source['i18n']['en']['mc'])

    def test_check_generated_matches_committed_bytes(self):
        result = subprocess.run([sys.executable, '-B', str(TOOLS / 'build_packs.py'), '--check-generated'],
                                cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_builder_discovers_toml_and_reports_drift(self):
        text = self.pilot.read_text(encoding='utf-8')
        header, first, *_ = text.split('[[cards]]')
        header = header.replace('pack = "themen-bus"', 'pack = "test-toml"')
        first = (first.replace('t-la-parada', 't-toml-test').replace('term = "la parada"', 'term = "la prueba TOML"')
                 .replace('Me bajo en la próxima', 'Me bajo siempre en la próxima'))
        with TemporaryDirectory() as directory:
            root = Path(directory)
            src, out = root / 'src', root / 'data'
            shutil.copytree(TOOLS / 'src', src)
            (src / 'test-toml.toml').write_text(header + '[[cards]]' + first, encoding='utf-8')
            with patch.object(build_packs, 'SRC', src), patch.object(build_packs, 'OUT', out), redirect_stdout(io.StringIO()):
                with patch.object(sys, 'argv', ['build_packs.py']):
                    build_packs.main()
                index = self.read_json(out / 'index.json')
                card = self.read_json(out / 'packs' / 'test-toml.json')['cards'][0]
                theme = next(theme for theme in index['themes'] if theme['id'] == 'bus')
                self.assertEqual(index['format'], 'calichino.index')
                self.assertEqual(theme['verbFormIds'], self.parsed['theme']['verb_form_ids'])
                self.assertEqual(card['i18n']['en']['meaning'], 'bus stop')
                self.assertEqual(card['themes'], ['bus'])
                with patch.object(sys, 'argv', ['build_packs.py', '--check-generated']):
                    build_packs.main()
                    (out / 'index.json').write_bytes(b'{}')
                    with self.assertRaises(SystemExit) as error:
                        build_packs.main()
                    self.assertEqual(error.exception.code, 1)


if __name__ == '__main__':
    unittest.main()
