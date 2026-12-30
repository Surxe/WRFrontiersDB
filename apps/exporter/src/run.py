#!/usr/bin/env python3
"""
Runs the Exporter (wrfdb_exporter.run) without it being installed: Python puts this
file's folder, src/, on the import path. The Orchestrator starts the Exporter this way, so
a pulled checkout works before its .venv is refreshed.
"""

from wrfdb_exporter.run import cli

if __name__ == "__main__":
    cli()
