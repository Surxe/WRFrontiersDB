import os
from wrfdb_parser.parse.parsers.object import ParseObject

class RarityUpgradeCost(ParseObject):
    objects = dict()

    def __init__(self, id: str, rarity_ref: str, costs: dict):
        self.id = id
        self.rarity_ref = rarity_ref
        self.costs = costs
        
        self.objects[id] = self

    def _parse(self):
        pass
