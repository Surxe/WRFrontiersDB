"""
Rewrites a mapping file (.usmap) so that the same mappings always give the same bytes.

UE4SS writes the names in the order of a hash table, and the types in the order the engine
lists them. Both change from launch to launch. Here the names are sorted (each once) and the
types are sorted by object path. Everything else stays: the order of a type's properties and
of an enum's values means something to readers.

The layout is the one UE4SS writes (UE4SS/src/USMapGenerator/Generator.cpp): version 4, not
compressed, with two extensions that list something for each enum and then each struct, in
the order of the types. Any other layout is an error, as an unknown part could hold name
indexes that would then be wrong.
"""

import struct
from pathlib import Path

_MAGIC = 0x30C4
_VERSION = 4
_HEADER = struct.Struct("<HBiBII")  # magic, version, has version info, compression, size, size uncompressed
_NO_NAME = 0xFFFFFFFF

# Property types that hold another type, a name, or both (EPropertyType in Generator.cpp)
_ARRAY, _STRUCT, _MAP, _SET, _ENUM, _OPTIONAL = 8, 9, 24, 25, 26, 28
_LAST_PROPERTY_TYPE = 30
_UNKNOWN_PROPERTY = 0xFF


class UsmapError(RuntimeError):
    """The file is not a mapping file as UE4SS writes it, or not all of it is there."""


class _Record:
    """Bytes of the file, and where in them the name indexes are."""

    def __init__(self, data: bytes, name_offsets: list[int]):
        self.data = data
        self.name_offsets = name_offsets

    def with_names(self, new_index: list[int]) -> bytes:
        out = bytearray(self.data)
        for offset in self.name_offsets:
            (old,) = struct.unpack_from("<I", out, offset)
            struct.pack_into("<I", out, offset, new_index[old])
        return bytes(out)


class _Reader:
    def __init__(self, data: bytes):
        self.data = data
        self.pos = 0
        self.names: list[bytes] = []
        self._start = 0
        self._name_offsets: list[int] = []

    def take(self, size: int) -> bytes:
        if self.pos + size > len(self.data):
            raise UsmapError("the mapping file ends too early")
        self.pos += size
        return self.data[self.pos - size : self.pos]

    def number(self, size: int) -> int:
        return int.from_bytes(self.take(size), "little")

    def name(self, optional: bool = False) -> bytes:
        """Read a name index, and remember where it is for the record."""
        offset = self.pos - self._start
        index = self.number(4)
        if optional and index == _NO_NAME:
            return b""
        if index >= len(self.names):
            raise UsmapError(f"name {index} of {len(self.names)} in the mapping file")
        self._name_offsets.append(offset)
        return self.names[index]

    def begin(self) -> None:
        self._start, self._name_offsets = self.pos, []

    def end(self) -> _Record:
        return _Record(self.data[self._start : self.pos], self._name_offsets)

    def enum(self) -> _Record:
        self.begin()
        self.name()
        for _ in range(self.number(2)):
            self.take(8)  # the value
            self.name()
        return self.end()

    def struct(self) -> _Record:
        self.begin()
        self.name()
        self.name(optional=True)  # the parent
        self.take(2)  # the number of properties, array elements counted
        for _ in range(self.number(2)):
            self.take(3)  # index, array size
            self.name()
            self.property_type()
        return self.end()

    def property_type(self) -> None:
        kind = self.number(1)
        if kind in (_ARRAY, _SET, _OPTIONAL, _ENUM):
            self.property_type()
        elif kind == _MAP:
            self.property_type()
            self.property_type()
        elif kind > _LAST_PROPERTY_TYPE and kind != _UNKNOWN_PROPERTY:
            raise UsmapError(f"unknown property type {kind} in the mapping file")
        if kind in (_ENUM, _STRUCT):
            self.name()

    def extension(self, expected: bytes) -> int:
        """Read an extension's header, and return where it ends."""
        tag, size, version = self.take(4), self.number(4), self.number(1)
        if (tag, version) != (expected, 0):
            raise UsmapError(f"extension {tag!r} version {version} in the mapping file, not {expected!r} version 0")
        return self.pos - 1 + size

    def count(self, expected: int) -> range:
        if (found := self.number(4)) != expected:
            raise UsmapError(f"an extension of the mapping file lists {found} types, not {expected}")
        return range(expected)


