#!/usr/bin/env python3
"""Re-write the car's physical_map.json (in CAR_DIR, e.g. cars/997) in its house style.

Small objects (a shape, a rule, a source) go on one line; anything that holds
a list of objects is spread out. Run it after editing the map by hand or by
script so diffs stay readable:

    ingest\\.venv\\Scripts\\python ingest\\format_map.py
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ORDER = ["schema", "about", "vehicle", "overviewPages", "componentHome", "notFittedComponents", "variants", "systems", "reference", "manualMap"]


def _flat(v) -> bool:
    items = v.values() if isinstance(v, dict) else v
    return all(not isinstance(x, dict) and (not isinstance(x, list) or all(not isinstance(y, (dict, list)) for y in x))
               for x in items)


def _inline(o) -> bool:
    if isinstance(o, dict):
        return all(not isinstance(v, (dict, list)) or _flat(v) for v in o.values())
    if isinstance(o, list):
        return all(not isinstance(x, dict) and (not isinstance(x, list) or _flat(x)) for x in o)
    return True


def _one(o) -> str:
    return json.dumps(o, ensure_ascii=False, separators=(", ", ": "))


def fmt(o, ind: int = 0) -> str:
    pad = " " * (ind + 2)
    if not isinstance(o, (dict, list)) or _inline(o):
        return _one(o)
    if isinstance(o, dict):
        rows = [f"{pad}{json.dumps(k)}: {fmt(v, ind + 2)}" for k, v in o.items()]
        return "{\n" + ",\n".join(rows) + "\n" + " " * ind + "}"
    rows = [f"{pad}{fmt(v, ind + 2)}" for v in o]
    return "[\n" + ",\n".join(rows) + "\n" + " " * ind + "]"


def dump(pm: dict) -> str:
    ordered = {k: pm[k] for k in ORDER if k in pm}
    ordered.update({k: v for k, v in pm.items() if k not in ordered})
    text = fmt(ordered) + "\n"
    assert json.loads(text) == pm
    return text


def main() -> int:
    if len(sys.argv) > 1:
        path = Path(sys.argv[1])
    else:
        root = Path(__file__).resolve().parent.parent
        # paths in the config file are relative to the folder it is in
        config = Path(os.environ.get("EXPLORER_CONFIG") or root / "config.json").resolve()
        cfg = json.loads(config.read_text(encoding="utf-8-sig"))
        path = config.parent / cfg["CAR_DIR"] / "physical_map.json"
    pm = json.loads(path.read_text(encoding="utf-8"))
    path.write_text(dump(pm), encoding="utf-8", newline="\n")
    print(f"formatted {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
