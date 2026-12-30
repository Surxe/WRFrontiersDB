import os
from wrfdb_parser.parse.parsers.object import ParseObject
from wrfdb_parser.parse.parsers.module_stat import ModuleStat

class ModuleStatsTable(ParseObject):
    objects = dict()  # Dictionary to hold all ModuleStat instances
    
    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "AllModuleStats": (self._p_all_module_stats, "stats_refs"),
        }

        self._process_key_to_parser_function(key_to_parser_function, props)


    def _p_all_module_stats(self, data):
        parsed_stats_refs = dict()
        for stat_key, stat_data in data.items():
            stat_ref = ModuleStat.create_from_asset(stat_data).to_ref()
            parsed_stats_refs[stat_key] = stat_ref
        
        return parsed_stats_refs