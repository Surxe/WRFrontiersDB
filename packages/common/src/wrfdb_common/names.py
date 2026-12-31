"""Finds the object that a name means (ADR-0017, decision 6; ADR-0010, G-0010-4).

One index, two ways to ask:

* `find()` and `complete()` are for people typing, as in the bot's `[[name]]`: type prefixes,
  nicknames, abbreviations, partial names and typos all work, and near misses are suggested.
* `find_announced()` is for the discount announcements, whose result is stored for good: the
  exact name or an obvious typo of it, or no answer. `split_announced()` also reads two names
  that lost the comma between them.

The caller says which objects can be found; it holds no data of its own.
"""

import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from rapidfuzz import fuzz, process

FUZZY_MIN_SCORE = 85
"""`find()` takes a fuzzy result at or above this score..."""
FUZZY_MIN_LEAD = 3
"""...if it also beats the runner-up by this much. Partial names tie often ("gun" scores the
same against Railgun and Gun Nut); a tie gives suggestions instead."""
SUGGESTION_MIN_SCORE = 70
MAX_SUGGESTIONS = 3
TYPO_MIN_SCORE = 84
"""How alike each word must be for `find_announced()`. Measured 2026-12-31: no two discountable
items are above 77, and the lowest real typo ("Bast Wave") is at 89."""

_APOSTROPHES = re.compile(r"['‘’]")
_NON_ALPHANUMERIC = re.compile(r"[^a-z0-9]+")


def name_key(text: str) -> str:
    """The form names are compared in: `"Hammer" Petrova` -> `hammer petrova`. Not a slug."""
    return _NON_ALPHANUMERIC.sub(" ", _APOSTROPHES.sub("", text.lower())).strip()


@dataclass(frozen=True)
class Named:
    """An object and what it is called."""

    type_name: str
    object_id: str
    name: str
    aliases: tuple[str, ...] = ()
    """Other full names (`Alpha Chassis` for a robot part). They count as much as the name."""
    nicknames: tuple[str, ...] = ()
    """Short names (`Marcus` for Marcus Shedd). They work only when no object has that exact
    name, only in `find()` and `complete()`, and only as written."""


@dataclass(frozen=True)
class Found:
    query: str
    best: Named | None
    is_fuzzy: bool = False
    """The name was not matched as written."""
    others: tuple[Named, ...] = ()
    """More objects with the same name, of types later in the order."""
    suggestions: tuple[Named, ...] = ()
    """The nearest objects, when there is no answer."""


