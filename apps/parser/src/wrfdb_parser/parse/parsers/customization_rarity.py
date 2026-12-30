from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.parse.parsers.rarity import Rarity


class CustomizationRarity(ParseObject):
    objects = dict()  # Dictionary to hold all CustomizationRarity instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "RarityDataAsset": (self._p_rarity, "rarity_ref"),
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)

    def _p_rarity(self, data):
        return Rarity.create_from_asset(data).to_ref()
