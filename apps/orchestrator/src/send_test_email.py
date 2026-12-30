#!/usr/bin/env python3
"""
Sends a test report email (wrfdb_orchestrator.send_test_email) without it being installed:
Python puts this file's folder, src/, on the import path. The send-test-email skill
starts it this way, so a pulled checkout works before its .venv is refreshed.
"""

from wrfdb_orchestrator.send_test_email import cli

if __name__ == "__main__":
    cli()
