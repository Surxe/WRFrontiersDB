#!/usr/bin/env python3
"""
Runs the discount watch (wrfdb_orchestrator.discount) without it being installed:
Python puts this file's folder, src/, on the import path. The server's hs-wrf-discount-watch unit
starts it this way, so a pulled checkout works before its .venv is refreshed.
"""

from wrfdb_orchestrator.discount import cli

if __name__ == "__main__":
    cli()
