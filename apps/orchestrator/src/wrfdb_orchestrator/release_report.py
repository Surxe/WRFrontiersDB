"""The report of a data release: what ran, what the gate said, what changes, whether it is live (ADR-0024, G-0024-2).

It is the patch-day report (`report.py`) with other contents: the counts of warnings, the logs and
the email (`alerts.py`) are shared.
"""

from __future__ import annotations

import re
import time
from collections import deque
from collections.abc import Iterable
from dataclasses import dataclass
from functools import partial
from smtplib import SMTP
from typing import TextIO

from loguru import logger
from wrfdb_common.redaction import redact
from wrfdb_common.settings import RunReportSettings

from wrfdb_orchestrator.alerts import EmailAlerter, EmailConfig
from wrfdb_orchestrator.gate import Result
from wrfdb_orchestrator.logging_stream import RunLogger
from wrfdb_orchestrator.report import RunReport

SHOWN = 10
"""Lines for each check or note; gate.json has all."""
SHOWN_OBJECTS = 40
SUBJECT_LENGTH = 150
LAST_LINES = 25
LINE_LENGTH = 300

_STAGE = re.compile(r"Running stage '(?P<ran>[\w-]+)':|Stage '(?P<reused>[\w-]+)' (?P<how>didn't change|is cached)")
_FAILED = re.compile(r"ERROR: failed to reproduce '(?P<stage>[\w-]+)'")
RAN, UNCHANGED, CACHED, FAILED = "ran", "reused, unchanged", "reused from the cache", "FAILED"


@dataclass
class Stage:
    outcome: str
    seconds: float = 0


class StageOutput:
    """Takes DVC's output line by line: notes what became of each stage, and gives every stage
    that ran its own log file."""

    def __init__(self, runlog: RunLogger) -> None:
        self.stages: dict[str, Stage] = {}
        self.last_lines: deque[str] = deque(maxlen=LAST_LINES)
        """Of the stage that runs, or ran last: why it failed."""
        self._runlog = runlog
        self._log: TextIO | None = None
        self._running: Stage | None = None
        self._started = 0.0

    def __call__(self, line: str) -> None:
        line = redact(line.rstrip("\n"))
        if header := _STAGE.match(line):
            self.close()
            if name := header["ran"]:
                self._running = self.stages[name] = Stage(RAN)
                self._started = time.monotonic()
                self.last_lines.clear()
                self._log = self._runlog.stage_log_path(name).open("w", encoding="utf-8")
            else:
                # After a forced run, the stage comes by a second time as unchanged.
                outcome = UNCHANGED if header["how"] == "didn't change" else CACHED
                self.stages.setdefault(header["reused"], Stage(outcome))
        elif failed := _FAILED.match(line):
            self.stages.setdefault(failed["stage"], Stage(FAILED)).outcome = FAILED
        if self._log is None:
            logger.info(line)
        else:
            print(line, flush=True)
            self._log.write(line + "\n")
            if line.strip():
                self.last_lines.append(line[:LINE_LENGTH])
            self._log.flush()

    def close(self) -> None:
        if self._running is not None:
            self._running.seconds = time.monotonic() - self._started
        if self._log is not None:
            self._log.close()
        self._log = self._running = None

    @property
    def failed(self) -> str:
        return next((name for name, stage in self.stages.items() if stage.outcome == FAILED), "DVC")


