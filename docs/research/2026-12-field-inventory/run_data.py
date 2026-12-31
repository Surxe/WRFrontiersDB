import sys; sys.path[:0] = [sys.argv[1], sys.argv[2] + "/tools"]
import pytrace; pytrace.install()
from wrfdb_data.__main__ import main
for c in ("slug-map", "nicknames", "aliases", "abbreviations", "build-codes", "releases"):
    print(c, "exit", main(["--data-dir", sys.argv[2], c, "--no-write"]))
