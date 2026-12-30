import os
from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.parse.parsers.localization_table import parse_localization
from wrfdb_parser.parse.parsers.image import parse_badge_visual_info

class PilotClass(ParseObject):
    objects = dict()  # Dictionary to hold all PilotClass instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "Name": parse_localization,
            "BadgeVisualInfo": (parse_badge_visual_info, "badge"),
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)