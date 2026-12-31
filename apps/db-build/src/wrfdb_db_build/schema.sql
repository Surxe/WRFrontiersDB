-- The database of a data release (ADR-0010). docs/schema.md explains it.
-- After a change that a reader can notice, raise SCHEMA_VERSION in packages/common's database.py.

CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- The generated columns are what lists are filtered by. A reference is given as the id alone.
CREATE TABLE objects (
    id             TEXT PRIMARY KEY,
    type           TEXT NOT NULL,
    slug           TEXT,
    data           TEXT NOT NULL,
    character_type TEXT GENERATED ALWAYS AS (data ->> '$.character_type') STORED,
    faction        TEXT GENERATED ALWAYS AS (substr(data ->> '$.faction_ref', instr(data ->> '$.faction_ref', '::') + 2)) STORED,
    module_rarity  TEXT GENERATED ALWAYS AS (substr(data ->> '$.module_rarity_ref', instr(data ->> '$.module_rarity_ref', '::') + 2)) STORED,
    module_type    TEXT GENERATED ALWAYS AS (substr(data ->> '$.module_type_ref', instr(data ->> '$.module_type_ref', '::') + 2)) STORED,
    module_group   TEXT GENERATED ALWAYS AS (substr(data ->> '$.module_group_ref', instr(data ->> '$.module_group_ref', '::') + 2)) STORED,
    pilot_class    TEXT GENERATED ALWAYS AS (substr(data ->> '$.pilot_class_ref', instr(data ->> '$.pilot_class_ref', '::') + 2)) STORED,
    pilot_type     TEXT GENERATED ALWAYS AS (substr(data ->> '$.pilot_type_ref', instr(data ->> '$.pilot_type_ref', '::') + 2)) STORED,
    personality    TEXT GENERATED ALWAYS AS (substr(data ->> '$.personality_ref', instr(data ->> '$.personality_ref', '::') + 2)) STORED,
    UNIQUE (type, slug)
) STRICT;

-- No foreign key on the target: a check reports references to nothing.
CREATE TABLE refs (
    source      TEXT NOT NULL REFERENCES objects (id),
    path        TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target      TEXT NOT NULL,
    PRIMARY KEY (source, path)
) STRICT, WITHOUT ROWID;
CREATE INDEX refs_target ON refs (target);

CREATE TABLE localizations (
    namespace TEXT NOT NULL,
    key       TEXT NOT NULL,
    lang      TEXT NOT NULL,
    text      TEXT NOT NULL,
    PRIMARY KEY (lang, namespace, key)
) STRICT, WITHOUT ROWID;

CREATE VIRTUAL TABLE search USING fts5 (
    name,
    kind UNINDEXED,       -- name, alias or nickname
    lang UNINDEXED,
    object_id UNINDEXED,
    tokenize = 'trigram'
);

-- The names in storage are made by packages/models' assets.py.
CREATE TABLE textures (
    path     TEXT PRIMARY KEY,
    width    INTEGER NOT NULL,
    height   INTEGER NOT NULL,
    hash     TEXT NOT NULL,
    copy_128 INTEGER NOT NULL,       -- 1 if there is a copy of that size
    copy_512 INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE files (
    path TEXT PRIMARY KEY,
    hash TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE shoulder_profiles (
    module_id    TEXT PRIMARY KEY REFERENCES objects (id),
    weight_drain REAL NOT NULL,
    light_slots  INTEGER NOT NULL,
    heavy_slots  INTEGER NOT NULL,
    levels       TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- From here on: state (ADR-0012), and what is computed from it.

CREATE TABLE build_code_registry (
    data TEXT NOT NULL
) STRICT;

CREATE TABLE patch_manifests (
    manifest_id           TEXT PRIMARY KEY,
    version               TEXT NOT NULL,
    buildid               TEXT,
    patch_released_at_utc TEXT
) STRICT, WITHOUT ROWID;

-- No foreign key on the robot: a release date outlives a robot that leaves the game.
CREATE TABLE robot_releases (
    robot_id           TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    release_date       TEXT,
    manifest_id        TEXT REFERENCES patch_manifests (manifest_id),
    pre_launch         INTEGER NOT NULL,
    release_context    TEXT,
    source_article_ids TEXT NOT NULL,
    notes              TEXT
) STRICT, WITHOUT ROWID;

CREATE TABLE previous_slugs (
    object_id TEXT NOT NULL REFERENCES objects (id),
    slug      TEXT NOT NULL,
    PRIMARY KEY (object_id, slug)
) STRICT, WITHOUT ROWID;

CREATE TABLE discount_weeks (
    week        TEXT PRIMARY KEY,
    ends        TEXT NOT NULL,
    announced   TEXT,
    level_start INTEGER,
    level_end   INTEGER
) STRICT, WITHOUT ROWID;

CREATE TABLE discount_items (
    week      TEXT NOT NULL REFERENCES discount_weeks (week),
    object_id TEXT NOT NULL REFERENCES objects (id),
    PRIMARY KEY (week, object_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX discount_items_object ON discount_items (object_id);

CREATE TABLE predictions (
    week   TEXT PRIMARY KEY,
    graded INTEGER NOT NULL,
    data   TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE prediction_accuracy (
    week TEXT PRIMARY KEY,
    data TEXT NOT NULL
) STRICT, WITHOUT ROWID;
