#!/usr/bin/env python3
"""Build data/hierarchy.json from data/manual_tree.json and the car's physical_map.json.

physical_map.json is hand-authored and lives in the car folder (CAR_DIR in
config.json, e.g. cars/997): the car's dimensions, the physical systems
with their stand-in shapes in car coordinates, and the rules that say which
manual branch belongs to which system. This script joins the two, checks the
map, and reports every manual branch that no rule covers.

Run from the repo root:  ingest\\.venv\\Scripts\\python ingest\\build_hierarchy.py
Reads data/manual_tree.json and CAR_DIR/physical_map.json (plus config.json).

Without a manual (no pages folder in MANUAL_DIR) it still builds the car from
the map alone: systems, assemblies, the parts the map places, their shapes,
locations and notes. Nothing manual-derived is written, "manualUrlPrefix" is
null so the app knows, and page citations are kept as plain page numbers
without being checked. With a manual every check is as strict as ever.
Writes only data/hierarchy.json and data/hierarchy_report.md. Output is deterministic.
"""
from __future__ import annotations

import html
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from parts import REFERENCE, PageText, assign_pages, build_assemblies  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
XREF = "@xref"


def load_config() -> dict:
    # EXPLORER_CONFIG: another config file, for trying a second car without touching config.json.
    # Paths in a config file are relative to the folder it is in, unless absolute.
    path = Path(os.environ.get("EXPLORER_CONFIG") or ROOT / "config.json").resolve()
    cfg = json.loads(path.read_text(encoding="utf-8-sig"))  # -sig: Windows editors may add a byte-order mark
    cfg.setdefault("DATA_DIR", "data")
    cfg.setdefault("MANUAL_DIR", "manual")
    cfg.setdefault("MANUAL_URL_PREFIX", "/manual/")
    if not cfg.get("CAR_DIR"):
        raise SystemExit('config.json: set "CAR_DIR" to the folder that holds this car\'s hand-authored data, e.g. "cars/997"')
    for k in ("CAR_DIR", "MY_CAR_DIR", "DATA_DIR", "MANUAL_DIR", "SCANS_DIR", "RECORD_FILE"):
        if cfg.get(k):
            cfg[k] = str(path.parent / cfg[k])
    return cfg


class MapError(Exception):
    pass


# ---------------------------------------------------------------- geometry

def shape_bbox(sh: dict) -> dict:
    t = sh["type"]
    if t == "box":
        c, s = sh["center"], sh["size"]
        lo = [c[i] - s[i] / 2 for i in range(3)]
        hi = [c[i] + s[i] / 2 for i in range(3)]
    elif t in ("cyl", "wheel"):
        c, r, ln = sh["center"], sh["radius"], sh["length"]
        ax = "xyz".index(sh.get("axis", "y" if t == "wheel" else "z"))
        ext = [r, r, r]
        ext[ax] = ln / 2
        lo = [c[i] - ext[i] for i in range(3)]
        hi = [c[i] + ext[i] for i in range(3)]
    elif t == "tube":
        r = sh.get("radius", 15)
        pts = sh["path"]
        lo = [min(p[i] for p in pts) - r for i in range(3)]
        hi = [max(p[i] for p in pts) + r for i in range(3)]
    else:
        raise MapError(f"shape {sh.get('id')}: unknown type {t!r}")
    return {"min": [round(v) for v in lo], "max": [round(v) for v in hi]}


def union(boxes: list[dict]) -> dict:
    return {
        "min": [min(b["min"][i] for b in boxes) for i in range(3)],
        "max": [max(b["max"][i] for b in boxes) for i in range(3)],
    }


REQUIRED = {
    "box": ("center", "size"),
    "cyl": ("center", "radius", "length"),
    "wheel": ("center", "radius", "length"),
    "tube": ("path",),
}


def check_source(owner: str, src: dict | None, problems: list[str]) -> None:
    if not isinstance(src, dict) or src.get("kind") not in ("manual", "general"):
        problems.append(f"{owner}: missing or invalid source")
    elif src["kind"] == "manual" and not src.get("pages"):
        problems.append(f"{owner}: source is 'manual' but cites no page")