def is_complete(file: Path) -> bool:
    """Whether the file has the length its header says. The game writes it while the mapper looks."""
    with open(file, "rb") as f:
        header = f.read(_HEADER.size)
    return len(header) == _HEADER.size and file.stat().st_size == _HEADER.size + _HEADER.unpack(header)[4]


def canonical(data: bytes) -> bytes:
    """
    Return the same mappings in the one order that does not depend on the launch.

    Raises:
        UsmapError: If it is not a whole mapping file in the layout UE4SS writes.
    """
    if len(data) < _HEADER.size:
        raise UsmapError("the mapping file ends too early")
    magic, version, has_versions, compression, size, full_size = _HEADER.unpack_from(data)
    if (magic, version, has_versions, compression) != (_MAGIC, _VERSION, 0, 0):
        raise UsmapError(
            f"not a mapping file as UE4SS writes it: magic {magic:#x}, version {version}, "
            f"version info {has_versions}, compression {compression}"
        )
    body = data[_HEADER.size :]
    if not len(body) == size == full_size:
        raise UsmapError(f"the mapping file has {len(body)} bytes of {size}")

    reader = _Reader(body)
    reader.names = [reader.take(reader.number(2)) for _ in range(reader.number(4))]
    enums = [reader.enum() for _ in range(reader.number(4))]
    structs = [reader.struct() for _ in range(reader.number(4))]

    if (extensions := (reader.take(4), reader.number(1), reader.number(4))) != (b"CEXT", 0, 2):
        raise UsmapError(f"unknown extensions in the mapping file: {extensions}")

    end = reader.extension(b"PPTH")  # each type's object path
    enum_paths, struct_paths = [], []
    for paths, types in ((enum_paths, enums), (struct_paths, structs)):
        for _ in reader.count(len(types)):
            reader.begin()
            paths.append((reader.name(), reader.end()))
    if reader.pos != end:
        raise UsmapError("extension PPTH of the mapping file has another size than its content")

    end = reader.extension(b"EATR")  # each type's flags, and its properties' flags
    enum_flags = [reader.take(4) for _ in reader.count(len(enums))]
    struct_flags = []
    for _ in reader.count(len(structs)):
        start = reader.pos
        reader.take(5)
        reader.take(8 * reader.number(4))
        struct_flags.append(body[start : reader.pos])
    if reader.pos != end or end != len(body):
        raise UsmapError("extension EATR of the mapping file has another size than its content")

    names = sorted(set(reader.names))
    index_of = {name: index for index, name in enumerate(names)}
    new_index = [index_of[name] for name in reader.names]

    def in_order(types: list[_Record], paths: list, flags: list[bytes]) -> list[tuple[bytes, bytes, bytes]]:
        """Each type with its path and flags, sorted by path. A path is a package's: the record tells its types apart."""
        rows = []
        for record, (path, path_record), type_flags in zip(types, paths, flags, strict=True):
            own_name = int.from_bytes(record.data[:4], "little")
            row = (record.with_names(new_index), path_record.with_names(new_index), type_flags)
            rows.append(((path, reader.names[own_name], row), row))
        return [row for _, row in sorted(rows)]

    enum_rows = in_order(enums, enum_paths, enum_flags)
    struct_rows = in_order(structs, struct_paths, struct_flags)

    def number(value: int) -> bytes:
        return value.to_bytes(4, "little")

    def extension(tag: bytes, column: int) -> bytes:
        content = b"\0"
        for rows in (enum_rows, struct_rows):
            content += number(len(rows)) + b"".join(row[column] for row in rows)
        return tag + number(len(content)) + content

    out = b"".join(
        [
            number(len(names)),
            *(len(name).to_bytes(2, "little") + name for name in names),
            number(len(enum_rows)),
            *(row[0] for row in enum_rows),
            number(len(struct_rows)),
            *(row[0] for row in struct_rows),
            b"CEXT\0" + number(2),
            extension(b"PPTH", 1),
            extension(b"EATR", 2),
        ]
    )
    return _HEADER.pack(magic, version, has_versions, compression, len(out), len(out)) + out
