"""Recording dicts over parsed game objects; install() patches json and Path.read_text."""
import json, os, re, sys
from pathlib import Path

OUT = os.environ["TRACE_OUT"] + "/" + os.environ["TRACE_NAME"] + f"-{os.getpid()}.tsv"
seen = set()
PAT = re.compile(r"current/Objects/(\w+)\.json$")
HERE = os.path.abspath(__file__)

def record(type_, path, kind):
    f = sys._getframe(2)
    while f and (os.path.abspath(f.f_code.co_filename) == HERE or "/lib/python" in f.f_code.co_filename):
        f = f.f_back
    file = f.f_code.co_filename if f else "?"
    for root in ("/src/backend/", "/src/wrfdb_bot/", "/tools/wrfdb_data/"):
        if root in file:
            file = file.split(root, 1)[1]
    line = f"{type_}\t{path}\t{kind}\t{file}"
    if line not in seen:
        seen.add(line)
        with open(OUT, "a") as h:
            h.write(line + "\n")

def wrap(v, t, p):
    if type(v) is dict:
        return TDict(v, t, p)
    if type(v) is list:
        return TList(v, t, p)
    return v

class TDict(dict):
    def __init__(self, d, t, p):
        super().__init__({k: wrap(v, t, f"{p}.{k}" if p else k) for k, v in d.items()})
        self.t, self.p = t, p
    def _rec(self, k):
        path = f"{self.p}.{k}" if self.p else str(k)
        record(self.t, path, "read" if dict.__contains__(self, k) else "read-absent")
    def __getitem__(self, k): self._rec(k); return super().__getitem__(k)
    def get(self, k, d=None): self._rec(k); return super().get(k, d)
    def __contains__(self, k): self._rec(k); return super().__contains__(k)
    def __iter__(self): record(self.t, self.p, "keys"); return super().__iter__()
    def keys(self): record(self.t, self.p, "keys"); return super().keys()
    def items(self): record(self.t, self.p, "keys"); return super().items()
    def values(self): record(self.t, self.p, "keys"); return super().values()

class TList(list):
    def __init__(self, l, t, p):
        super().__init__(wrap(v, t, p + "[]") for v in l)
        self.t, self.p = t, p
    def __iter__(self):
        if len(self) and not isinstance(list.__getitem__(self, 0), (dict, list)):
            record(self.t, self.p + "[]", "read")
        return super().__iter__()

class TStr(str):
    pass

def table(doc, t):
    return {k: wrap(v, t, "") for k, v in doc.items()}

def install():
    load, loads, read_text = json.load, json.loads, Path.read_text
    def load2(f, **kw):
        doc, m = load(f, **kw), PAT.search(str(getattr(f, "name", "")))
        return table(doc, m[1]) if m else doc
    def rt(self, *a, **kw):
        s, m = read_text(self, *a, **kw), PAT.search(str(self))
        if m:
            s = TStr(s); s.t = m[1]
        return s
    def loads2(s, **kw):
        doc = loads(s, **kw)
        return table(doc, s.t) if isinstance(s, TStr) else doc
    json.load, json.loads, Path.read_text = load2, loads2, rt