def iter_owned_shapes(sysd: dict):
    """Yield (owner label, shape) for a system's own shapes and those of its assemblies and parts."""
    for sh in sysd.get("shapes", []):
        yield sysd["id"], sh
    for a in sysd.get("assemblies", []):
        for sh in a.get("shapes", []):
            yield a["id"], sh
        for pt in a.get("parts", []):
            for sh in pt.get("shapes", []):
                yield f"{a['id']} / {pt['name']}", sh


def lay_over(pm: dict, mine: dict) -> list[str]:
    """Add one owner's notes (MY_CAR_DIR/physical_map.json) to the model's map, in place.

    mine["shapes"] maps a shape id to fields for that shape: today the "aftermarket" note that says
    what is fitted in place of the factory part. New fields go just ahead of "source", where the
    map keeps them. mine["assemblies"] maps an assembly id to that car's own "summary" and "note",
    which replace the model's, and to "addShapes": shapes only this car has (a part added to it,
    say), put at the end of the assembly's shapes or ahead of the shape named in "before". An added
    shape is checked like any other. Returns the problems found.
    """
    problems: list[str] = []
    theirs = dict(mine.get("assemblies", {}))
    for sysd in pm["systems"]:
        for a in sysd.get("assemblies", []):
            add = theirs.pop(a["id"], None)
            if not add:
                continue
            for k in ("summary", "note"):
                if k in add:
                    a[k] = add[k]
            shapes = a.setdefault("shapes", [])
            for sh in add.get("addShapes", []):
                sh = dict(sh)
                before = sh.pop("before", None)
                at = next((i for i, x in enumerate(shapes) if x.get("id") == before), None) if before else len(shapes)
                if at is None:
                    problems.append(f"MY_CAR_DIR/physical_map.json: {a['id']}: no shape '{before}' to put '{sh.get('id')}' before")
                    at = len(shapes)
                shapes.insert(at, sh)
    problems += [f"MY_CAR_DIR/physical_map.json: no assembly '{i}' in the car's physical_map.json" for i in theirs]
    extra = dict(mine.get("shapes", {}))
    for sysd in pm["systems"]:
        for _owner, sh in iter_owned_shapes(sysd):
            add = extra.pop(sh.get("id"), None)
            if not add:
                continue
            new = {k: v for k, v in add.items() if k not in sh}
            merged: dict = {}
            for k, v in sh.items():
                if k == "source":
                    merged.update(new)
                merged[k] = add.get(k, v)
            merged.update({k: v for k, v in new.items() if k not in merged})
            sh.clear()
            sh.update(merged)
    return problems + [f"MY_CAR_DIR/physical_map.json: no shape '{i}' in the car's physical_map.json" for i in extra]


def check_map(pm: dict, tree: dict, has_manual: bool = True) -> list[str]:
    problems: list[str] = []
    pages = {n["page"] for n in tree["nodes"].values() if "page" in n}
    seen: set[str] = set()
    shape_ids: set[str] = set()
    system_ids = {s["id"] for s in pm["systems"]}
    for sysd in pm["systems"]:
        sid = sysd["id"]
        if sid in seen:
            problems.append(f"duplicate system id {sid}")
        seen.add(sid)
        check_source(f"{sid}.location", sysd.get("location", {}).get("source"), problems)
        if not any(True for _ in iter_owned_shapes(sysd)):
            problems.append(f"{sid}: no shapes")
        for a in sysd.get("assemblies", []):
            if a["id"] in seen:
                problems.append(f"duplicate id {a['id']}")
            seen.add(a["id"])
            if not a["id"].startswith(sid + "."):
                problems.append(f"{a['id']}: assembly id must start with '{sid}.'")
            if a.get("location"):
                check_source(f"{a['id']}.location", a["location"].get("source"), problems)
            for pt in a.get("parts", []):
                if "location" in pt:
                    check_source(f"{a['id']} / {pt['name']}.location", pt["location"].get("source"), problems)
        # Shape ids live in their own namespace: an assembly and a shape may share a name.
        for owner, sh in iter_owned_shapes(sysd):
            hid = sh.get("id", "?")
            if hid in shape_ids:
                problems.append(f"duplicate shape id {hid}")
            shape_ids.add(hid)
            if not hid.startswith(sid + "."):
                problems.append(f"{hid}: shape id must start with '{sid}.'")
            for key in REQUIRED.get(sh.get("type"), ()):
                if key not in sh:
                    problems.append(f"{hid}: missing {key}")
            check_source(hid, sh.get("source"), problems)
    for name, home in pm.get("componentHome", {}).items():
        if home not in system_ids:
            problems.append(f"componentHome: {name!r} points at unknown system {home!r}")
    for owner, src in all_sources(pm):
        if not has_manual:
            break  # cited pages cannot be checked without the manual
        for p in src.get("pages", []) if isinstance(src, dict) else []:
            if p not in pages:
                problems.append(f"{owner}: cites manual page {p}, which does not exist")
    return problems


