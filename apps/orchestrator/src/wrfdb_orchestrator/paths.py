"""Where the Orchestrator's files, and the other apps', are."""

from pathlib import Path

# apps/orchestrator
APP_DIR = Path(__file__).resolve().parents[2]

# apps/ of the checkout this file is in, so a worktree runs its own Exporter, Parser, Site
# and News-Scraper.
APPS_DIR = APP_DIR.parent

# Saved state (gitignored): the probe's last-seen patch, the version registry and the last
# Site deploy, which the Discord bot reads. It has to stay here: without its state the
# probe takes the next patch it sees as the starting point and skips it without an error.
STATE_DIR = APP_DIR / "data"

# The Exporter's DepotDownloader (SteamKit: websocket CMs, maintained upstream).
# Its saved login token lives in IsolatedStorage keyed on the binary's path, so the
# probe must run THIS binary -- the same one the patch-day export runs, so that either
# one's login with the password serves both.
DEPOT_DOWNLOADER = APPS_DIR / "exporter" / "src" / "steam" / "DepotDownloader" / "DepotDownloader"
