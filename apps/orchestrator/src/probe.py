#!/usr/bin/env python3
"""
Runs the patch probe (wrfdb_orchestrator.probe) without it being installed:
Python puts this file's folder, src/, on the import path. The server's hs-wrf-update-probe unit
starts it this way, so a pulled checkout works before its .venv is refreshed.
"""

from wrfdb_orchestrator.probe import main

if __name__ == "__main__":
    raise SystemExit(main())