class NameIndex:
    def __init__(
        self,
        objects: Iterable[Named],
        type_prefixes: Mapping[str, Iterable[str]],
        abbreviations: Mapping[str, str] | None = None,
    ):
        """`type_prefixes`: for each type, what may be written before the colon to choose it
        (`talent:vanguard`). When types share a name, the type listed first wins."""
        order = {type_name: i for i, type_name in enumerate(type_prefixes)}
        self._type_by_prefix = {name_key(p): t for t, prefixes in type_prefixes.items() for p in prefixes}
        self._abbreviations = {name_key(k): name_key(v) for k, v in (abbreviations or {}).items()}
        self._longest_abbreviation = max((len(k.split()) for k in self._abbreviations), default=0)
        self._by_name: dict[str, list[Named]] = defaultdict(list)
        self._by_nickname: dict[str, list[Named]] = defaultdict(list)
        for obj in sorted(objects, key=lambda o: (order[o.type_name], o.object_id)):
            for texts, index in (((obj.name, *obj.aliases), self._by_name), (obj.nicknames, self._by_nickname)):
                # A dict, not a set: it keeps the order.
                for key in dict.fromkeys(map(name_key, texts)):
                    if key:
                        index[key].append(obj)
        self._names_by_type: dict[str | None, list[str]] = {
            None: list(self._by_name),
            **{t: [k for k, objs in self._by_name.items() if any(o.type_name == t for o in objs)] for t in order},
        }

    def find(self, query: str) -> Found:
        type_name, key = self._read(query)
        matches = self._exact(key, type_name) or self._nicknamed(key, type_name)
        if matches:
            return Found(query, matches[0], others=tuple(matches[1:]))

        scored = self._fuzzy(key, type_name, MAX_SUGGESTIONS + 1)
        if scored and scored[0][1] >= FUZZY_MIN_SCORE:
            if len(scored) == 1 or scored[0][1] - scored[1][1] >= FUZZY_MIN_LEAD:
                best, *others = self._exact(scored[0][0], type_name)
                return Found(query, best, is_fuzzy=True, others=tuple(others))
        near = dict.fromkeys(self._exact(name, type_name)[0] for name, score in scored if score >= SUGGESTION_MIN_SCORE)
        return Found(query, None, suggestions=tuple(near)[:MAX_SUGGESTIONS])

    def complete(self, text: str, limit: int = 25) -> list[Named]:
        """Objects for a partly typed query, best first."""
        type_name, key = self._read(text)
        if not key:
            return []
        # A nickname leads only where find() would answer with it.
        results = [] if self._exact(key, type_name) else self._nicknamed(key, type_name)
        for name, _score in self._fuzzy(key, type_name, limit):
            results = results + self._exact(name, type_name)
        return list(dict.fromkeys(results))[:limit]

    def find_announced(self, name: str) -> Found:
        """The one object with this name or an obvious typo of it. When several qualify there is
        no answer, and they are the suggestions."""
        key = name_key(name)
        matches = self._exact(key, None)
        is_typo = not matches
        if is_typo:
            near = [n for n in self._by_name if _typo_score(key, n) >= TYPO_MIN_SCORE]
            matches = list(dict.fromkeys(obj for n in near for obj in self._by_name[n]))
        if len(matches) == 1:
            return Found(name, matches[0], is_fuzzy=is_typo)
        nearest = matches or [self._by_name[n][0] for n, _score in self._fuzzy(key, None, MAX_SUGGESTIONS)]
        return Found(name, None, suggestions=tuple(dict.fromkeys(nearest)))

    def split_announced(self, name: str) -> tuple[Found, ...]:
        """`find_announced()`, and when that has no answer, the same for each word: `Ceresm Norna`
        is Ceres and Norna. Only if every word is a different object; else the one refusal.

        More than one result means it was split. Report that: a new item named after two
        existing ones would be split too."""
        whole = self.find_announced(name)
        if whole.best is None:
            words = tuple(self.find_announced(word) for word in name.split())
            objects = {found.best for found in words}
            if len(words) > 1 and None not in objects and len(objects) == len(words):
                return words
        return (whole,)

    def _read(self, query: str) -> tuple[str | None, str]:
        """The type its prefix chooses, if any, and the key to look for."""
        prefix, _colon, name = query.partition(":")
        type_name = self._type_by_prefix.get(name_key(prefix)) if name.strip() else None
        # Without a known type before it, the colon is part of the name.
        key = name_key(name if type_name else query)
        if self._exact(key, type_name) or self._nicknamed(key, type_name):
            return type_name, key
        return type_name, self._expand(key)

    def _expand(self, key: str) -> str:
        """Replaces abbreviations, the longest first: `r bulg mk 2` -> `relic bulgasari mk ii`,
        not `... mk mk ii`."""
        words, expanded = key.split(), []
        while words:
            for n in range(min(self._longest_abbreviation, len(words)), 0, -1):
                full = self._abbreviations.get(" ".join(words[:n]))
                if full:
                    expanded.append(full)
                    del words[:n]
                    break
            else:
                expanded.append(words.pop(0))
        return " ".join(expanded)

    def _exact(self, key: str, type_name: str | None) -> list[Named]:
        return [o for o in self._by_name.get(key, []) if type_name in (None, o.type_name)]

    def _nicknamed(self, key: str, type_name: str | None) -> list[Named]:
        return [o for o in self._by_nickname.get(key, []) if type_name in (None, o.type_name)]

    def _fuzzy(self, key: str, type_name: str | None, limit: int) -> list[tuple[str, float]]:
        """(name key, score) pairs, best first."""
        if not key:
            return []
        found = process.extract(key, self._names_by_type[type_name], scorer=fuzz.WRatio, limit=limit)
        return [(name, score) for name, score, _index in found]


def _typo_score(a: str, b: str) -> float:
    """The score of the least alike pair of words; 0 if one has more words, since a word more is
    another item (`Relic Thunder`, `Thunder`)."""
    words_a, words_b = a.split(), b.split()
    if not words_a or len(words_a) != len(words_b):
        return 0
    return min(fuzz.ratio(x, y) for x, y in zip(words_a, words_b, strict=True))
