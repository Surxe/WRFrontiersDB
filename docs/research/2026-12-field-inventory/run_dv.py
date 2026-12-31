import sys; sys.path[:0] = [sys.argv[1], sys.argv[2]]
import pytrace; pytrace.install()
import step1_build_game_data as s1; s1.run_step()
import step2_map_items as s2, json
class Fake:
    available = True
    def __init__(self, **k): pass
    def resolve(self, *a): raise SystemExit("an exact name was expected")
    def close(self): pass
s2.JevMapper = Fake
names = {e["name"].lower(): e["name"] for e in json.load(open(s1.GAME_DATA_JSON))}
s2.map_items(",".join(n for n in names.values() if "," not in n), "2026-12-22 2026-12-29")
import regen_grids; regen_grids.run()
# Archive ids carry no type; the live step passes refs, robots included.
import grid_generator as g, step3_archive_gen_grid as s3
mods = json.load(open(s3.MODULE_JSON)); bots = json.load(open(s3.VIRTUAL_BOT_JSON))
types = json.load(open(s3.MODULE_TYPE_JSON)); presets = json.load(open(s3.CHARACTER_PRESET_JSON))
refs = [f"OBJID_VirtualBot::{b}" for b in bots] + [f"OBJID_Module::{m}" for m in mods if m]
g.build_grid(refs, mods, types, bots, presets)
