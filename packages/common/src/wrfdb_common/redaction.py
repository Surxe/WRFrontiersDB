"""Masks secret values in everything that is logged or mailed (ADR-0022, decision 8).

The settings classes add each secret they load, so an app only has to log through a
`RedactedStream`, and pass any other text that leaves it (a run report) through `redact()`.

It finds exact values, and the encoded forms listed in `_forms`. It cannot find a secret that
is split over lines, hashed, compressed or encoded in another way (G-0022-8).
"""

import base64
import html
import json
import re
from typing import Any, TextIO
from urllib.parse import quote, quote_plus

MASK = "***HIDDEN***"
MIN_BASE64_LENGTH = 8
"""A shorter fragment of base64 could turn up in other text by chance."""


def _base64_forms(value: str) -> set[str]:
    """What the value looks like inside base64 of a longer text, such as the `user:password` of
    an Authorization header: one form for each position it can have in a group of three bytes."""
    data = value.encode()
    forms = set()
    for offset in range(3):
        # Only the characters that the value alone decides, not its neighbours.
        first, last = -(-offset * 8 // 6), (offset + len(data)) * 8 // 6
        for encode in (base64.b64encode, base64.urlsafe_b64encode):
            form = encode(b"\0" * offset + data).decode()[first:last]
            if len(form) >= MIN_BASE64_LENGTH:
                forms.add(form)
    return forms


def _forms(value: str) -> set[str]:
    return {
        value,
        quote(value),
        quote(value, safe=""),
        quote_plus(value),
        repr(value)[1:-1],
        json.dumps(value)[1:-1],
        html.escape(value),
        *_base64_forms(value),
    }


class Redactor:
    def __init__(self):
        self._forms: set[str] = set()
        self._pattern: re.Pattern[str] | None = None

    def add(self, value: str) -> None:
        if not value:
            return
        self._forms |= _forms(value)
        # The longest first, so that no part of a longer form is left over.
        self._pattern = re.compile("|".join(map(re.escape, sorted(self._forms, key=len, reverse=True))))

    def redact(self, text: str) -> str:
        return self._pattern.sub(MASK, text) if self._pattern else text


_loaded = Redactor()
"""Knows every secret this process has loaded."""


def add_secret(value: str) -> None:
    _loaded.add(value)


def redact(text: str) -> str:
    return _loaded.redact(text)


class RedactedStream:
    """A text stream that masks what is written to it. Both `logger.add()` of loguru and the
    standard library's `StreamHandler` take one, and write a whole record at a time, traceback
    included."""

    def __init__(self, stream: TextIO):
        self._stream = stream

    def write(self, text: str) -> int:
        self._stream.write(redact(text))
        return len(text)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._stream, name)
