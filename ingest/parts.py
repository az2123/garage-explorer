"""Build assembly and part nodes (hierarchy levels 2 and below).

The manual files the same component under several categories, each copy with
its own page numbers. Here a part is one component *name* inside one system:
all copies are merged, identical pages are kept once, and everything the pages
carry (torques, part numbers, labor times, tools, diagrams) is collected on the
part so a part card can show it.

Three kinds of material are kept apart:
  fitted      equipment this car has, grouped under the system's assemblies
  not fitted  equipment the option list rules out (Tiptronic, navigation, ...),
              kept searchable under a "Not fitted to this car" group
  reference   non-physical manual categories (service schedule, specifications,
              wiring diagrams, bulletins, fault codes). A reference page that
              belongs to a named component is attached to that part instead.
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

# Folder names that group pages of one component rather than naming a component.
GENERIC = {
    "Service and Repair", "Specifications", "Testing and Inspection", "Description and Operation", "Diagrams",
    "Locations", "Technical Service Bulletins", "Tools and Equipment", "Service Precautions", "Application and ID",
    "Adjustments", "Parts Information", "Labor Times", "Images",
}
GROUP_ORDER = [
    "Description and Operation", "Locations", "Service and Repair", "Adjustments", "Testing and Inspection",
    "Specifications", "Tools and Equipment", "Service Precautions", "Application and ID", "Diagrams",
    "Technical Service Bulletins", "Parts Information", "Labor Times", "Images",
]
# Top-level reference categories whose second level is worth its own entry.
SPLIT_TOP = {"Specifications", "Diagrams"}
PAGE_KINDS = ("content", "parts", "labor", "diagram", "stub")
MAX_MENTIONS = 14
REFERENCE = "reference"
# Words that mark a work step just before a part's name.
REMOVAL = re.compile(r"\b(remove|removing|unscrew|unclip|detach|disconnect|pull off|take out)\b[^.;:]*$", re.I)
ACTION = re.compile(r"\b(remove|removing|unscrew|unclip|detach|disconnect|pull off|take out|fit|install|installing|screw in|tighten|replace|check)\b[^.;:]*$", re.I)


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def ancestors(nodes: dict, n: dict, stop: set[str]) -> list[dict]:
    out = []
    p = n.get("parent")
    while p and p not in stop:
        a = nodes[p]
        out.append(a)
        p = a.get("parent")
    return out[::-1]


def component_of(nodes: dict, n: dict, stop: set[str]) -> tuple[str, list[str], list[str]]:
    """(component name, path to the component, the page's group path below it).

    Walking down from the top category, the component is the last folder before
    the first generic group name ("Service and Repair", ...). Anything below a
    generic name is page grouping, including bulletin and diagram sub-folders.
    Pages of a top-level reference category (Specifications, Diagrams, ...) have
    no component; they are named after the category, or its second level.
    """
    anc = [a["name"] for a in ancestors(nodes, n, stop)]
    full = anc + [n["name"]]
    for i, name in enumerate(anc):
        if name in GENERIC:
            if i == 0:
                if name in SPLIT_TOP and len(full) > 2:
                    return full[1], full[:2], full[2:]
                return name, full[:1], full[1:] or [name]
            return anc[i - 1], anc[:i], full[i:]
    if not anc:
        return n["name"], [], [n["name"]]
    return anc[-1], anc, [n["name"]]


def signature(n: dict) -> tuple:
    kind = n["kind"]
    if kind == "parts":
        return ("parts", json.dumps(n.get("parts"), sort_keys=True))
    if kind == "labor":
        return ("labor", json.dumps(n.get("labor"), sort_keys=True))
    return (kind, n["name"], n.get("title") or "", n.get("textLength"), n.get("excerpt") or "",
            tuple(n.get("images", ())), tuple(t["text"] for t in n.get("torques", ())))


class PageText:
    """Plain text of a manual page's main block, for finding where a part is mentioned."""

    def __init__(self, manual_dir: Path):
        self.dir = manual_dir / "pages"
        self.cache: dict[int, str] = {}

    def get(self, page: int) -> str:
        if page not in self.cache:
            try:
                raw = (self.dir / f"{page}.html").read_text(encoding="utf-8", errors="replace")
            except OSError:
                raw = ""
            m = re.search(r"<div class=[\"']main[\"']", raw)
            if m:
                raw = raw[m.start():]
            end = raw.rfind("<div class=\"theme-colors footer\"")
            if end < 0:
                end = raw.rfind("<div class='theme-colors footer'")
            if end > 0:
                raw = raw[:end]
            raw = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", raw)
            raw = re.sub(r"<[^>]+>", " ", raw)
            self.cache[page] = re.sub(r"\s+", " ", html.unescape(raw)).strip()
        return self.cache[page]


def group_rank(group: list[str]) -> int:
    return GROUP_ORDER.index(group[0]) if group and group[0] in GROUP_ORDER else len(GROUP_ORDER)


def assign_pages(tree: dict, rules, component_home: dict, xref: str, system_order: list[str],
                 not_fitted_names: dict[str, str]) -> tuple[dict, dict]:
    """Give every manual page to a part.

    Returns ({owner: {(component name, not-fitted reason or None): [(component path, group, node)]}}, report)
    where owner is a system id or REFERENCE. `not_fitted_names` marks components that are not on
    this car wherever the manual files them.
    """
    nodes = tree["nodes"]
    stop = {tree["root"], *tree["sections"].values()}
    entries = []
    fit_count: dict[str, dict[str, int]] = {}
    nf_home: dict[str, tuple[list[str], str]] = {}
    for n in nodes.values():
        if n["kind"] not in PAGE_KINDS or "page" not in n:
            continue
        rule = rules.match(n["section"], n["path"])
        if rule is None:
            continue
        name, cpath, group = component_of(nodes, n, stop)
        targets = [t for t in rule["targets"] if t != xref]
        reason = rule["notFitted"] or (not_fitted_names.get(name) if targets else None)
        kind = "xref" if not targets else "nf" if reason else "fit"
        entries.append((kind, name, cpath, group, n, targets, reason))
        if kind == "fit":
            c = fit_count.setdefault(name, {})
            for t in targets:
                c[t] = c.get(t, 0) + 1
        elif kind == "nf":
            nf_home.setdefault(name, (targets, reason))

    report = {"resolved": {}, "referenceAttached": 0}

    def homes(name: str) -> list[str] | None:
        if name in component_home:
            return [component_home[name]]
        c = fit_count.get(name)
        if not c:
            return None
        top = max(c.values())
        out = [s for s in system_order if c.get(s) == top]
        if len(c) > len(out):
            report["resolved"][name] = {"kept": out, "counts": dict(sorted(c.items()))}
        return out

    out: dict[str, dict[tuple, list]] = {}

    def put(owner: str, key: tuple, item: tuple) -> None:
        out.setdefault(owner, {}).setdefault(key, []).append(item)

    for kind, name, cpath, group, n, targets, reason in entries:
        item = (cpath, group, n)
        if kind == "nf":
            for t in targets:
                put(t, (name, reason), item)
            continue
        h = homes(name)
        if h:
            if kind == "xref":
                report["referenceAttached"] += 1
            for t in h:
                put(t, (name, None), item)
        elif name in nf_home:
            for t in nf_home[name][0]:
                put(t, (name, nf_home[name][1]), item)
        else:
            put(REFERENCE, (name, None), item)
    return out, report


def variant_of(groups: list[str], variants: dict) -> str | None:
    """Reason a parts or labor row does not apply to this car, from its headings."""
    for g in groups:
        v = variants.get(g)
        if v and not v.get("fits", True):
            return v.get("why", g)
    return None


def build_part(name: str, entries: list[tuple], variants: dict) -> dict:
    """Merge every manual copy of one component into one part record."""
    entries = sorted(entries, key=lambda e: (e[2]["section"] != "repair", e[2]["page"]))
    kept: dict[tuple, dict] = {}
    sources: set[tuple] = set()
    for cpath, group, n in entries:
        sources.add((n["section"], tuple(cpath)))
        sig = signature(n)
        if sig in kept:
            kept[sig]["alsoAt"].append(n["page"])
            continue
        kept[sig] = {"node": n, "group": group, "alsoAt": []}

    pages, torques, part_numbers, text_pns, labor, tools, caps, dtcs = [], [], [], {}, [], {}, [], set()
    description = None
    seen_caps: set = set()
    for k in sorted(kept.values(), key=lambda k: (group_rank(k["group"]), k["node"]["section"] != "repair", k["node"]["page"])):
        n, group = k["node"], k["group"]
        page = n["page"]
        entry = {"page": page, "url": n["url"], "kind": n["kind"], "section": n["section"],
                 "group": group[0], "label": " › ".join(group)}
        if n.get("title") and n["title"].split(": ")[-1] not in group:
            entry["title"] = n["title"]
        if n.get("images"):
            entry["images"] = n["images"]
        if n.get("torques"):
            entry["torques"] = len(n["torques"])
        if k["alsoAt"]:
            entry["alsoAt"] = sorted(k["alsoAt"])
        pages.append(entry)
        for t in n.get("torques", ()):
            torques.append({**t, "page": page})
        for row in n.get("parts", ()) if n["kind"] == "parts" else ():
            row = {**row, "page": page}
            why = variant_of(row.get("group", []) + [row.get("name") or ""], variants)
            if why:
                row["notThisCar"] = why
            part_numbers.append(row)
        for row in n.get("labor", ()) if n["kind"] == "labor" else ():
            row = {**row, "page": page}
            why = variant_of(row.get("group", []) + [row.get("item") or ""], variants)
            if why:
                row["notThisCar"] = why
            labor.append(row)
        for pn in n.get("partNumbers", ()):
            text_pns.setdefault(pn["pn"], {**pn, "page": page})
        for tool in n.get("tools", ()):
            tools.setdefault(tool["tool"], {**tool, "page": page})
        for c in n.get("capacities", ()):
            c = {**c, "page": page} if isinstance(c, dict) else {"text": c, "page": page}
            if c.get("text") not in seen_caps:  # the same sentence recurs on many fault-code pages
                seen_caps.add(c.get("text"))
                caps.append(c)
        dtcs.update(n.get("dtcs", ()))
        if description is None and group[0] == "Description and Operation" and n.get("excerpt"):
            description = {"text": n["excerpt"], "page": page}

    return {
        "name": name,
        "sources": [{"section": s, "path": list(p)} for s, p in sorted(sources)],
        "pages": pages,
        "description": description,
        "torques": torques,
        "partNumbers": part_numbers,
        "textPartNumbers": list(text_pns.values()),
        "labor": labor,
        "tools": list(tools.values()),
        "capacities": caps,
        "dtcs": sorted(dtcs),
        "_kept": [k["node"] for k in kept.values()],
        "_paths": sorted({tuple(p) for _, p in sources}),
    }


def find_mentions(part: dict, aliases: list[str], scope: list[tuple], text: PageText) -> tuple[list[dict], list[dict]]:
    """Procedure pages of other parts that mention this one, with the step around the mention."""
    own = {n["page"] for n in part["_kept"]}
    pat = re.compile("|".join(re.escape(a) for a in aliases), re.I)
    mentions, related = [], []
    seen_torque: set[str] = set()
    for owner, group, n in scope:
        if n["page"] in own or n["kind"] != "content":
            continue
        body = text.get(n["page"])
        hits = list(pat.finditer(body))
        if not hits:
            continue
        # Prefer the mention that is a work step ("Remove chain tensioner ...") over a passing reference.
        step = next((h for h in hits if ACTION.search(body[max(0, h.start() - 45): h.start()])), None)
        m = step or hits[0]
        a = max(0, m.start() - 130)
        b = min(len(body), m.end() + 170)
        snippet = body[a:b]
        if a > 0:
            snippet = "…" + snippet.split(" ", 1)[-1]
        if b < len(body):
            snippet = snippet.rsplit(" ", 1)[0] + "…"
        removal = bool(step and REMOVAL.search(body[max(0, step.start() - 45): step.start()]))
        mentions.append({"page": n["page"], "url": n["url"], "label": f"{owner} › {' › '.join(group)}",
                         "count": len(hits), "snippet": snippet, "step": bool(step), "removal": removal})
        for t in n.get("torques", ()):
            blob = " ".join(str(t.get(k, "")) for k in ("text", "context", "heading"))
            if pat.search(blob) and t["text"] not in seen_torque:
                seen_torque.add(t["text"])
                related.append({**t, "page": n["page"]})
    mentions.sort(key=lambda x: (not x["removal"], not x["step"], -x["count"], x["page"]))
    return mentions[:MAX_MENTIONS], related


def pick_assembly(part: dict, assemblies: list[dict], by_component: dict[str, str], default_id: str) -> tuple[str, bool]:
    """Assembly for a part: a name listed in `components` wins, then the longest matching `paths` prefix."""
    if part["name"] in by_component:
        return by_component[part["name"]], True
    best, best_len = None, 0
    for a in assemblies:
        for prefix in a.get("paths", []):
            k = len(prefix)
            if k > best_len and any(tuple(p[:k]) == tuple(prefix) for p in part["_paths"]):
                best, best_len = a["id"], k
    return (best, True) if best else (default_id, False)


def empty_part(name: str) -> dict:
    """A part the map places, when there is no manual to say anything more about it."""
    return {"name": name, "sources": [], "pages": [], "description": None, "torques": [], "partNumbers": [],
            "textPartNumbers": [], "labor": [], "tools": [], "capacities": [], "dtcs": [], "_kept": [], "_paths": []}


def build_assemblies(sysd: dict, owned: dict[tuple, list], text: PageText, variants: dict,
                     shape_bbox, union, authored_only: bool = False) -> tuple[dict[str, dict], dict]:
    """Returns {node id: node} for the system's assemblies and parts, plus report data.

    authored_only: there is no manual, so the parts are the ones the map itself places (its
    assemblies' "parts"), each in the assembly it is written under. Their ids are the same as
    with a manual, so notes and records keep pointing at them.
    """
    sid = sysd["id"]
    assemblies = [dict(a) for a in sysd.get("assemblies", [])]
    if not any(a.get("default") for a in assemblies):
        assemblies.insert(0, {"id": f"{sid}.general", "name": f"{sysd['name']}: general", "default": True,
                              "summary": "System-wide procedures, specifications and anything not grouped elsewhere"})
    by_component = {name: a["id"] for a in assemblies for name in a.get("components", [])}
    default_id = next(a["id"] for a in assemblies if a.get("default"))
    rename = sysd.get("rename", {})  # display names for manual folder names that read badly

    parts = {key: build_part(key[0], entries, variants) for key, entries in owned.items()}
    written_under = {pt["name"]: a["id"] for a in assemblies for pt in a.get("parts", [])}
    if authored_only:
        parts = {(name, None): empty_part(name) for name in written_under}
    nf_id = f"{sid}.notfitted"
    if any(key[1] for key in parts):
        assemblies.append({"id": nf_id, "name": "Not fitted to this car", "notFitted": True,
                           "summary": "Covered by the manual but not on this car. Kept so it can still be searched."})

    # Mentions are searched over the system's de-duplicated procedure pages (fitted parts only).
    scope, seen = [], set()
    for key in sorted(parts, key=lambda k: (k[0].lower(), k[1] or "")):
        if key[1]:
            continue
        for n in parts[key]["_kept"]:
            if n["page"] not in seen:
                seen.add(n["page"])
                label = next(e["label"] for e in parts[key]["pages"] if e["page"] == n["page"])
                scope.append((key[0], [label], n))

    nodes: dict[str, dict] = {}
    report = {"assemblies": [], "defaulted": [], "missing": []}
    authored_names = {pt["name"]: pt for a in assemblies for pt in a.get("parts", [])}
    report["missing"] = [name for name in authored_names if (name, None) not in parts]

    children: dict[str, list[str]] = {a["id"]: [] for a in assemblies}
    for key in sorted(parts, key=lambda k: (k[0].lower(), k[1] or "")):
        name, reason = key
        part = parts[key]
        if reason:
            aid, authored = nf_id, {}
        else:
            aid, found = (written_under[name], True) if authored_only else pick_assembly(part, assemblies, by_component, default_id)
            if not found:
                report["defaulted"].append(name)
            authored = authored_names.get(name, {})
        shapes = []
        for sh in authored.get("shapes", []):
            sh = dict(sh)
            sh["bbox"] = shape_bbox(sh)
            shapes.append(sh)
        mentions, related = ([], [])
        if authored.get("aliases"):
            mentions, related = find_mentions(part, authored["aliases"], scope, text)
        pid = base = f"{aid}/{slug(name)}"
        k = 2
        while pid in nodes:  # e.g. "Ignition Cable Connector" and "Ignition Cable, Connector"
            pid = f"{base}-{k}"
            k += 1
        bbox = union([s["bbox"] for s in shapes]) if shapes else None
        images = sum(len(e.get("images", ())) for e in part["pages"])
        node = {
            "id": pid, "name": rename.get(name, name), "level": 3, "kind": "part", "parent": aid, "children": [],
            "summary": "", "location": authored.get("location"), "note": authored.get("note", ""),
            "shapes": shapes, "bbox": bbox,
            "center": [round((bbox["min"][i] + bbox["max"][i]) / 2) for i in range(3)] if bbox else None,
            "sources": part["sources"], "pages": part["pages"], "description": part["description"],
            "torques": part["torques"], "partNumbers": part["partNumbers"], "textPartNumbers": part["textPartNumbers"],
            "labor": part["labor"], "tools": part["tools"], "capacities": part["capacities"], "dtcs": part["dtcs"],
            "mentions": mentions, "relatedTorques": related,
            "stats": {"pages": len(part["pages"]), "torques": len(part["torques"]) + len(related),
                      "partNumbers": len(part["partNumbers"]), "labor": len(part["labor"]), "images": images},
        }
        if reason:
            node["notFitted"] = reason
        nodes[pid] = node
        children[aid].append(pid)

    for a in assemblies:
        shapes = []
        for sh in a.get("shapes", []):
            sh = dict(sh)
            sh["bbox"] = shape_bbox(sh)
            shapes.append(sh)
        kids = children[a["id"]]
        if not kids and not shapes:
            continue
        boxes = [s["bbox"] for s in shapes if not s.get("when")] or [s["bbox"] for s in shapes]
        boxes += [nodes[c]["bbox"] for c in kids if nodes[c]["bbox"]]
        bbox = union(boxes) if boxes else None
        stats = {k: sum(nodes[c]["stats"][k] for c in kids) for k in ("pages", "torques", "partNumbers", "labor", "images")}
        node = {
            "id": a["id"], "name": a["name"], "level": 2, "kind": "assembly", "parent": sid, "children": kids,
            "summary": a.get("summary", ""), "location": a.get("location"), "note": a.get("note", ""),
            "shapes": shapes, "bbox": bbox,
            "center": [round((bbox["min"][i] + bbox["max"][i]) / 2) for i in range(3)] if bbox else None,
            "stats": stats,
        }
        if a.get("notFitted"):
            node["notFitted"] = "Not fitted to this car"
        nodes[a["id"]] = node
        report["assemblies"].append({"id": a["id"], "name": a["name"], "parts": len(kids),
                                     "placed": sum(1 for c in kids if nodes[c]["bbox"]), **stats})
    report["order"] = [a["id"] for a in assemblies if a["id"] in nodes]
    return nodes, report
