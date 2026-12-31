import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from pydantic import ValidationError

from wrfdb_common import redaction
from wrfdb_common.redaction import MASK, Redactor
from wrfdb_common.settings import DiscordSettings, RunReportSettings, SteamSettings
from wrfdb_common.settings_docs import README_FILE, updated


class SettingsCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.secrets_dir = Path(folder.name)
        for patcher in (
            mock.patch.dict(os.environ, clear=True),
            mock.patch.object(redaction, "_loaded", Redactor()),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def write(self, **secrets: str):
        for name, value in secrets.items():
            (self.secrets_dir / name).write_text(value)

    def load(self, settings_class):
        return settings_class(_secrets_dir=self.secrets_dir)


class TestSecrets(SettingsCase):
    def test_secret_is_read_from_its_file(self):
        self.write(steam_username="user-name", steam_password="hunter2-long\n")
        steam = self.load(SteamSettings)
        self.assertEqual(steam.steam_password.get_secret_value(), "hunter2-long")
        self.assertNotIn("hunter2", f"{steam} {steam!r}")

    def test_loaded_secret_is_masked(self):
        self.write(steam_username="user-name", steam_password="hunter2-long")
        self.load(SteamSettings)
        self.assertEqual(redaction.redact("login user-name hunter2-long"), f"login {MASK} {MASK}")

    def test_missing_secret_is_named_without_showing_the_others(self):
        self.write(steam_username="user-name")
        with self.assertRaises(ValidationError) as caught:
            self.load(SteamSettings)
        self.assertIn("steam_password", str(caught.exception))
        self.assertNotIn("user-name", str(caught.exception))

    def test_empty_secret_is_refused(self):
        self.write(steam_username="user-name", steam_password="\n")
        with self.assertRaises(ValidationError):
            self.load(SteamSettings)

    def test_secret_in_the_environment_is_refused_without_showing_it(self):
        self.write(steam_username="user-name", steam_password="hunter2-long")
        os.environ["STEAM_PASSWORD"] = "from-environment"
        with self.assertRaises(ValueError) as caught:
            self.load(SteamSettings)
        self.assertIn("STEAM_PASSWORD", str(caught.exception))
        self.assertNotIn("from-environment", str(caught.exception))


class TestVariables(SettingsCase):
    def test_default_and_environment(self):
        self.write(smtp_user="a-user", smtp_password="a-password", email_to="a-recipient")
        os.environ.update(SMTP_PORT="25", SMTP_HOST="")
        report = self.load(RunReportSettings)
        self.assertEqual((report.smtp_host, report.smtp_port), ("smtp.gmail.com", 25))

    def test_guild_ids_are_comma_separated(self):
        self.write(discord_bot_token="a-long-token")
        self.assertEqual(self.load(DiscordSettings).guild_ids, ())
        os.environ["GUILD_IDS"] = "12, 34"
        self.assertEqual(self.load(DiscordSettings).guild_ids, (12, 34))


class TestDocs(unittest.TestCase):
    def test_readme_is_current(self):
        readme = README_FILE.read_text(encoding="utf-8")
        self.assertEqual(readme, updated(readme), "run: python -m wrfdb_common.settings_docs")
