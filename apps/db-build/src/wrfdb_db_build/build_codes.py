"""Brings the build-code registry up to date with the game's modules.

The registry (packages/build-codes) lists each released module's sockets, and for each socket
type the modules that fit it. A build code is made of positions in those lists, so the order is
fixed once published, and this only ever adds at the end:

* a newly released module goes into the modules, and into the list of every socket type it fits;
* a module that newly fits a socket type goes into that list (several at once: by id);
* a module that gains an optional socket gets it at the end of its sockets. When the game
  reorders them, the registry keeps its own order.

Anything that would change what an existing code means is an error: a module that disappears,
loses a socket, changes a socket's type or gains a required one; a module that stops fitting a
list it is in; a socket type that changes between required and optional.
"""

from typing import Any

from wrfdb_build_codes import FORMAT
from wrfdb_common.slugs import Objects, ref_to_id

ROOT_SOCKET = "chassis"
"""Stands for the socket type of the first slot: every released chassis fits it."""
READY = "Ready"

type Registry = dict[str, Any]


def empty_registry() -> Registry:
    return {"format": FORMAT, "root_socket": ROOT_SOCKET, "sockets": {}, "modules": {}}


class _GameData:
    """What the registry is made from."""

    def __init__(self, objects: Objects):
        self.modules = objects["Module"]
        self.module_types = objects["ModuleType"]
        self.socket_types = objects["ModuleSocketType"]
        self.released = sorted(m for m, module in self.modules.items() if module.get("production_status") == READY)
        self._accepted: dict[str, set[str]] = {}

    def type_of(self, module_id: str) -> str | None:
        ref = self.modules.get(module_id, {}).get("module_type_ref")
        return ref_to_id(ref) if ref else None

    def required(self, socket: str) -> bool:
        return socket == ROOT_SOCKET or self.socket_types.get(socket, {}).get("required") is True

    def fits(self, module_id: str, socket: str) -> bool:
        """The Site's rule (`compatibility.ts`): the socket type accepts the module's type."""
        type_id = self.type_of(module_id)
        if type_id is None:
            return False
        if socket == ROOT_SOCKET:
            return self.module_types.get(type_id, {}).get("is_root_module") is True
        if socket not in self._accepted:
            socket_type = self.socket_types.get(socket, {})
            accepted = {ref_to_id(r) for r in socket_type.get("compatible_module_types_refs") or []}
            if socket_type.get("exclusive_module_type_ref"):
                accepted.add(ref_to_id(socket_type["exclusive_module_type_ref"]))
            self._accepted[socket] = accepted
        return type_id in self._accepted[socket]

    def sockets(self, module_id: str) -> list[list[str]]:
        """[[socket name, socket type id], ...] in the game's order."""
        return [[s["name"], ref_to_id(s["socket_type_ref"])] for s in self.modules[module_id].get("sockets") or []]


def update_registry(objects: Objects, previous: Registry) -> tuple[Registry, list[str]]:
    """The new registry, and what would break published codes. With errors, the registry is of no
    use. `previous` is not changed."""
    game = _GameData(objects)
    registry = {
        "format": previous["format"],
        "root_socket": previous["root_socket"],
        "sockets": {
            k: {"required": v["required"], "candidates": list(v["candidates"])} for k, v in previous["sockets"].items()
        },
        "modules": {k: {"sockets": [list(s) for s in v["sockets"]]} for k, v in previous["modules"].items()},
    }
    if registry["format"] != FORMAT:
        return registry, [f"the registry's format is {registry['format']}, not {FORMAT}"]
    errors = []

    for module_id, entry in registry["modules"].items():
        if module_id not in game.modules:
            errors.append(f"{module_id} is in the registry but no longer in the data")
            continue
        found = game.sockets(module_id)
        types, known = {name: socket for name, socket in found}, {name for name, _ in entry["sockets"]}
        for name, socket in entry["sockets"]:
            if name not in types:
                errors.append(f"{module_id} lost its {name} socket")
            elif types[name] != socket:
                errors.append(f"{module_id} socket {name} changed type {socket} -> {types[name]}")
        for name, socket in found:
            if name in known:
                continue
            if game.required(socket):
                errors.append(f"{module_id} gained a required socket {name} ({socket})")
            else:
                entry["sockets"].append([name, socket])

    for socket, entry in registry["sockets"].items():
        if socket != ROOT_SOCKET and socket not in game.socket_types:
            errors.append(f"socket type {socket} is in the registry but no longer in the data")
            continue
        if game.required(socket) != entry["required"]:
            errors.append(f"socket type {socket} changed required {entry['required']} -> {game.required(socket)}")
        for module_id in entry["candidates"]:
            if module_id in game.modules and not game.fits(module_id, socket):
                errors.append(f"{module_id} no longer fits {socket}")

    if not errors:
        _add_new(game, registry)
    return registry, errors


def _add_new(game: _GameData, registry: Registry) -> None:
    modules, sockets = registry["modules"], registry["sockets"]
    for module_id in game.released:
        if module_id not in modules:
            modules[module_id] = {"sockets": game.sockets(module_id)}

    used = {socket for entry in modules.values() for _, socket in entry["sockets"]}
    for socket in [ROOT_SOCKET, *sorted(used)]:
        entry = sockets.setdefault(socket, {"required": game.required(socket), "candidates": []})
        listed = set(entry["candidates"])
        entry["candidates"] += [m for m in sorted(modules) if m not in listed and game.fits(m, socket)]

    # The order of the socket types means nothing: the first slot's, then by id.
    registry["sockets"] = {k: sockets[k] for k in [ROOT_SOCKET, *sorted(sockets.keys() - {ROOT_SOCKET})]}
