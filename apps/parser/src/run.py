"""
Runs the Parser (wrfdb_parser.run) without it being installed: Python puts this file's
folder, src/, on the import path. The Orchestrator and tools/patch_day.sh start the Parser
this way, so a pulled checkout works before its .venv is refreshed.
"""

from wrfdb_parser.run import main

if __name__ == "__main__":
    main()
