import os
from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.parse.parsers.localization_table import parse_localization

class GroupReward(ParseObject):
    objects = dict()  # Dictionary to hold all GroupReward instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "Name": parse_localization,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)