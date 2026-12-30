import os
from wrfdb_parser.parse.parsers.object import ParseObject
from wrfdb_parser.parse.parsers.rarity import Rarity

class ModuleRarity(ParseObject):
    objects = dict()  # Dictionary to hold all ModuleRarity instances
    
    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "SortOrder": "value",
            "RarityDataAsset": (self._p_rarity_data_asset, "rarity_ref"),
        }
        
        self._process_key_to_parser_function(key_to_parser_function, props)

    def _p_rarity_data_asset(self, data):
        return Rarity.create_from_asset(data).to_ref()