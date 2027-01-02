"""Email when the update probe keeps failing.

A broken probe looks like a quiet one: no patch is seen, so no run starts and no run
report is sent. In December 2026 it failed for a week that way.

The failures in a row are counted in a file beside the probe's state. An email goes out at
the FAILURES_BEFORE_EMAIL-th, or at the first that only a person can end (`urgent`), then
once a day while it lasts, and once when the probe works again. Uses the run report's
SMTP_* / EMAIL_TO variables; without them it only logs. Never raises for a failed email:
it is tried again at the next failure.
"""

from __future__ import annotations

import functools
import json
import os
import smtplib
import time
from pathlib import Path
from types import SimpleNamespace

from loguru import logger

from wrfdb_orchestrator.alerts import EmailAlerter, EmailConfig

# The probe runs every 20 minutes: about 2 hours, longer than Steam's weekly maintenance
FAILURES_BEFORE_EMAIL = 6
REPEAT_SECONDS = 24 * 60 * 60
# The probe's unit is stopped after 120 s, of which the queries can take 100
SMTP_TIMEOUT_SECONDS = 10

_EMAIL_VARIABLES = ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "EMAIL_TO")


def send_email(subject: str, body: str) -> bool:
    """Whether the email was sent."""
    config = EmailConfig.from_options(
        SimpleNamespace(**{name.lower(): os.environ[name] for name in _EMAIL_VARIABLES if os.environ.get(name)})
    )
    if config is None:
        logger.info("Email not configured (SMTP_USER / SMTP_PASSWORD / EMAIL_TO); not sent: {}", subject)
        return False
    smtp_factory = functools.partial(smtplib.SMTP, timeout=SMTP_TIMEOUT_SECONDS)
    return EmailAlerter(config, smtp_factory=smtp_factory).send_text(subject, body)


class FailureLog:
    """The probe's failures in a row, and when they were last emailed."""

    def __init__(self, failures_file: Path) -> None:
        self.failures_file = failures_file

    def _load(self) -> dict:
        try:
            saved = json.loads(self.failures_file.read_text(encoding="utf-8"))
            return {key: int(saved[key]) for key in ("count", "since", "emailed_at")}
        except FileNotFoundError:
            pass
        except (ValueError, KeyError, TypeError, OSError) as exc:
            logger.warning("{} unreadable ({}); counting from zero", self.failures_file, exc)
        return {"count": 0, "since": int(time.time()), "emailed_at": 0}

    def _save(self, failures: dict) -> None:
        self.failures_file.parent.mkdir(parents=True, exist_ok=True)
        self.failures_file.write_text(json.dumps(failures) + "\n", encoding="utf-8")

    def failed(self, error: str, *, urgent: bool = False) -> None:
        now = int(time.time())
        failures = self._load()
        failures["count"] += 1
        self._save(failures)  # before the email, which can take longer than the unit may run

        if failures["emailed_at"]:
            due = now - failures["emailed_at"] >= REPEAT_SECONDS
        else:
            due = urgent or failures["count"] >= FAILURES_BEFORE_EMAIL
        if due and send_email(
            "WRFrontiersDB: the update probe is failing",
            f"The update probe has failed {failures['count']} time(s) in a row, since {_local(failures['since'])}.\n"
            "While it fails, a new patch does not start the pipeline.\n\n"
            f"Last error:\n{error}\n\n"
            "Log: journalctl -u hs-wrf-update-probe\n"
            "This email repeats once a day until the probe works again.\n",
        ):
            self._save({**failures, "emailed_at": now})

    def worked(self) -> None:
        if not self.failures_file.exists():
            return
        failures = self._load()
        if failures["emailed_at"]:
            send_email(
                "WRFrontiersDB: the update probe works again",
                f"It had failed {failures['count']} time(s) in a row, since {_local(failures['since'])}.\n",
            )
        self.failures_file.unlink()


def _local(epoch: int) -> str:
    return time.strftime("%Y-%m-%d %H:%M %Z", time.localtime(epoch))
