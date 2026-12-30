#!/usr/bin/env python3
"""
Shows which data is live (wrfdb_orchestrator.deployed) without it being installed:
Python puts this file's folder, src/, on the import path. bin/wrf-deployed
starts it this way, so a pulled checkout works before its .venv is refreshed.
"""

from wrfdb_orchestrator.deployed import main

if __name__ == "__main__":
    raise SystemExit(main())
