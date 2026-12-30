import os
from wrfdb_parser.parse.parsers.object import ParseObject

from wrfdb_parser.utils import parse_hex
from wrfdb_parser.parse.parsers.localization_table import parse_localization

class ModuleTag(ParseObject):
    objects = dict()  # Dictionary to hold all ModuleTag instances
    
    def _parse(self):
        props = self.source_data["Properties"]
        
        key_to_parser_function = {
            "HumanName": (parse_localization, "name"),
            "Description": parse_localization,
            "TextColor": (parse_hex, "text_color"),
            "BackgroundColor": (parse_hex, "background_color"),
            "ID": None,
        }
        
        self._process_key_to_parser_function(key_to_parser_function, props)
