import unittest
from unittest.mock import patch

from wrfdb_exporter import utils


class TestGetPlatformKey(unittest.TestCase):
    def test_release_names(self):
        for machine, key in {
            "x86_64": "linux-x64",
            "AMD64": "linux-x64",
            "aarch64": "linux-arm64",
            "arm64": "linux-arm64",
            "armv7l": "linux-arm",
        }.items():
            with self.subTest(machine=machine), patch.object(utils.platform, "machine", return_value=machine):
                self.assertEqual(utils.get_platform_key(), key)


if __name__ == "__main__":
    unittest.main()
