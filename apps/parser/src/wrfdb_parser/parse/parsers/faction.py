import os
from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.utils import parse_hex
from wrfdb_parser.parse.parsers.image import parse_badge_visual_info, parse_image_asset_path
from wrfdb_parser.parse.parsers.localization_table import parse_localization

class Faction(ParseObject):
    objects = dict()  # Dictionary to hold all Faction instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "Image": (parse_image_asset_path, "image_path"),
            "Name": parse_localization,
            "BadgeVisualInfo": (parse_badge_visual_info, "badge"),
            "Color": (parse_hex, "color"),  # Directly set color to the value
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)