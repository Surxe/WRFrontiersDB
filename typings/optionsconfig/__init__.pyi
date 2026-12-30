# Types for optionsconfig, whose Options gets one attribute per entry of the app's schema at
# run time. Only what this repository uses.
from argparse import ArgumentParser, Namespace
from pathlib import Path
from typing import Any

from loguru import logger as logger

class ArgumentWriter:
    def __init__(self, schema: dict | None = None) -> None: ...
    def add_arguments(self, parser: ArgumentParser) -> None: ...

class Options:
    def __init__(
        self,
        args: Namespace | None = None,
        schema: dict | None = None,
        log_file: str | Path | None = None,
        setup_logger: bool = True,
    ) -> None: ...
    def __getattr__(self, name: str) -> Any: ...
    def __setattr__(self, name: str, value: Any) -> None: ...

def init_options(
    args: Namespace | None = None,
    schema: dict | None = None,
    log_file: str | Path | None = None,
    setup_logger: bool = True,
) -> Options: ...
