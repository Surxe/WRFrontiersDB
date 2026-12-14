import os
import sys
import types
import unittest
from unittest import mock

os.environ['SHOULD_PARSE'] = 'false'
os.environ.setdefault('EXPORT_DIR', '/tmp/test_export')
os.environ.setdefault('OUTPUT_DIR', '/tmp/test_output')

src_path = os.path.join(os.path.dirname(__file__), '..', '..', 'src')
parse_path = os.path.join(src_path, 'parse')
# As in run.py, 'parse' must be the src/parse package, not src/parse/parse.py
if not hasattr(sys.modules.get('parse'), '__path__'):
    parse_pkg = types.ModuleType('parse')
    parse_pkg.__path__ = [parse_path]
    sys.modules['parse'] = parse_pkg
sys.path.insert(0, src_path)
sys.path.insert(0, parse_path)

from parsers.localization import Localization  # noqa: E402
from parsers.localization_table import parse_localization  # noqa: E402


class TestParseLocalizationNamespace(unittest.TestCase):
    """A dot-less TableId names its namespace without the ST_ prefix (ST_C_Currencies ->
    C_Currencies), except for tables whose namespace keeps it (ST_VO_RobotAI, the
    power-up capture messages)."""

    def setUp(self):
        patch = mock.patch.dict(Localization.objects, clear=True)
        patch.start()
        self.addCleanup(patch.stop)
        Localization('en', {
            'C_Currencies': {'Gold': 'Gold'},
            'ST_VO_RobotAI': {'vo_rai_fmd_shield_restored_prwup': 'Shield restored'},
        })

    def test_strips_prefix_when_that_namespace_exists(self):
        self.assertEqual(
            parse_localization({'TableId': 'ST_C_Currencies', 'Key': 'Gold'}),
            {'Key': 'Gold', 'TableNamespace': 'C_Currencies', 'en': 'Gold'},
        )

    def test_keeps_prefix_when_only_that_namespace_exists(self):
        self.assertEqual(
            parse_localization({'TableId': 'ST_VO_RobotAI', 'Key': 'vo_rai_fmd_shield_restored_prwup'}),
            {
                'Key': 'vo_rai_fmd_shield_restored_prwup',
                'TableNamespace': 'ST_VO_RobotAI',
                'en': 'Shield restored',
            },
        )

    def test_unknown_table_still_strips_prefix(self):
        result = parse_localization({'TableId': 'ST_Missing', 'Key': 'k'})
        self.assertEqual(result['TableNamespace'], 'Missing')
        self.assertEqual(result['en'], 'k')


if __name__ == '__main__':
    unittest.main()
