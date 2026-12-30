import os
from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.parse.parsers.localization_table import parse_localization
from wrfdb_parser.parse.parsers.image import parse_image_asset_path

class PilotTalentType(ParseObject):
    objects = dict()  # Dictionary to hold all PilotTalentType instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "Name": parse_localization,
            "Description": parse_localization,
            "Image": (parse_image_asset_path, "image_path"),
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)