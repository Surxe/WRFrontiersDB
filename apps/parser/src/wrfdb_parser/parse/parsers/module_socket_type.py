import os
from wrfdb_parser.parse.parsers.object import ParseObject
from wrfdb_parser.parse.parsers.module_type import ModuleType
from wrfdb_parser.utils import parse_hex
from wrfdb_parser.parse.parsers.localization_table import parse_localization
from wrfdb_parser.parse.parsers.image import parse_image_asset_path

class ModuleSocketType(ParseObject):
    objects = dict()  # Dictionary to hold all ModuleSocketType instances
    
    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "HumanName": (parse_localization, "name"),
            "HumanShortName": (parse_localization, "short_name"),
            "Icon": (parse_image_asset_path, "icon_path"),
            "ShowInConstructor": None,
            "ListPriority": None,
            "TagColor": parse_hex,
            "TagBackgroundColor": parse_hex,
            "TutorialTargetTag": None,
            "RingErrorText": None,
            "FilterOptions": None,
            "SortingOptions": None,
            "bCanBeChangedByUser": "value",
            "CompatibleModules": (self._p_compatible_modules, "compatible_module_types_refs"),
            "Required": "value",
            "ID": None,
        }
        
        self._process_key_to_parser_function(key_to_parser_function, props)

    def _p_compatible_modules(self, data):
        compatible_module_types_refs = []
        for elem in data:
            module_type_ref = ModuleType.create_from_asset(elem).to_ref()
            compatible_module_types_refs.append(module_type_ref)
        
        return compatible_module_types_refs