import os
from wrfdb_parser.parse.parsers.object import ParseObject
from wrfdb_parser.parse.parsers.localization_table import parse_localization
from wrfdb_parser.parse.parsers.image import parse_image_asset_path

class League(ParseObject):
    objects = dict()  # Dictionary to hold all League instances
    
    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "LeagueIcon": (parse_image_asset_path, "league_icon_path"),
            "SmallIcon": (parse_image_asset_path, "small_icon_path"),
            "LeagueName": (parse_localization, "name"),
            "LeagueId": "value",
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)