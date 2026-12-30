import os
from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.parse.parsers.image import parse_badge_visual_info, parse_image_asset_path
from wrfdb_parser.parse.parsers.localization_table import parse_localization

class CharacterClass(ParseObject):
    objects = dict()  # Dictionary to hold all Class instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "BadgeVisualInfo": (parse_badge_visual_info, "badge"),
            "ImageBig": (parse_image_asset_path, "image_big_path"),
            "ImageSmall": (parse_image_asset_path, "image_small_path"),
            "Name": parse_localization,
            "Description": parse_localization,
            "Priority": None,
            "TutorialTag": None,
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)
