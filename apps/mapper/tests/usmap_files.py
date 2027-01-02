"""Small mapping files in UE4SS's layout: the same types, in the orders two launches might give."""

import struct

INT, OBJECT, ARRAY, STRUCT, MAP, ENUM, BYTE = 2, 4, 8, 9, 24, 26, 0

# name, path, flags, (value, name) pairs. Two names for one value: the last one counts for the export.
COLOR = ("EColor", "/Script/Game", 7, [(0, "Red"), (5, "Blue"), (5, "Azure")])
STATE = ("EState", "/Script/Engine", 1, [(0, "Red"), (1, "On")])

# name, parent, path, flags, (name, array size, type, flags) properties. A name in a type is a str.
ACTOR = ("Actor", None, "/Script/Engine", 3, [("Owner", 1, [OBJECT], 64), ("State", 1, [ENUM, BYTE, "EState"], 1)])
ROBOT = (
    "Robot",
    "Actor",
    "/Script/Game",
    4,
    [
        ("Slots", 2, [INT], 2),
        ("Colors", 1, [MAP, INT, ENUM, BYTE, "EColor"], 3),
        ("Parts", 1, [ARRAY, STRUCT, "Part"], 4),
    ],
)
PART = ("Part", None, "/Script/Game", 5, [])


def usmap(names: list[str], enums: list[tuple], structs: list[tuple]) -> bytes:
    """A mapping file with the names and the types in the order given."""

    def name(value: str | None) -> bytes:
        return struct.pack("<I", 0xFFFFFFFF if value is None else names.index(value))

    def count(values: list) -> bytes:
        return struct.pack("<I", len(values))

    body = count(names) + b"".join(struct.pack("<H", len(n)) + n.encode() for n in names)
    body += count(enums)
    for own, _, _, values in enums:
        body += name(own) + struct.pack("<H", len(values)) + b"".join(struct.pack("<q", v) + name(n) for v, n in values)
    body += count(structs)
    for own, parent, _, _, properties in structs:
        body += name(own) + name(parent) + struct.pack("<HH", sum(p[1] for p in properties), len(properties))
        index = 0
        for property_name, size, kind, _ in properties:
            body += struct.pack("<HB", index, size) + name(property_name)
            body += b"".join(name(part) if isinstance(part, str) else bytes([part]) for part in kind)
            index += size
    paths = b"\0" + count(enums) + b"".join(name(e[1]) for e in enums)
    paths += count(structs) + b"".join(name(s[2]) for s in structs)
    flags = b"\0" + count(enums) + b"".join(struct.pack("<i", e[2]) for e in enums) + count(structs)
    for _, _, _, struct_flags, properties in structs:
        flags += struct.pack("<Bi", 2, struct_flags) + count(properties)
        flags += b"".join(struct.pack("<Q", p[3]) for p in properties)
    body += b"CEXT\0" + struct.pack("<I", 2)
    for tag, content in ((b"PPTH", paths), (b"EATR", flags)):
        body += tag + struct.pack("<I", len(content)) + content
    return struct.pack("<HBiBII", 0x30C4, 4, 0, 0, len(body), len(body)) + body


_TYPES = ["EColor", "EState", "Actor", "Robot", "Part", "/Script/Game", "/Script/Engine"]
_MEMBERS = ["Red", "Blue", "Azure", "On", "Owner", "State", "Slots", "Colors", "Parts"]

# UE4SS repeats a name that two enums have
A_DUMP = usmap([*_TYPES, *_MEMBERS, "Red"], [COLOR, STATE], [ACTOR, ROBOT, PART])
THE_SAME_DUMP = usmap(["Red", *reversed(_MEMBERS), *_TYPES], [STATE, COLOR], [PART, ROBOT, ACTOR])
SORTED_DUMP = usmap(sorted({*_TYPES, *_MEMBERS}), [STATE, COLOR], [ACTOR, PART, ROBOT])
