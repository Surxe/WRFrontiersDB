from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.utils import parse_hex
from wrfdb_parser.parse.parsers.localization_table import parse_localization


class Rarity(ParseObject):
    objects = dict()  # Dictionary to hold all Rarity instances

    def _parse(self):
        props = self.source_data["Properties"]
        rarity_info = props["RarityInfo"]

        key_to_parser_function = {
            "Name": parse_localization,
            "RarityColor": (parse_hex, "color"),
        }

        self._process_key_to_parser_function(key_to_parser_function, rarity_info, log_descriptor="RarityInfo")
