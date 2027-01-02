import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from wrfdb_models.release import ENVIRONMENTS

from wrfdb_common.profiles import Bucket, Folder, Profile, ProfileError, load_profile

DEPLOY_DIR = Path(__file__).resolve().parents[3] / "deploy"

STAGING_BUCKETS = {
    "DATABASES_STORE": "bucket:wrfdb-staging-databases",
    "ASSETS_STORE": "bucket:wrfdb-staging-assets",
    "PRODUCTION_DATABASES_STORE": "bucket:wrfdb-production-databases",
}


def checked_in(environment: str) -> dict[str, str]:
    lines = (DEPLOY_DIR / environment / "settings.env").read_text().splitlines()
    return dict(line.split("=", 1) for line in lines if line and not line.startswith("#"))


class ProfileCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()

    def load(self, name: str, variables: dict[str, str]) -> Profile:
        with mock.patch.dict(os.environ, variables, clear=True):
            return load_profile(name, self.root)

    def assert_refused(self, message: str, name: str, variables: dict[str, str]) -> None:
        with self.assertRaisesRegex(ProfileError, message):
            self.load(name, variables)


class TestCheckedInSettings(ProfileCase):
    def test_every_environment_has_a_valid_profile(self):
        self.assertEqual(sorted(d.name for d in DEPLOY_DIR.iterdir() if d.is_dir()), sorted(ENVIRONMENTS))
        for name in ENVIRONMENTS:
            profile = self.load(name, checked_in(name))
            self.assertEqual(profile.databases, Folder(self.root / "databases" / name))
            self.assertEqual(profile.assets, Folder(self.root / "assets" / name))
            self.assertEqual(profile.production_databases, Folder(self.root / "databases" / "production"))

    def test_settings_of_another_environment_are_refused(self):
        for name in ENVIRONMENTS:
            for other in set(ENVIRONMENTS) - {name}:
                with self.subTest(name, settings=other):
                    self.assert_refused("DATABASES_STORE is the folder", name, checked_in(other))


class TestLoadProfile(ProfileCase):
    def test_buckets(self):
        profile = self.load("staging", STAGING_BUCKETS)
        self.assertEqual(profile.databases, Bucket("wrfdb-staging-databases"))
        self.assertEqual(profile.production_databases, Bucket("wrfdb-production-databases"))

    def test_bucket_that_is_not_its_own_is_refused(self):
        for variable, value in (
            ("DATABASES_STORE", "bucket:wrfdb-production-databases"),
            ("DATABASES_STORE", "bucket:wrfdb-staging-assets"),  # public
            ("DATABASES_STORE", "bucket:databases"),
            ("ASSETS_STORE", "bucket:wrfdb-production-assets"),
            ("PRODUCTION_DATABASES_STORE", "bucket:wrfdb-staging-databases"),
        ):
            with self.subTest(variable, value=value):
                self.assert_refused(f"^{variable} is the bucket", "staging", STAGING_BUCKETS | {variable: value})

    def test_folder_that_leads_to_another_environments_is_refused(self):
        (self.root / "databases" / "production").mkdir(parents=True)
        (self.root / "databases" / "dev").symlink_to("production")
        self.assert_refused("databases/production, but dev's", "dev", checked_in("dev"))
        up = {"DATABASES_STORE": "folder:databases/staging/../production"}
        self.assert_refused("databases/production, but staging's", "staging", STAGING_BUCKETS | up)

    def test_folder_outside_the_root_is_accepted_by_its_name(self):
        profile = self.load("dev", checked_in("dev") | {"ASSETS_STORE": "folder:/elsewhere/assets/dev"})
        self.assertEqual(profile.assets, Folder(Path("/elsewhere/assets/dev")))

    def test_dev_never_writes_to_a_bucket(self):
        for variable, value in (("DATABASES_STORE", "wrfdb-dev-databases"), ("ASSETS_STORE", "wrfdb-dev-assets")):
            self.assert_refused("only to folders", "dev", checked_in("dev") | {variable: f"bucket:{value}"})
        reads = {"PRODUCTION_DATABASES_STORE": "bucket:wrfdb-production-databases"}
        self.load("dev", checked_in("dev") | reads)

    def test_missing_settings_are_named(self):
        self.assert_refused("DATABASES_STORE, ASSETS_STORE not set: load deploy/dev/settings.env", "dev", {})
        variables = {k: v for k, v in STAGING_BUCKETS.items() if not k.startswith("PRODUCTION")}
        self.assert_refused("^PRODUCTION_DATABASES_STORE not set", "staging", variables)

    def test_production_has_one_store_of_databases(self):
        other = {"PRODUCTION_DATABASES_STORE": "bucket:wrfdb-production-databases"}
        self.assert_refused("is not DATABASES_STORE", "production", checked_in("production") | other)

    def test_malformed_destination_is_refused(self):
        for value in ("databases/staging", "folder:", "s3:wrfdb-staging-databases"):
            with self.subTest(value):
                self.assert_refused("must be folder:", "staging", STAGING_BUCKETS | {"DATABASES_STORE": value})

    def test_unknown_profile_is_refused(self):
        self.assert_refused("no profile 'prod'", "prod", {})


if __name__ == "__main__":
    unittest.main()