class ReleaseReport(RunReport):
    title = "WRFrontiersDB release report"
    approx_note = "these stages log without levels, so their counts are a text scan."

    def __init__(self, runlog: RunLogger, environment: str, facts: dict[str, str]) -> None:
        super().__init__(runlog)
        self.environment = environment
        self.release = facts.get("Release", "")
        self.known = facts
        """Label to value, for the head of the report."""
        self.stages: dict[str, Stage] = {}
        self.gate: Result | None = None
        self.promoted = False
        self.state_changes: dict[str, dict[str, int]] = {}
        """As `apps/db-build` reports them: table to how many entries were added and so on."""
        self.next_steps: list[str] = []
        self.last_lines: list[str] = []
        """Of the stage that failed."""

    def subject(self) -> str:
        mark = "" if self.environment == "production" else f"[{self.environment}] "
        # A subject is one line.
        text = " ".join(redact(f"{mark}WRFrontiersDB {self.release} - {self.result}").split())
        return text if len(text) <= SUBJECT_LENGTH else text[: SUBJECT_LENGTH - 3] + "..."

    def facts(self) -> list[tuple[str, str]]:
        facts = [("Environment", self.environment), *self.known.items()]
        if self.gate is not None:
            facts.append(("Compared with", self.gate.compared_with or "nothing: production has no release yet"))
        return facts

    def details(self) -> list[tuple[str, list[str]]]:
        sections = [
            ("What now", self.next_steps),
            ("Stages", _table([[n, s.outcome, _duration(s.seconds)] for n, s in self.stages.items()])),
        ]
        sections.append(("The end of the failed stage's log", self.last_lines))
        if self.gate is not None:
            sections += [
                ("Failed checks", self._failed_checks(self.gate)),
                ("Objects, against production", self._objects(self.gate)),
            ]
        sections.append(("State", self._state()))
        if self.gate is not None:
            sections.append(("Notes", _groups((f"{n} ({len(found)})", found) for n, found in self.gate.notes.items())))
        return [section for section in sections if section[1]] + super().details()

    def body(self) -> str:
        return redact(super().body())

    def body_html(self) -> str:
        return redact(super().body_html())

    @staticmethod
    def _failed_checks(gate: Result) -> list[str]:
        if not gate.failed:
            return ["none"]
        return _groups(
            (f"{check} ({len(found)})" + (f", ACCEPTED by {gate.accepted_by}" if check in gate.accepted else ""), found)
            for check, found in gate.failed.items()
        )

    @staticmethod
    def _objects(gate: Result) -> list[str]:
        if gate.compared_with is None:
            return []
        if not gate.objects:
            return ["no difference"]
        kinds = ("added", "removed", "changed")
        lines = _table([["", *kinds], *([t, *(str(len(of[k])) for k in kinds)] for t, of in gate.objects.items())])
        for kind in ("added", "removed"):
            ids = [f"{type_name} {i}" for type_name, of in gate.objects.items() for i in of[kind]]
            if ids:
                lines += [f"{kind}:", *_capped(ids, SHOWN_OBJECTS)]
        return lines

    def _state(self) -> list[str]:
        kinds = ("added", "changed", "removed")
        changed = {name: found for name, found in self.state_changes.items() if any(found[k] for k in kinds)}
        if not changed:
            return ["nothing changed"] if self.state_changes else []
        return _table([["", *kinds], *([name, *(str(found[k]) for k in kinds)] for name, found in changed.items())])


def _table(rows: list[list[str]]) -> list[str]:
    widths = [max(map(len, column)) for column in zip(*rows, strict=True)]
    return ["  ".join(cell.ljust(width) for cell, width in zip(row, widths, strict=True)).rstrip() for row in rows]


def _groups(groups: Iterable[tuple[str, list[str]]]) -> list[str]:
    return [line for heading, found in groups for line in (heading, *_capped(found, SHOWN))]


def _capped(lines: list[str], shown: int) -> list[str]:
    more = len(lines) - shown
    return [f"    {line}" for line in lines[:shown]] + ([f"    ... and {more} more in gate.json"] if more > 0 else [])


def _duration(seconds: float) -> str:
    if not seconds:
        return ""
    minutes, rest = divmod(round(seconds), 60)
    return f"{minutes} min {rest} s" if minutes else f"{rest} s"


def load_email_settings() -> RunReportSettings | None:
    """None when they are not there: then the report is only written to the run's folder."""
    try:
        return RunReportSettings()  # pyright: ignore[reportCallIssue] - its fields come from files
    except ValueError as e:  # also pydantic's
        logger.warning(f"The report will not be emailed: {' '.join(str(e).split())}")
        return None


def deliver(report: ReleaseReport, settings: RunReportSettings | None) -> bool:
    """Writes the report beside the logs and emails it. Never raises: the release is over by now."""
    try:
        (report.run_dir / "report.txt").write_text(f"{report.subject()}\n\n{report.body()}", encoding="utf-8")
        logger.info(f"Report: {report.run_dir / 'report.txt'}")
        if settings is None:
            return False
        config = EmailConfig(
            host=settings.smtp_host,
            port=settings.smtp_port,
            user=settings.smtp_user.get_secret_value(),
            password=settings.smtp_password.get_secret_value(),
            to_addr=settings.email_to.get_secret_value(),
        )
        return EmailAlerter(config, partial(SMTP, timeout=60)).send(report)
    except Exception as e:
        logger.error(f"The report could not be made or sent: {type(e).__name__}: {e}")
        return False
