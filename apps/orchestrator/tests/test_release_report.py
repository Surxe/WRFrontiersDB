import contextlib
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from wrfdb_common import redaction
from wrfdb_common.redaction import MASK, Redactor
from wrfdb_common.settings import RunReportSettings

from wrfdb_orchestrator import release_report
from wrfdb_orchestrator.gate import Result
from wrfdb_orchestrator.logging_stream import RunLogger
from wrfdb_orchestrator.release_report import (
    CACHED,
    FAILED,
    RAN,
    UNCHANGED,
    ReleaseReport,
    StageOutput,
    deliver,
    load_email_settings,
)


class ReportCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp_dir = Path(temp.name)
        for patcher in (
            mock.patch.object(redaction, "_loaded", Redactor()),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            patcher.__enter__()
            self.addCleanup(patcher.__exit__, None, None, None)
        self.runlog = RunLogger(self.temp_dir / "logs", "INFO")

    def report(self, environment: str = "production") -> ReleaseReport:
        report = ReleaseReport(self.runlog, environment, {"Release": "2026-12-22.1", "Code": "abc"})
        report.finalize("PASSED the gate")
        return report


class TestStageOutput(ReportCase):
    def test_each_stage_that_ran_has_its_log(self):
        redaction.add_secret("hunter2-long")
        output = StageOutput(self.runlog)
        for line in (
            "Stage 'download' didn't change, skipping",
            "Stage 'export' is cached - skipping run, checking out outputs",
            "Running stage 'parse':",
            "> python -m wrfdb_parser",
            "WARNING | a:b:1 - hunter2-long",
            "",
            "Running stage 'images':",
            "ERROR: failed to reproduce 'images': failed to run: x, exited with 1",
        ):
            output(line + "\n")
        output.close()
        self.assertEqual(
            {name: stage.outcome for name, stage in output.stages.items()},
            {"download": UNCHANGED, "export": CACHED, "parse": RAN, "images": FAILED},
        )
        self.assertEqual(output.failed, "images")
        self.assertEqual(len(output.last_lines), 2)  # not of the stage before
        self.assertEqual([stage for stage, _ in self.runlog.stage_logs], ["parse", "images"])
        self.assertIn(f"WARNING | a:b:1 - {MASK}", self.runlog.stage_logs[0][1].read_text())

    def test_forced_stage_that_comes_by_again_still_ran(self):
        output = StageOutput(self.runlog)
        output("Running stage 'parse':\n")
        output("Stage 'parse' didn't change, skipping\n")
        self.assertEqual(output.stages["parse"].outcome, RAN)

    def test_failure_before_any_stage(self):
        output = StageOutput(self.runlog)
        output("ERROR: failed to reproduce 'mapper': missing data 'source'\n")
        self.assertEqual((output.failed, output.stages["mapper"].outcome), ("mapper", FAILED))
        self.assertEqual(StageOutput(self.runlog).failed, "DVC")


class TestReleaseReport(ReportCase):
    def test_subject_is_one_short_line_and_names_the_environment(self):
        report = self.report("staging")
        self.assertEqual(report.subject(), "[staging] WRFrontiersDB 2026-12-22.1 - PASSED the gate")
        report.finalize("STOPPED: one\ntwo " + "x" * 300)
        self.assertTrue(report.subject().startswith("[staging] WRFrontiersDB 2026-12-22.1 - STOPPED: one two xxx"))
        self.assertEqual(len(report.subject()), 150)

    def test_body_has_the_gate_the_objects_and_the_state(self):
        report = self.report()
        report.gate = Result("2026-12-22.1", "2026-12-15.2", {}, accepted=["texts"], accepted_by="someone")
        report.gate.failed = {"texts": ["no text a"], "images": [f"no image {i}" for i in range(12)]}
        report.gate.objects = {"Module": {"added": ["Gun"], "removed": [], "changed": ["A", "B"]}}
        report.state_changes = {
            "slug_history": {"entries": 9, "added": 2, "changed": 0, "removed": 0},
            "news_posts": {"entries": 9, "added": 0, "changed": 0, "removed": 0},
        }
        for text in (report.body(), report.body_html()):
            self.assertIn("2026-12-15.2", text)
            self.assertIn("texts (1), ACCEPTED by someone", text)
            self.assertIn("images (12)", text)
            self.assertIn("... and 2 more in gate.json", text)
            self.assertIn("Module  1      0        2", text)
            self.assertIn("Module Gun", text)
            self.assertIn("slug_history  2      0        0", text)
            self.assertNotIn("news_posts", text)

    def test_report_of_a_release_that_stopped_at_once(self):
        body = self.report().body()
        self.assertIn("(no steps ran)", body)
        self.assertNotIn("Failed checks", body)


class TestDeliver(ReportCase):
    def settings(self) -> RunReportSettings:
        for name, value in (("smtp_user", "sender@test"), ("smtp_password", "hunter2-long"), ("email_to", "me@test")):
            (self.temp_dir / name).write_text(value)
        with mock.patch.dict(os.environ, clear=True):
            return RunReportSettings(_secrets_dir=self.temp_dir)  # pyright: ignore[reportCallIssue]

    def test_report_is_written_and_sent_without_secrets(self):
        settings = self.settings()
        report = self.report()
        report.finalize("STOPPED: login with hunter2-long")
        with mock.patch.object(release_report, "SMTP") as mock_smtp:
            self.assertTrue(deliver(report, settings))
        server = mock_smtp.return_value.__enter__.return_value
        server.login.assert_called_once_with("sender@test", "hunter2-long")
        message = server.send_message.call_args.args[0]
        self.assertEqual(message["To"], "me@test")
        self.assertNotIn("hunter2", message.as_string())
        self.assertIn(MASK, (report.run_dir / "report.txt").read_text())

    def test_without_settings_it_is_only_written(self):
        report = self.report()
        self.assertFalse(deliver(report, None))
        self.assertTrue((report.run_dir / "report.txt").is_file())

    def test_failure_to_send_is_not_raised(self):
        with mock.patch.object(release_report, "SMTP", side_effect=TimeoutError):
            self.assertFalse(deliver(self.report(), self.settings()))
        with mock.patch.object(ReleaseReport, "body", side_effect=KeyError):
            self.assertFalse(deliver(self.report(), None))

    def test_settings_that_are_not_there_or_wrong_give_none(self):
        for variables in ({}, {"SMTP_PASSWORD": "in-the-environment"}):
            with mock.patch.dict(os.environ, variables, clear=True):
                self.assertIsNone(load_email_settings())


if __name__ == "__main__":
    unittest.main()
