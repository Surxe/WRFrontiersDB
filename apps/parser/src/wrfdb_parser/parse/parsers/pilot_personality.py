import os
from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.parse.parsers.localization_table import parse_localization
from wrfdb_parser.parse.parsers.image import parse_image_asset_path

class PilotPersonality(ParseObject):
    objects = dict()  # Dictionary to hold all PilotPersonality instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "Icon": (parse_image_asset_path, "icon_path"),
            "Name": parse_localization,
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)