def all_sources(pm: dict):
    for k, src in pm["vehicle"].get("sources", {}).items():
        yield f"vehicle.{k}", src
    for sysd in pm["systems"]:
        yield f"{sysd['id']}.location", sysd.get("location", {}).get("source")
        for a in sysd.get("assemblies", []):
            yield f"{a['id']}.location", (a.get("location") or {}).get("source")
            for pt in a.get("parts", []):
                if "location" in pt:
                    yield f"{a['id']} / {pt['name']}.location", pt["location"].get("source")
        for owner, sh in iter_owned_shapes(sysd):
            yield sh.get("id", "?"), sh.get("source")


# ---------------------------------------------------------------- mapping

class Rules:
    """Longest-prefix match of a manual path against the map's rules."""

    def __init__(self, rules: list[dict], system_ids: set[str]):
        self.rules = []
        self.by_key: dict[tuple, int] = {}
        for i, r in enumerate(rules):
            targets = r["system"] if isinstance(r["system"], list) else [r["system"]]
            for t in targets:
                if t != XREF and t not in system_ids:
                    raise MapError(f"rule {r['path']}: unknown system {t!r}")
            sections = [r["section"]] if r.get("section") else ["repair", "parts"]
            rule = {"path": tuple(r["path"]), "targets": targets, "notFitted": r.get("notFitted"),
                    "sections": sections, "hits": 0, "index": i}
            self.rules.append(rule)
            for s in sections:
                key = (s, rule["path"])
                if key in self.by_key:
                    raise MapError(f"duplicate rule for {s}: {' > '.join(rule['path'])}")
                self.by_key[key] = len(self.rules) - 1

    def match(self, section: str, path: list[str]) -> dict | None:
        for n in range(len(path), 0, -1):
            i = self.by_key.get((section, tuple(path[:n])))
            if i is not None:
                return self.rules[i]
        return None

    def has_rule_below(self, section: str, path: list[str]) -> bool:
        p = tuple(path)
        return any(s == section and len(rp) > len(p) and rp[: len(p)] == p for (s, rp) in self.by_key)


