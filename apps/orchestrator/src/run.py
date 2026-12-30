#!/usr/bin/env python3
"""
Runs the patch-day pipeline (wrfdb_orchestrator.run) without it being installed:
Python puts this file's folder, src/, on the import path. The server's wrf-orchestrator@ unit
starts it this way, so a pulled checkout works before its .venv is refreshed.
"""

from wrfdb_orchestrator.run import cli

if __name__ == "__main__":
    cli()
