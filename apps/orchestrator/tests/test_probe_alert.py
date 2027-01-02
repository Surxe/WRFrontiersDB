"""wrfdb_orchestrator.probe_alert: when the probe's failures are emailed. No network."""

from __future__ import annotations

import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from wrfdb_orchestrator import alerts, probe_alert
from wrfdb_orchestrator.probe_alert import FAILURES_BEFORE_EMAIL, REPEAT_SECONDS, FailureLog


class TestFailureLog(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.failures_file = Path(tmp.name) / "data" / "failures.json"
        self.log = FailureLog(self.failures_file)
        patcher = mock.patch.object(probe_alert, "send_email", return_value=True)
        self.mock_send = patcher.start()
        self.addCleanup(patcher.stop)

    def fail_probe(self, times=1, **kwargs):
        for _ in range(times):
            self.log.failed("no connection", **kwargs)

    def test_failed_emails_once_at_the_limit(self):
        self.fail_probe(FAILURES_BEFORE_EMAIL - 1)
        self.mock_send.assert_not_called()
        self.fail_probe(10)
        self.mock_send.assert_called_once()
        body = self.mock_send.call_args.args[1]
        self.assertIn("no connection", body)
        self.assertIn(f"{FAILURES_BEFORE_EMAIL} time(s)", body)

    def test_failed_urgent_emails_at_once(self):
        self.fail_probe(urgent=True)
        self.fail_probe(urgent=True)
        self.mock_send.assert_called_once()

    def test_failed_emails_again_after_a_day(self):
        self.fail_probe(urgent=True)
        with mock.patch.object(probe_alert.time, "time", return_value=time.time() + REPEAT_SECONDS + 1):
            self.fail_probe(2)
        self.assertEqual(self.mock_send.call_count, 2)

    def test_failed_email_not_sent_is_tried_again(self):
        self.mock_send.return_value = False
        self.fail_probe(FAILURES_BEFORE_EMAIL + 1)
        self.assertEqual(self.mock_send.call_count, 2)

    def test_worked_starts_the_count_again_without_an_email(self):
        self.fail_probe(FAILURES_BEFORE_EMAIL - 1)
        self.log.worked()
        self.fail_probe(FAILURES_BEFORE_EMAIL - 1)
        self.mock_send.assert_not_called()

    def test_worked_says_so_once_after_an_email(self):
        self.fail_probe(FAILURES_BEFORE_EMAIL)
        self.log.worked()
        self.log.worked()
        self.assertEqual(self.mock_send.call_count, 2)
        self.assertIn("works again", self.mock_send.call_args.args[0])

    def test_failed_unreadable_file_counts_from_zero(self):
        self.failures_file.parent.mkdir()
        self.failures_file.write_text("{")
        self.fail_probe(FAILURES_BEFORE_EMAIL)
        self.mock_send.assert_called_once()


class TestSendEmail(unittest.TestCase):
    def test_send_email_not_configured(self):
        with mock.patch.dict(os.environ, clear=True):
            self.assertFalse(probe_alert.send_email("s", "b"))

    def test_send_email_uses_the_environment_and_a_timeout(self):
        env = {"SMTP_USER": "from@x.com", "SMTP_PASSWORD": "pw", "EMAIL_TO": "to@y.com", "SMTP_HOST": ""}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(alerts.smtplib, "SMTP") as mock_smtp:
            self.assertTrue(probe_alert.send_email("subject", "body"))
        mock_smtp.assert_called_once_with("smtp.gmail.com", 587, timeout=probe_alert.SMTP_TIMEOUT_SECONDS)
        message = mock_smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
        self.assertEqual((message["Subject"], message["To"]), ("subject", "to@y.com"))

    def test_send_email_failure_does_not_raise(self):
        env = {"SMTP_USER": "from@x.com", "SMTP_PASSWORD": "pw", "EMAIL_TO": "to@y.com"}
        with (
            mock.patch.dict(os.environ, env, clear=True),
            mock.patch.object(alerts.smtplib, "SMTP", side_effect=OSError),
        ):
            self.assertFalse(probe_alert.send_email("s", "b"))


if __name__ == "__main__":
    unittest.main()
