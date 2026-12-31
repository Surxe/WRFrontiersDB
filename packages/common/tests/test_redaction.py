import base64
import io
import logging
import unittest
from unittest import mock
from urllib.parse import quote, quote_plus

from loguru import logger

from wrfdb_common import redaction
from wrfdb_common.redaction import MASK, RedactedStream, Redactor

SECRET = "p@ss wörd/+'&\"\\1234"


class TestRedactor(unittest.TestCase):
    def setUp(self):
        self.redactor = Redactor()
        self.redactor.add(SECRET)

    def test_redact_without_secrets_changes_nothing(self):
        self.assertEqual(Redactor().redact("text"), "text")
        empty = Redactor()
        empty.add("")
        self.assertEqual(empty.redact("text"), "text")

    def test_redact_plain_and_encoded_forms(self):
        for form in (SECRET, quote(SECRET), quote(SECRET, safe=""), quote_plus(SECRET), repr(SECRET)[1:-1]):
            self.assertEqual(self.redactor.redact(f"https://x/?key={form}&y"), f"https://x/?key={MASK}&y")

    def test_redact_base64_at_every_position(self):
        for user in ("", "a", "ab", "abc", "x-access-token"):
            header = base64.b64encode(f"{user}:{SECRET}:end".encode()).decode()
            redacted = self.redactor.redact(header)
            self.assertIn(MASK, redacted, user)
            self.assertLess(len(redacted.replace(MASK, "")), len(header) - len(SECRET), user)

    def test_redact_secret_that_contains_another(self):
        self.redactor.add("p@ss")
        self.assertEqual(self.redactor.redact(f"{SECRET} p@ss"), f"{MASK} {MASK}")

    def test_known_gap_secret_over_two_lines(self):
        """What the filter cannot do (G-0022-8), so that nobody relies on it."""
        split = SECRET[:9] + "\n" + SECRET[9:]
        self.assertEqual(self.redactor.redact(split), split)


class TestRedactedStream(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(redaction, "_loaded", Redactor())
        patcher.start()
        self.addCleanup(patcher.stop)
        redaction.add_secret(SECRET)
        self.output = io.StringIO()

    def fail(self, log):  # type: ignore[override]
        password = SECRET
        try:
            raise RuntimeError(f"login with {password}")
        except RuntimeError:
            log(f"failed for {password}")

    def check(self):
        text = self.output.getvalue()
        self.assertIn("RuntimeError: login with " + MASK, text)
        self.assertIn("failed for " + MASK, text)
        self.assertNotIn(SECRET, text)
        self.assertNotIn(repr(SECRET)[1:-1], text)

    def test_loguru_message_and_traceback(self):
        logger.remove()  # also the default one, which prints
        sink = logger.add(RedactedStream(self.output), diagnose=True, backtrace=True)
        try:
            self.fail(logger.exception)
        finally:
            logger.remove(sink)
        self.check()

    def test_standard_logging_message_and_traceback(self):
        log = logging.Logger("test")
        log.addHandler(logging.StreamHandler(RedactedStream(self.output)))
        self.fail(log.exception)
        self.check()
