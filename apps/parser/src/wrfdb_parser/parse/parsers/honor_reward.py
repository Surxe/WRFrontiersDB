import os
from wrfdb_parser.parse.parsers.object import ParseObject
from wrfdb_parser.parse.parsers.localization_table import parse_localization

from wrfdb_parser.utils import asset_to_data, parse_colon_colon

class HonorReward(ParseObject):
    objects = dict()  # Dictionary to hold all HonorReward instances

    def _parse(self):
        props = self.source_data["Properties"]

        key_to_parser_function = {
            "DescriptionCombat": (parse_localization, "description"),
            "Name": parse_localization,
            "RewardProcessor": (self._p_reward_processor, "condition"),
            "RewardTrigger": (self._p_reward_processor, "condition"),
            "HonorPoints": "value",
            "HonorPointsExperimental": "value", # distinct experimental tuning value; diverges from HonorPoints in ~20% of objects
            "bIncremental": "value",
            "ProcessingTime": parse_colon_colon,
            "TitanCharge": "value",
            "AbilitiesCharge": "value", # successor to TitanCharge (titan->ability rework); mirrors TitanCharge where both present
            "PerUnit": "value",
            "ID": None,
        }

        self._process_key_to_parser_function(key_to_parser_function, props)


    def _p_reward_processor(self, data):
        data = asset_to_data(data)
        if "Properties" in data:
            return data["Properties"]#["PlayerStateProperty"]