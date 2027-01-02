# G-0016-5: why two mapping files of one game build differ (tested 2027-01-01)

**Answer.** Two causes, both fixed in `apps/mapper`.

1. **Order.** UE4SS writes the names in the order of a hash table, and the Blueprint types in the
   order the engine lists them. Both change from launch to launch. This is all that differed
   between the files seen so far. The mapper now writes the file again in a sorted order
   (`src/wrfdb_mapper/usmap.py`).
2. **Content, if the timing shifts.** The dump also held the Blueprint types loaded *so far*, and
   the game loads them on demand. Sorting would not have hidden or fixed this. The mapper now asks
   UE4SS for native types only (`DumpUSMAP(false)`).

With both, every run gave the same bytes, and the export made with the new file is the same as
with the old one, but for noise that the export makes by itself (below).

## Setup

On the workstation (NVIDIA GPU, headless gamescope, GE-Proton10-34-WRF-TLS), on copies of the game
download (manifest 5886399475557598571, the 2026-11-05 patch) and of the Wine prefix. Two versions
of UE4SS: 6f8dc3cc, an `experimental-latest` build that made the server's file for this patch, and
the stable v4.0.0 (30afe5ff). Their mapping generator has the same source
(`UE4SS/src/USMapGenerator/Generator.cpp`).

The game started and the dump worked with v4.0.0 in all of its runs, about 12 s each.

## Measured

**Seven dumps, unchanged mapper:** three with 6f8dc3cc, three with v4.0.0, and the server's own of
2026-11-05. All have 2,478,408 bytes and are uncompressed, and no two are equal. Decoded
(`2026-10-mapper-in-container/usmap_canon.py`), all seven hold the same: 2,289 enums and 13,206
structs, with the same properties, values, paths and flags. Against the first dump:

| Part                             | Differs in order                                         |
| -------------------------------- | -------------------------------------------------------- |
| Name table (56,639 entries)      | nearly all entries, and with them every index to a name  |
| Enums                            | no                                                       |
| Native structs (`/Script/...`)   | no                                                       |
| Blueprint structs (137, last)    | 51 to 95 of them                                         |
| Properties in a struct, values in an enum | no                                              |

**The delay before the dump** (v4.0.0). The mapper waits 2 s after the game state is made:

| Delay             | Structs | Of them not native |
| ----------------- | ------- | ------------------ |
| 0 s               | 13,206  | 137                |
| 2 s               | 13,206  | 137                |
| 2 s, on two cores | 13,206  | 137                |
| 4 s               | 13,207  | 138                |
| 6, 9 and 15 s     | 13,216  | 147                |

The ten extra ones are the title screen's widgets. The native types were the same each time.

**Native types only:** 13,070 structs (one is not in `/Script/`: a class in `/Engine/Transient`),
with the same content at 2 s and 9 s and with both versions of UE4SS. Against a full dump, 136
Blueprint structs are missing and nothing else differs.

**The fixed mapper:** two runs with v4.0.0 and one with 6f8dc3cc gave the same bytes (2,415,976).

**What the export tool reads.** Its own parser (CUE4Parse's `UsmapParser`, as built for
WRFrontiersDB-CUE4Parse v2.1.0) gave the same mappings from a dump and from its sorted copy, and
the same minus the 136 structs from the native-only file.

**Two full exports** (WRFrontiersDB-CUE4Parse v2.1.0, all phases, no failures), one with an
original v4.0.0 dump and one with the fixed mapper's file: the same 63,692 files. 37 differ, none
because of the mappings:

- 12 `map-export/maps/*/scene.json`, only in `exported_utc`, the time of the export.
- 25 `blueprint-decompiled/*.cpp`, only in `return` against `goto Label_N`. Two exports of the
  assets phase with one and the same mapping file differ that way too, in 26 files. In the source,
  the decompiler's `Function` and `_executionFlowStack` are static (`BlueprintDecompilerUtils`),
  so the 16 workers share them.

So the export itself does not give the same bytes twice. That is open, and belongs to
WRFrontiersDB-CUE4Parse.

## Inferred, not measured

- The name table is a `std::unordered_map` keyed by `FName`, in the source. That its order follows
  the numbers the engine gives names as it starts was not traced.
- Blueprint types are loaded by several threads, which would explain their order. This was not
  traced either.
- No dump of the unchanged mapper has been seen with missing Blueprint types at its 2 s. The
  margin to the next one was under 2 s here, so a slower or busier machine could have crossed it.
- Files from before UE4SS dumped Blueprint types (2026-08-25, 2026-09-15) hold one non-native
  struct, as the new ones do. So the new files are like those, not a new kind.

## Not tested

- The fixed mapper on the server, or in a container.
- Another game build than 2026-11-05, and the Parser on the exported files.
