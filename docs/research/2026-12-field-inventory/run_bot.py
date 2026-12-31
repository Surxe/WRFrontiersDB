import sys; sys.path.insert(0, sys.argv[1])
import pytrace; pytrace.install()
from wrfdb_bot.wrf_data.data_repo import DataRepo
from wrfdb_bot.wrf_data.store import DataStore
from wrfdb_bot.services.lookup.index import LookupIndex
from wrfdb_bot.services.builds.links import parts
store = DataStore(DataRepo(sys.argv[2]), "https://wrf-db.info")
snap = store.load()
idx = LookupIndex.from_snapshot(snap)
# Every slot key with every module: what a decoded build reads of each part.
for mid in list(dict.keys(snap.objects["Module"])):
    parts(snap, {"chassis": mid})
# Without the Site's descriptions the bot falls back to the objects' own.
import dataclasses
from wrfdb_bot.wrf_data.meta_descriptions import MetaDescriptions
LookupIndex.from_snapshot(dataclasses.replace(snap, meta_descriptions=MetaDescriptions()))
print(len(idx.entries), "entries")
