"""Where the Exporter's files are."""

from pathlib import Path

# apps/exporter
APP_DIR = Path(__file__).resolve().parents[2]

# The downloaded tools (gitignored) are next to the package, not in it, because
# DepotDownloader has to stay where it is: Steam's saved login (-remember-password) is
# stored under the binary's path, and the Orchestrator's patch probe runs that same binary.
TOOLS_DIR = APP_DIR / "src"
BATCH_EXPORT_TOOLS_DIR = TOOLS_DIR / "batch_export"
DEPOT_DOWNLOADER_DIR = TOOLS_DIR / "steam" / "DepotDownloader"
MAPPER_TOOLS_DIR = TOOLS_DIR / "mapper"
UE4SS_DIR = MAPPER_TOOLS_DIR / "ue4ss"

LOGS_DIR = APP_DIR / "logs"
