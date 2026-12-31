# Build codes

A build code is a short string that stands for one robot build: every module in every slot.
The Site's 3D viewer links to builds with them (`https://wrf-db.info/models?a=<code>`), and the
Discord bot reads them back. A full build is about 11 characters.

The codec exists twice, with the same behaviour: `src/wrfdb_build_codes/build_code.py` and
`src/build_code.ts`. Only `apps/db-build` uses this package yet, to keep the registry. The live copies are in the Data repository,
whose `docs/build-codes.md` also tells other sites how to use them; Site and bot switch to this
package during the migration (`docs/migration-plan.md`).

**A published code means the same build for ever.** So nothing below can change, and neither
can an entry in `tests/vectors.json`, which both codecs are tested against. Add entries for
new cases.

## The registry

The codec needs a registry, made from the game's data (Data's `index/build_codes.json`):

- `sockets`: for each socket type, and for `chassis` as the root, whether a build must fill it
  (`required`) and the modules that fit it (`candidates`).
- `modules`: each released module's sockets, as `[socket name, socket type id]`.

Its lists only ever grow at the end, because a code is made of positions in them.

## The format

A build is a map from slot key to Module id, with every required slot filled. The slots are
found by walking from the chassis: the sockets of a slot's module are its child slots, in the
registry's order, each with its whole subtree before the next. A slot's key is the path of
socket names joined with `.`; the chassis's torso socket (`Root`) is left out:

| Path                                      | Key                            |
| ----------------------------------------- | ------------------------------ |
| (none)                                    | `chassis`                      |
| `Root`                                    | `torso`                        |
| `Root`, `Shoulder_L`, `Shoulder_Weapon_0` | `Shoulder_L.Shoulder_Weapon_0` |

Each slot writes one position: the module's index in its socket type's `candidates`. In an
optional slot 0 means empty, and a module is its index plus 1. A position is written in one of
three widths:

| Positions | Written as                                     |
| --------- | ---------------------------------------------- |
| 0-61      | one of `0-9A-Za-z`                             |
| 62-125    | `-` and one symbol: 62 + its value             |
| 126-4221  | `_` and two symbols: 126 + 64 × first + second |

A symbol's value is its index in `0-9A-Za-z-_`. Empty optional slots at the end are not
written, so a code that ends early means they are empty.

Example: a chassis at index 70 (`-8`), torso and both shoulders at 0, four empty weapon slots,
and gear at index 140 (position 141, `_0F`) is `-80000000_0F`.

## Errors

- `BuildCodeError`: the string is not a build code, or the build can't be encoded.
- `TooNew`, a kind of `BuildCodeError`: the code points past the end of a list, so it was made
  with a newer registry.