def build(pm: dict, tree: dict, cfg: dict, has_manual: bool = True) -> tuple[dict, dict]:
    nodes = tree["nodes"]
    prefix = cfg["MANUAL_URL_PREFIX"] if has_manual else None
    system_ids = {s["id"] for s in pm["systems"]}
    rules = Rules(pm["manualMap"], system_ids)

    # Every page-bearing or leaf node resolves to exactly one rule.
    own: dict[tuple, dict] = {}
    unmapped: list[dict] = []
    coverage = {"nodes": 0, "mapped": 0, "xref": 0, "notFitted": 0, "unmapped": 0}
    for section, top in tree["sections"].items():
        stack = list(nodes[top]["children"])
        while stack:
            nid = stack.pop()
            n = nodes[nid]
            rule = rules.match(section, n["path"])
            if rule is None and not rules.has_rule_below(section, n["path"]):
                unmapped.append({"section": section, "path": n["path"], "id": nid})
                coverage["unmapped"] += count_subtree(nodes, nid)
                coverage["nodes"] += count_subtree(nodes, nid)
                continue
            coverage["nodes"] += 1
            if rule is not None:
                rule["hits"] += 1
                kind = "xref" if rule["targets"] == [XREF] else "notFitted" if rule["notFitted"] else "mapped"
                coverage[kind] += 1
                acc = own.setdefault((section, rule["path"]), {"pages": 0, "torques": 0, "images": 0, "parts": 0, "labor": 0})
                if "page" in n:
                    acc["pages"] += 1
                acc["torques"] += len(n.get("torques", ()))
                acc["images"] += len(n.get("images", ()))
                acc["parts"] += n["kind"] == "parts"
                acc["labor"] += n["kind"] == "labor"
            else:
                # A container above more specific rules, e.g. the top-level category folder.
                coverage["mapped"] += 1
            stack.extend(n["children"])

    path_index = {(n["section"], tuple(n["path"])): n for n in nodes.values() if n.get("path")}

    def root_entry(section: str, rule: dict) -> dict | None:
        n = path_index.get((section, rule["path"]))
        acc = own.get((section, rule["path"]))
        if n is None or acc is None:
            return None
        e = {"id": n["id"], "section": section, "path": list(rule["path"]), "pages": acc["pages"],
             "torques": acc["torques"], "images": acc["images"]}
        page_node = n if "page" in n else None
        if page_node:
            e["page"] = page_node["page"]
            e["url"] = page_node["url"]
        if rule["notFitted"]:
            e["notFitted"] = rule["notFitted"]
        return e

    if has_manual:
        owned, assign_report = assign_pages(tree, rules, pm.get("componentHome", {}), XREF, [s["id"] for s in pm["systems"]],
                                            pm.get("notFittedComponents", {}))
    else:
        owned, assign_report = {}, {}
    variants = pm.get("variants", {})
    text = PageText(ROOT / cfg.get("MANUAL_DIR", "manual"))
    out_nodes: dict[str, dict] = {}
    systems = []
    parts_report = {}
    for sysd in pm["systems"]:
        sid = sysd["id"]
        shapes = []
        for sh in sysd["shapes"]:
            sh = dict(sh)
            sh["bbox"] = shape_bbox(sh)
            shapes.append(sh)
        boxes = [s["bbox"] for s in shapes if not s.get("when")] or [s["bbox"] for s in shapes]
        asm_nodes, parts_report[sid] = build_assemblies(sysd, owned.get(sid, {}), text, variants, shape_bbox, union,
                                                        authored_only=not has_manual)
        out_nodes.update(asm_nodes)
        child_ids = parts_report[sid]["order"]
        boxes += [asm_nodes[c]["bbox"] for c in child_ids if asm_nodes[c]["bbox"]]
        # a system nothing is drawn for yet has no box (check_map reports it)
        bbox = union(boxes) if boxes else None
        roots, stats = [], {"pages": 0, "torques": 0, "images": 0, "partsPages": 0, "laborPages": 0}
        for rule in rules.rules:
            if sid not in rule["targets"]:
                continue
            for section in rule["sections"]:
                e = root_entry(section, rule)
                if e is None:
                    continue
                roots.append(e)
                if not rule["notFitted"]:
                    acc = own[(section, rule["path"])]
                    stats["pages"] += acc["pages"]
                    stats["torques"] += acc["torques"]
                    stats["images"] += acc["images"]
                    stats["partsPages"] += acc["parts"]
                    stats["laborPages"] += acc["labor"]
        roots.sort(key=lambda e: (e["section"] != "repair", e["path"]))
        out_nodes[sid] = {
            "id": sid, "name": sysd["name"], "level": 1, "kind": "system", "parent": "car", "children": child_ids,
            "color": sysd["color"], "summary": sysd["summary"], "location": sysd["location"],
            "explode": sysd.get("explode", [0, 0, 0]), "explodeLateral": sysd.get("explodeLateral", 0),
            "shapes": shapes, "bbox": bbox,
            "center": [round((bbox["min"][i] + bbox["max"][i]) / 2) for i in range(3)] if bbox else None,
            "manualRoots": roots, "stats": stats,
            "manualPages": [{"page": e["page"], "url": e["url"], "title": " > ".join(e["path"]), "section": e["section"]}
                            for e in roots if "page" in e and "notFitted" not in e],
            "images": [], "specs": [], "laborTime": [], "partNumbers": [], "dtcs": [], "symptoms": [], "notes": "",
        }
        systems.append(sid)

    v = dict(pm["vehicle"])
    model = v.get("bodyModel") or {}
    model_missing = None
    if str(model.get("url", "")).startswith("/") and not (ROOT / "app" / "public" / model["url"].lstrip("/")).is_file():
        # the 3D body model is a separate download; without the file the app draws the body itself
        model_missing = model["url"]
        v["bodyModel"] = None
    car_box = {"min": [-v["frontOverhang"], -v["width"] // 2, 0],
               "max": [v["wheelbase"] + v["rearOverhang"], v["width"] // 2, v["height"]]}
    out_nodes["car"] = {
        "id": "car", "name": v["name"], "level": 0, "kind": "car", "parent": None, "children": systems,
        "color": "#9db2c9", "summary": "", "location": {"text": "", "source": v["sources"]["dimensions"]},
        "explode": [0, 0, 0], "explodeLateral": 0, "shapes": [], "bbox": car_box,
        "center": [round((car_box["min"][i] + car_box["max"][i]) / 2) for i in range(3)],
        "manualRoots": [], "stats": {"pages": 0, "torques": 0, "images": 0, "partsPages": 0, "laborPages": 0},
        "manualPages": [], "images": [], "specs": [], "laborTime": [], "partNumbers": [], "dtcs": [],
        "symptoms": [], "notes": "",
    }

    # Reference material: non-physical manual categories, reachable from the car level and by search.
    refd = pm.get("reference")
    reference_id = None
    if refd and has_manual:  # reference material is manual pages only
        ref_nodes, parts_report[REFERENCE] = build_assemblies(refd, owned.get(REFERENCE, {}), text, variants, shape_bbox, union)
        out_nodes.update(ref_nodes)
        kids = parts_report[REFERENCE]["order"]
        reference_id = refd["id"]
        out_nodes[reference_id] = {
            "id": reference_id, "name": refd["name"], "level": 1, "kind": "reference", "parent": "car", "children": kids,
            "color": refd.get("color", "#8b97a6"), "summary": refd.get("summary", ""), "location": None,
            "shapes": [], "bbox": None, "center": None,
            "stats": {k: sum(ref_nodes[c]["stats"][k] for c in kids) for k in ("pages", "torques", "images")},
        }

    # Fault codes: the code's own chart page, and the part that page ended up on.
    page_part: dict[int, str] = {}
    for n in out_nodes.values():
        if n.get("kind") == "part":
            for p in n["pages"]:
                page_part.setdefault(p["page"], n["id"])
                for q in p.get("alsoAt", ()):
                    page_part.setdefault(q, n["id"])
    dtcs = {}
    for code, ids in sorted(tree.get("dtcIndex", {}).items()):
        pages = sorted({nodes[i]["page"] for i in ids if "page" in nodes[i]})
        if pages:
            dtcs[code] = {"page": pages[0], "url": f"{prefix}pages/{pages[0]}.html", "part": page_part.get(pages[0])}

    xref, not_fitted = [], []
    for rule in rules.rules:
        for section in rule["sections"]:
            e = root_entry(section, rule)
            if e is None:
                continue
            if rule["targets"] == [XREF]:
                x = {"name": rule["path"][-1], "section": section, "pages": e["pages"]}
                if "page" in e:
                    x["page"], x["url"] = e["page"], e["url"]
                xref.append(x)
            elif rule["notFitted"]:
                nf = {"name": rule["path"][-1], "section": section, "path": list(rule["path"]),
                      "reason": rule["notFitted"], "pages": e["pages"]}
                if "page" in e:
                    nf["page"], nf["url"] = e["page"], e["url"]
                not_fitted.append(nf)

    overview = []
    for p in pm.get("overviewPages", []) if has_manual else []:
        overview.append({"page": p["page"], "url": f"{prefix}pages/{p['page']}.html", "title": p["title"]})

    hierarchy = {
        "schema": 1, "vehicle": v, "manualUrlPrefix": prefix, "root": "car", "systems": systems,
        "nodes": out_nodes, "crossReference": xref, "notFitted": not_fitted,
        "unmapped": [{"section": u["section"], "path": u["path"]} for u in sorted(unmapped, key=lambda u: (u["section"], u["path"]))],
        "overviewPages": overview, "reference": reference_id, "dtcs": dtcs,
    }
    unused = [r for r in rules.rules if r["hits"] == 0]
    report = {"coverage": coverage, "unusedRules": [" > ".join(r["path"]) for r in unused] if has_manual else [],
              "parts": parts_report, "assign": assign_report, "hasManual": has_manual, "bodyModelMissing": model_missing}
    return hierarchy, report


def count_subtree(nodes: dict, nid: str) -> int:
    total, stack = 0, [nid]
    while stack:
        n = nodes[stack.pop()]
        total += 1
        stack.extend(n["children"])
    return total


def subtree_shapes(nodes: dict, nid: str) -> list[dict]:
    out, stack = [], [nid]
    while stack:
        n = nodes[stack.pop()]
        out.extend(n["shapes"])
        stack.extend(n["children"])
    return out


def report_md(h: dict, rep: dict, problems: list[str]) -> str:
    cov = rep["coverage"]
    if not rep.get("hasManual", True):
        return report_md_no_manual(h, problems)
    L = ["# Hierarchy build report", "",
         f"Manual nodes: {cov['nodes']:,}. Mapped to a system: {cov['mapped']:,}. Cross-reference data: {cov['xref']:,}. "
         f"Not fitted to this car: {cov['notFitted']:,}. Unmapped: {cov['unmapped']:,}.", "",
         "## Systems", "", "| System | Shapes | Cited from manual | General knowledge | Manual pages | Torques |", "|---|---:|---:|---:|---:|---:|"]
    for sid in h["systems"]:
        n = h["nodes"][sid]
        shapes = subtree_shapes(h["nodes"], sid)
        man = sum(1 for s in shapes if s["source"]["kind"] == "manual")
        L.append(f"| {n['name']} | {len(shapes)} | {man} | {len(shapes) - man} | {n['stats']['pages']:,} | {n['stats']['torques']} |")
    asg = rep.get("assign", {})
    L += ["", "## Components the manual files under more than one system", "",
          "Each was given to the system holding most of its pages (set `componentHome` in the map to override).", ""]
    L += [f"- {name}: kept in {', '.join(d['kept'])}; filed under {d['counts']}" for name, d in sorted(asg.get("resolved", {}).items())] or ["None."]
    L += ["", f"Reference-category pages attached to a named part instead: {asg.get('referenceAttached', 0)}."]
    for sid, pr in rep.get("parts", {}).items():
        L += ["", f"## {h['nodes'][sid]['name']}: assemblies and parts", "",
              "| Assembly | Parts | Placed in 3D | Pages | Torques | Part-number rows | Labor rows | Images |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
        for a in pr["assemblies"]:
            L.append(f"| {a['name']} | {a['parts']} | {a['placed']} | {a['pages']} | {a['torques']} | {a['partNumbers']} | {a['labor']} | {a['images']} |")
        L += ["", "Components not named in any assembly (put in the first one): " + (", ".join(pr["defaulted"]) or "none") + "."]
        L += ["", "Authored parts with no matching manual component: " + (", ".join(pr["missing"]) or "none") + "."]
    L += ["", "## Not fitted to this car (kept searchable)", ""]
    for nf in h["notFitted"]:
        L.append(f"- {nf['section']}: {' > '.join(nf['path'])} ({nf['pages']} pages): {nf['reason']}")
    L += ["", "## Cross-reference categories (attached to nodes later, not nodes themselves)", ""]
    for x in h["crossReference"]:
        L.append(f"- {x['section']}: {x['name']} ({x['pages']} pages)")
    L += ["", "## Unmapped manual branches", ""]
    L += [f"- {u['section']}: {' > '.join(u['path'])}" for u in h["unmapped"]] or ["None."]
    L += ["", "## Rules that matched nothing", ""]
    L += [f"- {r}" for r in rep["unusedRules"]] or ["None."]
    L += ["", "## Map problems", ""]
    L += [f"- {p}" for p in problems] or ["None."]
    return "\n".join(L) + "\n"


def report_md_no_manual(h: dict, problems: list[str]) -> str:
    """The report for a build from the map alone."""
    nodes = h["nodes"]
    L = ["# Hierarchy build report", "",
         "Built without a manual: the car comes from the map alone. Procedures, torques, part numbers, diagrams and "
         "fault codes are left out, the many parts that only the manual lists are not shown, and cited manual pages "
         "were not checked. Add a manual (see docs/SETUP.md) and build again to get them.", "",
         "## Systems", "", "| System | Assemblies | Parts placed | Shapes |", "|---|---:|---:|---:|"]
    for sid in h["systems"]:
        n = nodes[sid]
        kids = n["children"]
        L.append(f"| {n['name']} | {len(kids)} | {sum(len(nodes[k]['children']) for k in kids)} | {len(subtree_shapes(nodes, sid))} |")
    L += ["", "## Map problems", ""]
    L += [f"- {p}" for p in problems] or ["None."]
    return "\n".join(L) + "\n"


def load_tree(cfg: dict, data: Path) -> tuple[dict, bool]:
    """The parsed manual, or an empty one when there is no manual to parse."""
    manual = ROOT / cfg["MANUAL_DIR"]
    # decided by the manual folder, not by manual_tree.json: a tree left over from a manual that
    # has since been removed would fill the app with links to pages that are not there
    if not (manual / "pages").is_dir():
        return {"nodes": {}, "sections": {}, "dtcIndex": {}}, False
    tree_file = data / "manual_tree.json"
    if not tree_file.is_file():
        raise SystemExit(f"{tree_file} is missing: run ingest_manual.py first (the manual is at {manual}).")
    tree = json.loads(tree_file.read_text(encoding="utf-8"))
    # manual_tree.json must be the parse of the manual that is there now: pointing MANUAL_DIR at
    # another folder (or a manual the parser refused) leaves the old tree behind
    import check_manual

    car_file = ROOT / cfg["CAR_DIR"] / "car.json"
    checked = check_manual.inspect(manual, json.loads(car_file.read_text(encoding="utf-8")) if car_file.is_file() else None)
    if not (checked.usable and checked.matches):
        raise SystemExit(check_manual.report(manual, checked))
    pages_now = len(check_manual.numbered(manual / "pages"))
    parsed = tree.get("source", {}).get("pages")
    cover = tree["nodes"].get("p1", {}).get("name")
    if parsed != pages_now or (cover and checked.title and cover != checked.title):
        raise SystemExit(f"{tree_file} was made from a different manual ({parsed} pages, \"{cover}\") than the one at {manual} "
                         f"({pages_now} pages, \"{checked.title}\"). Run ingest_manual.py again.")
    return tree, True


def main() -> int:
    cfg = load_config()
    data = ROOT / cfg["DATA_DIR"]
    tree, has_manual = load_tree(cfg, data)
    pm = json.loads((ROOT / cfg["CAR_DIR"] / "physical_map.json").read_text(encoding="utf-8"))
    mine_file = ROOT / cfg["MY_CAR_DIR"] / "physical_map.json" if cfg.get("MY_CAR_DIR") else None
    own_problems = lay_over(pm, json.loads(mine_file.read_text(encoding="utf-8"))) if mine_file and mine_file.is_file() else []
    problems = own_problems + check_map(pm, tree, has_manual)
    try:
        hierarchy, rep = build(pm, tree, cfg, has_manual)
    except MapError as e:
        print(f"physical_map.json: {e}", file=sys.stderr)
        return 2
    data.mkdir(parents=True, exist_ok=True)
    (data / "hierarchy.json").write_text(
        json.dumps(hierarchy, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    (data / "hierarchy_report.md").write_text(report_md(hierarchy, rep, problems), encoding="utf-8", newline="\n")
    cov = rep["coverage"]
    if rep["bodyModelMissing"]:
        print(f"Body model app/public{rep['bodyModelMissing']} is not there: the app will draw the body itself.")
    if not has_manual:
        print(f"No manual at {ROOT / cfg['MANUAL_DIR']}: building from the map alone (see docs/SETUP.md to add one).")
    print(f"systems {len(hierarchy['systems'])}, shapes {sum(len(subtree_shapes(hierarchy['nodes'], s)) for s in hierarchy['systems'])}")
    print(f"manual nodes {cov['nodes']}: mapped {cov['mapped']}, xref {cov['xref']}, not fitted {cov['notFitted']}, unmapped {cov['unmapped']}")
    print(f"unmapped branches {len(hierarchy['unmapped'])}, unused rules {len(rep['unusedRules'])}, map problems {len(problems)}")
    for sid, pr in rep["parts"].items():
        n_parts = sum(a["parts"] for a in pr["assemblies"])
        print(f"{sid}: {len(pr['assemblies'])} assemblies, {n_parts} parts, {sum(a['placed'] for a in pr['assemblies'])} placed, "
              f"{sum(a['pages'] for a in pr['assemblies'])} pages, {len(pr['defaulted'])} in the general group, missing {pr['missing']}")
    for p in problems:
        print("  problem:", p)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
