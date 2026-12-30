import os
from wrfdb_parser.parse.parsers.object import ParseObject
from wrfdb_parser.parse.parsers.image import parse_image_asset_path
from wrfdb_parser.parse.parsers.localization_table import parse_localization
from wrfdb_parser.parse.parsers.customization_type import CustomizationType
from wrfdb_parser.parse.parsers.customization_rarity import CustomizationRarity

class Material(ParseObject):
    objects = dict()  # Dictionary to hold all Material instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "MaterialName": (parse_localization, "name"),
            "MaterialDescription": (parse_localization, "description"),
            "MaterialIcon": (parse_image_asset_path, "icon_path"),
            "Type": (self._p_customization_type, "customization_type_ref"),
            "SubMaterialContainers": None,
            "Rarity": (self._p_customization_rarity, "customization_rarity_ref"),
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)

    def _p_customization_rarity(self, data):
        return CustomizationRarity.create_from_asset(data).to_ref()
    
    def _p_customization_type(self, data):
        return CustomizationType.create_from_asset(data).to_ref()