# Textures

Makes the game's images, models and maps ready for public storage, and uploads them (ADR-0020).
No pipeline runs it yet: it is part of the migration (`docs/migration-plan.md`, phase 2), and there
is no bucket until phase 3. The Orchestrator's `workspace gate` runs the upload.

```bash
uv sync --all-packages --all-extras   # once, at the root
.venv/bin/python -m wrfdb_textures convert \
    --parsed <the Parser's OUTPUT_DIR> --textures <its TEXTURE_OUTPUT_DIR> --out <folder>
set -a; . deploy/dev/settings.env; set +a   # where the files go
.venv/bin/python -m wrfdb_textures upload --assets <folder> --root "$WRF_ROOT" --profile dev
```

The Parser must have run with the models and the maps.

**`convert`** replaces `--out` with:

| Written       | What it is                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `assets.json` | every image with its size, hash and copies, and the hash of every other file. The database build reads it |
| `files/`      | the files themselves, under their names in storage                                                        |

- Each image gives its PNG, a WebP, and a 128 px and a 512 px WebP copy if its longest side is
  longer than that. Up to 256 px the image and its copy are lossless, above it quality 85.
- An image's files share one hash, of all their contents. A Pillow upgrade that changes a WebP
  therefore renames the image's files, and they are uploaded again.
- Only images in the Parser's `Image.json` count: the textures folder also holds those of older
  versions of the game.
- `Models/`, `Maps/` and `Rigs/` are copied unchanged.

**`upload`** sends the files whose names the environment's store does not hold. It overwrites and
deletes nothing, so a stopped upload is finished by running it again. The store is `ASSETS_STORE` in
`deploy/<profile>/settings.env`: a folder, or a bucket, which needs the secrets of
`AssetStorageSettings` (`packages/common`). It stops at once when a destination there is not the
profile's own (ADR-0008, G-0008-10).

The names are made by `assets.py` in `packages/models`, for every app.

## Tests

`tools/ci/test_app.sh textures` from the root. They use small images they make themselves, and a
stand-in for storage.
