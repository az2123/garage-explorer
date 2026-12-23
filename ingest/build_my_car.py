"""Build data/my_car.json and data/diagnose.json.

Reads, and never writes:
  - the maintenance record (RECORD_FILE): the source of truth for this car's state
  - service records/_transcription.md and the scan files next to it
  - data/hierarchy.json (to check every node, shape and page that is referenced)
  - diagnose_map.json in the car folder (CAR_DIR in config.json, e.g.
    cars/997; hand-authored): symptoms, weak points and fault-code wording
    that hold for any car of the model
  - my_car_map.json and diagnose_map.json in the owner's folder (MY_CAR_DIR;
    hand-authored): what ties this one car's record to parts, and its own
    issues and history

Writes only to data/: my_car.json, diagnose.json and my_car_report.md.

MY_CAR_DIR is optional. Without it there is no car of one's own: only the
model's diagnose.json is built, with no record or scans needed, and no
my_car.json. Without a manual (hierarchy.json built from the map alone),
references to parts only the manual lists are left out and counted, and cited
pages are not checked; with a manual both are errors, as ever.

The record is parsed as it stands, so editing it and re-running picks up the
change. The hand-authored maps only say which parts of the car each line is
about; anything that does not map is reported, not dropped. New scan files
that the transcription does not mention are listed as "not transcribed yet".
"""
from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import quote

import mdparse
from mdparse import plain

ROOT = Path(__file__).resolve().parent.parent
MONTHS = {m: i + 1 for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"])}
SCAN_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".pdf"}
STATUSES = ["replaced", "completed", "planned", "recommended", "inspect", "unconfirmed", "overdue", "open issue"]


def load_config() -> dict:
    # EXPLORER_CONFIG: another config file, for trying a second car without touching config.json.
    # Paths in a config file are relative to the folder it is in, unless absolute.
    path = Path(os.environ.get("EXPLORER_CONFIG") or ROOT / "config.json").resolve()
    cfg = json.loads(path.read_text(encoding="utf-8-sig"))  # -sig: Windows editors may add a byte-order mark
    cfg.setdefault("DATA_DIR", "data")
    cfg.setdefault("MANUAL_DIR", "manual")
    cfg.setdefault("SCANS_DIR", "service records")
    cfg.setdefault("SCANS_URL_PREFIX", "/scans/")
    cfg.setdefault("MANUAL_URL_PREFIX", "/manual/")
    if not cfg.get("CAR_DIR"):
        raise SystemExit('config.json: set "CAR_DIR" to the folder that holds this car\'s hand-authored data, e.g. "cars/997"')
    if cfg.get("MY_CAR_DIR") and not cfg.get("RECORD_FILE"):
        raise SystemExit('config.json: "MY_CAR_DIR" is set, so set "RECORD_FILE" to the car\'s maintenance record too (a Markdown file)')
    for k in ("CAR_DIR", "MY_CAR_DIR", "DATA_DIR", "MANUAL_DIR", "SCANS_DIR", "RECORD_FILE"):
        if cfg.get(k):
            cfg[k] = str(path.parent / cfg[k])
    return cfg


def sha(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", plain(text).lower()).strip("-")[:60]


def first_iso(text: str) -> str | None:
    m = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", text)
    if m:
        return m.group(1)
    m = re.search(r"\b(\d{4}-\d{2})\b(?!-)", text)
    if m:
        return m.group(1)
    m = re.search(r"\b(" + "|".join(MONTHS) + r")\s+(\d{1,2}),\s*(\d{4})\b", text, re.I)
    if m:
        return f"{m.group(3)}-{MONTHS[m.group(1).lower()]:02d}-{int(m.group(2)):02d}"
    m = re.search(r"\b(" + "|".join(MONTHS) + r")\s+(\d{4})\b", text, re.I)
    if m:
        return f"{m.group(2)}-{MONTHS[m.group(1).lower()]:02d}"
    return None


def all_iso(text: str) -> list[str]:
    return re.findall(r"\b\d{4}-\d{2}-\d{2}\b", text)


def first_miles(text: str) -> int | None:
    m = re.search(r"(?<![\d.$])(\d{1,3}(?:,\d{3})+|\d{4,6})\s*(?:mi\b|miles\b)", text)
    return int(m.group(1).replace(",", "")) if m else None


def part_numbers(text: str) -> list[str]:
    return sorted(set(re.findall(r"\b\d{3}[. ]\d{3}[. ]\d{3}[. ]\d{2}\b", text)))


class Problems:
    """Everything the build could not place or that disagrees; goes into the report."""

    def __init__(self):
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def error(self, msg: str):
        self.errors.append(msg)

    def warn(self, msg: str):
        self.warnings.append(msg)


class Car:
    """Checks node, shape and page references against the hierarchy."""

    def __init__(self, hier: dict, manual_dir: Path, problems: Problems):
        self.nodes = hier["nodes"]
        self.hier = hier
        self.manual_dir = manual_dir
        self.problems = problems
        # Built from the map alone? Then the many parts only the manual lists are not there, and
        # cited pages cannot be checked: references to either are let through or dropped, and counted.
        self.has_manual = hier.get("manualUrlPrefix") is not None
        self.dropped: list[str] = []
        self.shapes: dict[str, str] = {}
        for n in self.nodes.values():
            for s in n.get("shapes", []):
                self.shapes[s["id"]] = n["id"]

    def check_nodes(self, ids: list[str], where: str) -> list[str]:
        out = []
        for i in ids or []:
            if i in self.nodes:
                out.append(i)
            elif not self.has_manual:
                self.dropped.append(i)
            else:
                self.problems.error(f"{where}: no such node '{i}'")
        return out

    def check_shapes(self, ids: list[str], where: str) -> list[str]:
        out = []
        for i in ids or []:
            if i in self.shapes:
                out.append(i)
            else:
                self.problems.error(f"{where}: no such shape '{i}'")
        return out

    def check_pages(self, pages: list[int], where: str) -> list[int]:
        out = []
        for p in pages or []:
            if not self.has_manual or (self.manual_dir / "pages" / f"{p}.html").is_file():
                out.append(p)
            else:
                self.problems.error(f"{where}: manual page {p} does not exist")
        return out

    def check_source(self, src: dict | None, where: str) -> dict:
        if not src:
            return {"kind": "general"}
        if src.get("kind") == "manual":
            src = dict(src)
            src["pages"] = self.check_pages(src.get("pages", []), where)
            if not src["pages"]:
                self.problems.error(f"{where}: manual source without a valid page")
        elif src.get("kind") not in ("general", "record"):
            self.problems.error(f"{where}: source kind must be manual, record or general")
        return src

    def shapes_for(self, nodes: list[str]) -> list[str]:
        """Placeholders that stand for these nodes: their own, else their assembly's own."""
        out: list[str] = []
        for i in nodes:
            n = self.nodes[i]
            own = [s["id"] for s in n.get("shapes", [])]
            if not own and n["kind"] == "part" and n.get("parent"):
                own = [s["id"] for s in self.nodes[n["parent"]].get("shapes", [])]
            for s in own:
                if s not in out:
                    out.append(s)
        return out


def rule_nodes(rules: list[dict], text: str) -> list[str]:
    out: list[str] = []
    for r in rules:
        if re.search(r["re"], text, re.I) and not (r.get("not") and re.search(r["not"], text, re.I)):
            for n in r["nodes"]:
                if n not in out:
                    out.append(n)
    return out


def find_entry(entries: list[dict], text: str) -> dict | None:
    for e in entries:
        if re.search(e["match"], text, re.I):
            e["_used"] = True
            return e
    return None


# ---------------------------------------------------------------- the record

def status_of(text: str) -> tuple[str | None, bool]:
    """(status, a next service is planned) from the record's own Status wording."""
    t = plain(text).lower()
    done = bool(re.search(r"replaced|repaired|fixed|completed|upgraded|changed|installed|checked|flushed|\d{4}-\d{2}-\d{2}", t))
    if re.search(r"conflict|not documented|no replacement documented", t):
        return "unconfirmed", False
    if "overdue" in t:
        return "overdue", False
    if "inspect" in t:
        return "inspect", False
    if "planned" in t:
        return ("completed", True) if done and "current" not in t else ("planned", False)
    if "recommended" in t:
        return "recommended", False
    if "replaced" in t:
        return "replaced", False
    if done:
        return "completed", False
    return None, False


def read_record(path: Path, cmap: dict, car: Car, pb: Problems) -> dict:
    text = path.read_text(encoding="utf-8")
    doc = mdparse.parse(text)
    intro = " ".join(b["text"] for b in doc["intro"] if b["type"] == "p")
    out: dict = {
        "file": path.name,
        "hash": sha(text),
        "title": doc["title"],
        "updated": first_iso(intro),
        "intro": intro,
        "sections": [{"n": s["n"], "title": s["title"], "blocks": s["blocks"]} for s in doc["sections"]],
    }
    rules = cmap["rules"]

    # 1. vehicle overview
    overview = {}
    for t in mdparse.tables(mdparse.section(doc, 1)):
        for r in t["rows"]:
            if len(r) >= 2:
                overview[plain(r[0])] = r[1]
    out["overview"] = overview
    out["mileage"] = first_miles(overview.get("Mileage", ""))

    # 2. modifications
    mods = []
    for b in (mdparse.section(doc, 2) or {}).get("blocks", []):
        if b["type"] != "list":
            continue
        for it in b["items"]:
            e = find_entry(cmap.get("mods", []), it["text"]) or {}
            nodes = car.check_nodes(e.get("nodes", []), f"mod '{it['text'][:40]}'")
            if not nodes and not e.get("general"):
                pb.warn(f"Record section 2: modification not mapped to a part: \"{it['text']}\"")
            mods.append({"text": it["text"], "nodes": nodes, "replaces": e.get("replaces"), "aftermarket": e.get("aftermarket", True)})
    out["mods"] = mods

    # 3. maintenance and repair history: the status of each component
    items = []
    seen: dict[str, int] = {}
    for t in mdparse.tables(mdparse.section(doc, 3)):
        for r in mdparse.rows_as_dicts(t):
            title, status_text, details = r.get("Component", ""), r.get("Status", ""), r.get("Details", "")
            e = find_entry(cmap.get("items", []), plain(title)) or {}
            status, planned_next = status_of(status_text)
            if e.get("status"):
                status = e["status"]
            if status not in STATUSES:
                pb.warn(f"Record section 3: could not read a status from \"{plain(status_text)}\" ({plain(title)}); shown as unconfirmed")
                status = "unconfirmed"
            nodes = car.check_nodes(e.get("nodes") or rule_nodes(rules, plain(title)), f"item '{plain(title)}'")
            if not nodes:
                pb.warn(f"Record section 3: \"{plain(title)}\" is not mapped to any part")
            shapes = car.check_shapes(e["shapes"], f"item '{plain(title)}'") if "shapes" in e else car.shapes_for(nodes)
            iid = slug(title)
            seen[iid] = seen.get(iid, 0) + 1
            if seen[iid] > 1:
                iid += f"-{seen[iid]}"
            dates = all_iso(status_text) or ([first_iso(status_text)] if first_iso(status_text) else [])
            items.append({
                "id": iid,
                "title": plain(title),
                "status": status,
                "plannedNext": planned_next or bool(e.get("plannedNext")),
                "statusText": status_text,
                "details": details,
                "dates": dates,
                "dateInferred": bool(re.search(r"likely|inferred|~", status_text)),
                "mileage": first_miles(status_text),
                "partNumbers": part_numbers(details),
                "nodes": nodes,
                "shapes": shapes,
                "section": 3,
            })
    out["items"] = items

    # 4. oil log
    sec4 = mdparse.section(doc, 4)
    oil = []
    for t in mdparse.tables(sec4):
        for r in t["rows"]:
            if len(r) >= 2:
                m = re.search(r"([\d,]{4,})", r[0])
                oil.append({"odometer": int(m.group(1).replace(",", "")) if m else None, "odometerText": r[0], "text": r[1],
                            "approx": "~" in r[0]})
    out["oilLog"] = oil

    # 10, 11. wheels and tyres
    sec10 = mdparse.section(doc, 10)
    sets, current, prose = [], None, []
    for b in (sec10 or {}).get("blocks", []):
        if b["type"] == "h3":
            current = {"title": b["text"], "rows": [], "notes": []}
            sets.append(current)
        elif b["type"] == "table" and current is not None:
            current["head"] = [plain(h) for h in b["head"]]
            current["rows"] = b["rows"]
        elif b["type"] == "p":
            (current["notes"] if current is not None else prose).append(b["text"])
    pressures = []
    notes11 = []
    for b in (mdparse.section(doc, 11) or {}).get("blocks", []):
        if b["type"] == "table":
            pressures = [{"use": r[0], "front": r[1], "rear": r[2]} for r in b["rows"] if len(r) >= 3]
        elif b["type"] == "p":
            notes11.append(b["text"])
    out["wheels"] = {"sets": sets, "pressures": pressures, "pressureNotes": notes11}

    # 16. the next service plan
    sec16 = mdparse.section(doc, 16)
    plan = {"title": sec16["title"] if sec16 else "Service plan", "groups": [], "notes": []}
    group = None
    used: dict[str, int] = {}
    for b in (sec16 or {}).get("blocks", []):
        if b["type"] == "h3":
            group = {"title": b["text"], "lines": []}
            plan["groups"].append(group)
        elif b["type"] == "list":
            if group is None:
                group = {"title": "", "lines": []}
                plan["groups"].append(group)
            for it in b["items"]:
                e = find_entry(cmap.get("plan", []), it["text"]) or {}
                lid = e.get("id") or slug(it["text"])[:32]
                used[lid] = used.get(lid, 0) + 1
                if used[lid] > 1:
                    pb.error(f"plan: two record lines map to the same plan entry '{lid}'")
                where = f"plan '{lid}'"
                nodes = car.check_nodes(e.get("nodes", []), where)
                if not nodes and not e.get("noPart"):
                    pb.warn(f"Record section 16: \"{it['text'][:70]}\" is not mapped to any part")
                line = {
                    "id": lid,
                    "text": it["text"],
                    "checkedInRecord": bool(it["checked"]),
                    "nodes": nodes,
                    "shapes": car.check_shapes(e["shapes"], where) if "shapes" in e else car.shapes_for(nodes),
                    "preset": e.get("preset"),
                    "procedures": [],
                    "specs": [],
                    "steps": [],
                    "notes": e.get("notes", []),
                    "logTitle": e.get("logTitle") or plain(it["text"]),
                    "logKind": e.get("logKind", "service"),
                    "issue": e.get("issue"),
                }
                for p in e.get("procedures", []):
                    if car.check_pages([p["page"]], where):
                        line["procedures"].append(p)
                for s in e.get("specs", []):
                    line["specs"].append({**s, "source": car.check_source(s.get("source"), where)})
                for s in e.get("steps", []):
                    line["steps"].append({**s, "source": car.check_source(s.get("source"), where)})
                if not line["procedures"] and not e.get("noPart"):
                    pb.warn(f"Record section 16: \"{it['text'][:70]}\" has no manual procedure linked")
                group["lines"].append(line)
        elif b["type"] == "p":
            plan["notes"].append(b["text"])
    out["plan"] = plan

    # 17. priorities
    prios = []
    for t in mdparse.tables(mdparse.section(doc, 17)):
        for r in mdparse.rows_as_dicts(t):
            item = plain(r.get("Item", ""))
            e = find_entry(cmap.get("priorities", []), item) or {}
            nodes = car.check_nodes(e.get("nodes") or rule_nodes(rules, item), f"priority '{item}'")
            if not nodes and not e.get("issue"):
                pb.warn(f"Record section 17: priority \"{item}\" is not mapped to any part")
            prios.append({"priority": plain(r.get("Priority", "")), "item": item, "approach": r.get("Approach", ""),
                          "nodes": nodes, "issue": e.get("issue")})
    out["priorities"] = prios

    # 18. services in current ownership (the prior-owner rows come from the scans)
    own = []
    tabs = mdparse.tables(mdparse.section(doc, 18))
    out["historySummary"] = [mdparse.rows_as_dicts(t) for t in tabs]
    if len(tabs) >= 2:
        for r in mdparse.rows_as_dicts(tabs[1]):
            work = r.get("Work", "")
            own.append({"date": first_iso(r.get("Date", "")), "dateText": r.get("Date", ""), "odometer": None,
                        "odometerText": r.get("Miles", ""), "shop": r.get("Shop", ""), "work": work, "parts": "",
                        "files": [], "nodes": car.check_nodes(rule_nodes(rules, work), "ownership service"),
                        "source": "record", "note": "From the record; invoice not scanned"})
    out["ownershipVisits"] = own

    # 19. intervals
    intervals = []
    for t in mdparse.tables(mdparse.section(doc, 19)):
        for r in mdparse.rows_as_dicts(t):
            name = plain(r.get("Service", ""))
            e = find_entry(cmap.get("intervals", []), name) or {}
            where = f"interval '{name}'"
            nodes = car.check_nodes(e.get("nodes") or rule_nodes(rules, name), where)
            last = e.get("last")
            if last and last.get("date") and last["date"][:4] not in text:
                pb.warn(f"Interval \"{name}\": the map says last done {last['date']}, but the record does not mention {last['date'][:4]}")
            manual = e.get("manual")
            if manual:
                manual = {**manual, "pages": car.check_pages(manual.get("pages", []), where)}
            intervals.append({"id": slug(name), "service": name, "interval": r.get("Interval", ""), "nodes": nodes,
                              "shapes": car.check_shapes(e["shapes"], where) if "shapes" in e else car.shapes_for(nodes),
                              "every": e.get("every"), "last": last, "kind": e.get("kind", "dated"),
                              "uncertain": bool(e.get("uncertain")), "manual": manual, "note": e.get("note")})
            if not e:
                pb.warn(f"Record section 19: interval \"{name}\" has no entry in the map (shown as text only)")
    out["intervals"] = intervals

    # prose sections shown on the cards of the parts they are about
    narrative = []
    for e in cmap.get("narrative", []):
        sec = mdparse.section(doc, e["section"])
        if not sec:
            pb.warn(f"Record: section {e['section']} is in the map but not in the record")
            continue
        narrative.append({"section": sec["n"], "title": sec["title"], "nodes": car.check_nodes(e["nodes"], f"narrative {e['section']}")})
    out["narrative"] = narrative

    for key in ("mods", "items", "plan", "priorities", "intervals"):
        for e in cmap.get(key, []):
            if not e.get("_used") and not e.get("optional"):
                pb.warn(f"Map entry never matched anything in the record: {key} /{e['match']}/")
    out["_text"] = text
    return out


# ---------------------------------------------------------------- the scans

def resolve_file(token: str, files: list[str]) -> str | None:
    token = token.strip().strip("`").strip()
    if not token:
        return None
    for f in files:
        stem = Path(f).stem
        if stem == token or stem.endswith("_" + token) or f == token:
            return f
    return None


def read_scans(scans_dir: Path, prefix: str, cmap: dict, car: Car, pb: Problems) -> dict:
    files = sorted(f.name for f in scans_dir.iterdir() if f.is_file() and f.suffix.lower() in SCAN_EXT)
    docs = sorted(f.name for f in scans_dir.iterdir() if f.is_file() and f.suffix.lower() not in SCAN_EXT and f.name != "_transcription.md")
    tpath = scans_dir / "_transcription.md"
    out: dict = {"visits": [], "findings": [], "mileage": [], "unreadable": [], "claims": [], "files": [],
                 "notTranscribed": [], "otherDocuments": docs, "hash": None}
    url = lambda f: prefix + quote(f)
    referenced: set[str] = set()
    if not tpath.is_file():
        pb.warn("service records/_transcription.md is missing; scans are listed without any text")
        out["notTranscribed"] = [{"file": f, "url": url(f)} for f in files]
        return out
    text = tpath.read_text(encoding="utf-8")
    out["hash"] = sha(text)
    doc = mdparse.parse(text)
    out["intro"] = [b["text"] for b in doc["intro"] if b["type"] == "p"]
    m = re.search(r"from the (\d+) \.jpg scans", text)
    if m and int(m.group(1)) != len(files):
        pb.warn(f"Scans: the transcription says it covers {m.group(1)} scans, the folder holds {len(files)}")

    # mention of any file anywhere in the transcription counts as "transcribed"
    for f in files:
        stem = Path(f).stem
        short = stem.split("_")[-1]
        if stem in text or short in text:
            referenced.add(f)

    for t in mdparse.tables(mdparse.section(doc, 1)):
        for r in mdparse.rows_as_dicts(t):
            src = r.get("Source file(s)", "")
            fl = []
            for tok in re.split(r"[,;]", re.sub(r"\([^)]*\)", "", src)):
                if not tok.strip():
                    continue
                f = resolve_file(tok, files)
                if f:
                    fl.append({"file": f, "url": url(f)})
                    referenced.add(f)
                else:
                    pb.warn(f"Scans: visit {r.get('#')} cites \"{tok.strip()}\", which is not in the scans folder")
            work, parts = r.get("Work performed", ""), r.get("Notable parts / part numbers / fluids", "")
            odo = r.get("Odometer (mi)", "")
            mm = re.search(r"\b(\d{1,3}(?:,\d{3})+|\d{4,6})\b", odo)
            out["visits"].append({
                "n": int(r["#"]) if r.get("#", "").isdigit() else None,
                "date": first_iso(r.get("Date", "")),
                "dateText": r.get("Date", ""),
                "odometer": int(mm.group(1).replace(",", "")) if mm else None,
                "odometerText": odo,
                "shop": r.get("Shop", ""),
                "work": work,
                "parts": parts,
                "files": fl,
                "nodes": car.check_nodes(rule_nodes(cmap["rules"], plain(work)), f"visit {r.get('#')}"),
                "source": "scan",
            })
    for v in out["visits"]:
        if not v["nodes"]:
            pb.warn(f"Scans: visit {v['n']} ({v['dateText']}) is not mapped to any part")

    def bullets(n: int) -> list[str]:
        return [it["text"] for b in (mdparse.section(doc, n) or {}).get("blocks", []) if b["type"] == "list" for it in b["items"]]

    out["findings"] = bullets(2)
    out["unreadable"] = bullets(4)
    for line in bullets(3):
        m = re.match(r"(\d{4}-\d{2}-\d{2})\s*(?:→|->)\s*([\d,?]+)\s*(.*)", line)
        if m:
            miles = m.group(2).replace(",", "")
            out["mileage"].append({"date": m.group(1), "miles": int(miles) if miles.isdigit() else None,
                                   "text": (m.group(2) + " " + m.group(3)).strip()})
    for t in mdparse.tables(mdparse.section(doc, 5)):
        out["claims"] = [{"claim": r[0], "evidence": r[1], "status": r[2]} for r in t["rows"] if len(r) >= 3]
    out["files"] = [{"file": f, "url": url(f)} for f in files]
    out["notTranscribed"] = [{"file": f, "url": url(f)} for f in files if f not in referenced]
    return out


# ---------------------------------------------------------------- conflicts

def find_conflicts(rec: dict, scans: dict, cmap: dict, pb: Problems) -> list[dict]:
    out: list[dict] = []
    text = rec["_text"]

    # hand-listed conflicts, each kept only while its evidence is still in the files
    for c in cmap.get("conflicts", []):
        missing = [p for p in c.get("recordMust", []) if p.lower() not in text.lower()]
        if missing:
            pb.warn(f"Conflict \"{c['title']}\" was dropped: the record no longer contains \"{missing[0]}\". Review the map.")
            continue
        entry = {k: v for k, v in c.items() if k not in ("recordMust", "scans")}
        files = [f for f in scans["files"] if any(Path(f["file"]).stem.endswith(tok) for tok in c.get("scans", []))]
        if files:
            entry["files"] = files
        out.append(entry)

    # the record's own summary of the scans against the transcription
    by_date = {v["date"]: v for v in scans["visits"] if v["date"]}
    for table in rec["historySummary"][:1]:
        for r in table:
            d = first_iso(r.get("Date", ""))
            miles = re.search(r"\b(\d{1,3}(?:,\d{3})+)\b", r.get("Miles", ""))
            v = by_date.get(d or "")
            if d and len(d) == 10 and not v:
                out.append({"title": f"Record lists a visit on {d} that the transcription does not have",
                            "detail": f"Record section 18: {plain(r.get('Work', ''))[:160]}", "kind": "auto"})
            if v and miles and v["odometer"] and int(miles.group(1).replace(",", "")) != v["odometer"]:
                out.append({"title": f"Mileage differs for the {d} visit",
                            "detail": f"Record: {miles.group(1)} mi. Transcription: {v['odometer']:,} mi.", "kind": "auto",
                            "files": v["files"]})

    # dated work in the record's status table with no scan behind it
    scan_dates = {v["date"] for v in scans["visits"]}
    unscanned = sorted({d for it in rec["items"] for d in it["dates"] if len(d) == 10 and d not in scan_dates and it["status"] in ("replaced", "completed")})
    if unscanned:
        out.append({"title": "Dated work in the record with no invoice scan",
                    "detail": "The record gives these dates, but no scan in service records/ covers them: " + ", ".join(unscanned)
                              + ". They are shown as stated by the record, marked \"no scan\".", "kind": "auto"})
    if scans["notTranscribed"]:
        out.append({"title": f"{len(scans['notTranscribed'])} scan file(s) not transcribed yet",
                    "detail": "These files are in service records/ but _transcription.md does not mention them: "
                              + ", ".join(f["file"] for f in scans["notTranscribed"]), "kind": "auto",
                    "files": scans["notTranscribed"]})
    # odometer must never go down
    seq = sorted((v["date"], v["odometer"], v["n"]) for v in scans["visits"] if v["date"] and len(v["date"]) == 10 and v["odometer"])
    for a, b in zip(seq, seq[1:]):
        if b[1] < a[1]:
            out.append({"title": "Odometer goes backwards in the scans",
                        "detail": f"{a[0]}: {a[1]:,} mi, then {b[0]}: {b[1]:,} mi (visits {a[2]} and {b[2]}).", "kind": "auto"})
    return out


# ---------------------------------------------------------------- diagnose

def dtc_details(hier: dict, manual_dir: Path, dmap: dict, car: Car) -> dict:
    """Description and listed causes for every fault code, read from its chart page."""
    out = {}
    fams = dmap.get("dtcParts", [])
    for code, d in sorted(hier.get("dtcs", {}).items()):
        try:
            raw = (manual_dir / "pages" / f"{d['page']}.html").read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        m = re.search(r"<div class=[\"']main[\"']", raw)
        raw = raw[m.start():] if m else raw
        end = max(raw.rfind('<div class="theme-colors footer"'), raw.rfind("<div class='theme-colors footer'"))
        raw = raw[:end] if end > 0 else raw
        raw = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", raw)
        body = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", raw))).strip()
        while body.startswith(code + " "):
            body = body[len(code) + 1:]
        head = re.split(r" Diagnostic conditions| Possible fault causes?| Affected terminals| NOTE:?| Function description", body)[0].strip()
        cm = re.search(r"Possible fault causes?\s*(.*?)(?:Affected terminals|Diagnosis/troubleshooting|Function description|Fault effects|$)", body)
        causes = [c.strip(" -") for c in re.split(r"\s-\s", " " + cm.group(1))] if cm else []
        causes = [c for c in causes if 3 < len(c) < 160][:14]
        hay = (head + " | " + " | ".join(causes)).lower()
        nodes: list[dict] = []
        shapes: list[str] = []
        for f in fams:
            if re.search(f["re"], hay, re.I):
                for n in f["nodes"]:
                    if n in car.nodes and all(x["node"] != n for x in nodes):
                        nodes.append({"node": n, "why": f.get("label", ""), "last": bool(f.get("last"))})
                        if not f.get("last"):
                            # only a part's own placeholder, or one named for the family: never a guess
                            shapes += [s["id"] for s in car.nodes[n].get("shapes", [])]
                if not f.get("last"):
                    shapes += car.check_shapes(f.get("shapes", []), f"dtcParts /{f['re']}/")
        nodes.sort(key=lambda x: x["last"])
        out[code] = {"page": d["page"], "title": head[:160], "causes": causes, "parts": nodes, "shapes": list(dict.fromkeys(shapes))}
    return out


SYMPTOM_KEYS = ["id", "title", "keywords", "issue", "candidates"]
CANDIDATE_KEYS = ["title", "why", "check", "nodes", "source", "pages"]
WEAK_KEYS = ["id", "title", "severity", "nodes", "shapes", "source", "what", "signs", "manualSays", "checkPages", "myCar"]


def in_order(entry: dict, keys: list[str]) -> dict:
    """The entry with its fields in the usual order, whichever file each came from."""
    return {**{k: entry[k] for k in keys if k in entry}, **{k: v for k, v in entry.items() if k not in keys}}


def join_candidates(general: list[dict], mine: list[dict], where: str, pb: Problems) -> list[dict]:
    """A model symptom's candidate parts with one car's own laid over them.

    An entry with "candidate" names one of the model's candidates by title and replaces the fields it
    gives (this car's history in "why", say). Any other entry is a candidate of this car's own, put
    after the model's candidate that "after" names, or first without it.
    """
    out = [dict(c) for c in general]
    titles = {c["title"]: c for c in out}
    for m in mine:
        m = dict(m)
        if "candidate" in m:
            target = titles.get(m.pop("candidate"))
            if target is None:
                pb.error(f"{where}: MY_CAR_DIR/diagnose_map.json names a candidate the car's diagnose_map.json does not have")
                continue
            target.update(m)
            continue
        after = m.pop("after", None)
        if after is not None and after not in titles:
            pb.error(f"{where}: MY_CAR_DIR/diagnose_map.json puts a candidate after '{after}', which the car's diagnose_map.json does not have")
            continue
        at = 0 if after is None else next(i for i, c in enumerate(out) if c is titles[after]) + 1
        while at < len(out) and out[at].get("_own_after") == after:  # several of one's own keep their order
            at += 1
        out.insert(at, {**m, "_own_after": after})
    return [in_order({k: v for k, v in c.items() if k != "_own_after"}, CANDIDATE_KEYS) for c in out]


def join_diagnose(general: dict, mine: dict | None, pb: Problems) -> dict:
    """The car model's diagnose map with one owner's part laid over it.

    general (CAR_DIR/diagnose_map.json) holds what is true of any car of this model: symptoms, weak
    points and the wording that links fault-code charts to parts. mine (MY_CAR_DIR/diagnose_map.json)
    holds one car's own: its "issues", and under "symptoms" and "weakPoints" entries that are laid
    over the model's entry with the same id, field by field (a weak point's "myCar" history; for a
    symptom's "candidates" see join_candidates). A symptom whose id the model does not have is this
    car's own, listed ahead of the model's.
    """
    out = dict(general)
    mine = mine or {}
    out["issues"] = list(general.get("issues", [])) + list(mine.get("issues", []))
    for key, order in (("symptoms", SYMPTOM_KEYS), ("weakPoints", WEAK_KEYS)):
        ids = {e["id"] for e in general.get(key, [])}
        over = {e["id"]: e for e in mine.get(key, []) if e["id"] in ids}
        own = [e for e in mine.get(key, []) if e["id"] not in ids]
        joined = []
        for e in general.get(key, []):
            extra = dict(over.get(e["id"], {}))
            if key == "symptoms" and "candidates" in extra:
                extra["candidates"] = join_candidates(e.get("candidates", []), extra["candidates"], f"symptom '{e['id']}'", pb)
            joined.append(in_order({**e, **extra}, order))
        out[key] = [in_order(e, order) for e in own] + joined
    return out


def build_diagnose(dmap: dict, hier: dict, rec: dict | None, car: Car, manual_dir: Path, pb: Problems) -> dict:
    text = rec["_text"].lower() if rec else ""
    out: dict = {"schema": 1, "issues": [], "symptoms": [], "weakPoints": [], "dtcs": {}}

    def src(s, where):
        return car.check_source(s, where)

    for it in dmap.get("issues", []):
        where = f"issue '{it['id']}'"
        missing = [p for p in it.get("recordMust", []) if p.lower() not in text]
        if missing:
            pb.warn(f"Issue \"{it['title']}\" ({it['state']}): the record no longer contains \"{missing[0]}\". Check whether its state changed.")
        issue = {k: v for k, v in it.items() if k not in ("recordMust",)}
        issue["nodes"] = car.check_nodes(it.get("nodes", []), where)
        issue["tintNodes"] = car.check_nodes(it.get("tintNodes", []), where)
        issue["shapes"] = car.check_shapes(it["shapes"], where) if "shapes" in it else car.shapes_for(issue["tintNodes"] or issue["nodes"])
        issue["recordCheck"] = "ok" if not missing else f"record no longer says: {missing[0]}"
        for f in issue.get("facts", []):
            f["source"] = src(f.get("source"), where)
        for c in issue.get("causes", []):
            c["nodes"] = car.check_nodes(c.get("nodes", []), where + " cause")
            c["shapes"] = car.shapes_for(c["nodes"])
            c["source"] = src(c.get("source"), where)
        for s in issue.get("steps", []):
            s["nodes"] = car.check_nodes(s.get("nodes", []), where + " step")
            s["shapes"] = car.check_shapes(s["shapes"], where) if "shapes" in s else car.shapes_for(s["nodes"])
            s["source"] = src(s.get("source"), where + f" step {s.get('id')}")
            for p in s.get("pages", []):
                car.check_pages([p["page"]], where + f" step {s.get('id')}")
            known = {c["id"] for c in issue.get("causes", [])}
            for o in s.get("options", []):
                for cid in o.get("points", {}):
                    if cid not in known:
                        pb.error(f"{where} step {s.get('id')}: option points at unknown cause '{cid}'")
        out["issues"].append(issue)

    for s in dmap.get("symptoms", []):
        where = f"symptom '{s['id']}'"
        sym = dict(s)
        for c in sym.get("candidates", []):
            c["nodes"] = car.check_nodes(c.get("nodes", []), where)
            c["shapes"] = car.shapes_for(c["nodes"])
            c["source"] = src(c.get("source"), where)
        out["symptoms"].append(sym)

    for w in dmap.get("weakPoints", []):
        where = f"weak point '{w['id']}'"
        wp = dict(w)
        wp["nodes"] = car.check_nodes(w.get("nodes", []), where)
        wp["shapes"] = car.check_shapes(w["shapes"], where) if "shapes" in w else car.shapes_for(wp["nodes"])
        wp["source"] = src(w.get("source"), where)
        for p in wp.get("checkPages", []):
            car.check_pages([p["page"]], where)
        out["weakPoints"].append(wp)

    out["dtcs"] = dtc_details(hier, manual_dir, dmap, car)
    return out


# ---------------------------------------------------------------- report

def report_md(rec: dict, scans: dict, conflicts: list[dict], diag: dict, pb: Problems, car: Car) -> str:
    L = ["# My car: build report", "", f"Record: `{rec['file']}` (updated {rec['updated']}, hash {rec['hash']}).",
         f"Scans: {len(scans['files'])} files, {len(scans['visits'])} transcribed entries, {len(scans['notTranscribed'])} not transcribed.", ""]
    L += ["## Status items (record section 3)", "", "| Item | Status | Parts | Placeholders |", "|---|---|---|---|"]
    for it in rec["items"]:
        L.append(f"| {it['title']} | {it['status']}{' + next planned' if it['plannedNext'] else ''} | "
                 f"{', '.join(car.nodes[n]['name'] for n in it['nodes']) or '**not mapped**'} | {len(it['shapes'])} |")
    L += ["", "## Service plan (record section 16)", "", "| Line | Parts | Procedure pages | Specs |", "|---|---|---|---|"]
    for g in rec["plan"]["groups"]:
        for ln in g["lines"]:
            L.append(f"| {plain(ln['text'])[:70]} | {', '.join(car.nodes[n]['name'] for n in ln['nodes']) or '-'} | "
                     f"{', '.join(str(p['page']) for p in ln['procedures']) or '-'} | {len(ln['specs'])} |")
    L += ["", "## Intervals (record section 19)", "", "| Service | Record | Manual | Last | Parts |", "|---|---|---|---|---|"]
    for iv in rec["intervals"]:
        man = iv["manual"]
        L.append(f"| {iv['service']} | {plain(iv['interval'])[:60]} | {(man['text'] + ' (p. ' + ', '.join(map(str, man['pages'])) + ')') if man else '-'} | "
                 f"{(iv['last'] or {}).get('date') or '-'} | {', '.join(car.nodes[n]['name'] for n in iv['nodes']) or '-'} |")
    L += ["", "## Conflicts and gaps", ""]
    L += [f"- **{c['title']}**: {c['detail']}" for c in conflicts] or ["None."]
    L += ["", "## Diagnose data", "",
          f"{len(diag['issues'])} issues ({sum(1 for i in diag['issues'] if i['state'] == 'open')} open), {len(diag['symptoms'])} symptoms, "
          f"{len(diag['weakPoints'])} weak points ({sum(1 for w in diag['weakPoints'] if w['source']['kind'] == 'manual')} with manual support), "
          f"{len(diag['dtcs'])} fault codes ({sum(1 for d in diag['dtcs'].values() if d['parts'])} linked to parts).", ""]
    L += no_manual_lines(car)
    L += ["## Not mapped or not understood", ""]
    L += [f"- {w}" for w in pb.warnings] or ["Nothing."]
    if pb.errors:
        L += ["", "## Errors", ""] + [f"- {e}" for e in pb.errors]
    return "\n".join(L) + "\n"


def build_general(dmap: dict, hier: dict, car: Car, manual_dir: Path, data_dir: Path, pb: Problems) -> int:
    """No car of one's own is configured: only the diagnose data that holds for the model."""
    diag = build_diagnose(join_diagnose(dmap, None, pb), hier, None, car, manual_dir, pb)
    (data_dir / "diagnose.json").write_text(json.dumps(diag, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    # a my_car.json left by an earlier build with records would show someone's car in the app
    (data_dir / "my_car.json").unlink(missing_ok=True)
    L = ["# My car: build report", "",
         "No record of your own car is set up (\"MY_CAR_DIR\" and \"RECORD_FILE\" in config.json; see docs/SETUP.md), so the app has "
         "no \"My car\" tab. The diagnose data below holds for any car of this model.", "", "## Diagnose data", "",
         f"{len(diag['symptoms'])} symptoms, {len(diag['weakPoints'])} weak points "
         f"({sum(1 for w in diag['weakPoints'] if w['source']['kind'] == 'manual')} with manual support), {len(diag['dtcs'])} fault codes.", ""]
    L += no_manual_lines(car)
    if pb.errors:
        L += ["## Errors", ""] + [f"- {e}" for e in pb.errors]
    (data_dir / "my_car_report.md").write_text("\n".join(L) + "\n", encoding="utf-8", newline="\n")
    print(f"diagnose.json: {len(diag['symptoms'])} symptoms, {len(diag['weakPoints'])} weak points, {len(diag['dtcs'])} fault codes")
    print("my_car.json: not built (no record of your own car is set up; see docs/SETUP.md)")
    if not car.has_manual:
        print(f"no manual: {len(car.dropped)} references to parts only a manual lists were left out; cited pages were not checked")
    for e in pb.errors:
        print(f"  ERROR {e}", file=sys.stderr)
    return 1 if pb.errors else 0


def no_manual_lines(car: Car) -> list[str]:
    if car.has_manual:
        return []
    return ["## Built without a manual", "",
            f"{len(car.dropped)} references to parts that only a manual lists were left out "
            f"({len(set(car.dropped))} different parts), and cited manual pages were not checked. "
            "A misspelt part id cannot be told from a manual-only one here; with a manual it is an error.", ""]


def main() -> int:
    cfg = load_config()
    data_dir = ROOT / cfg["DATA_DIR"]
    manual_dir = ROOT / cfg.get("MANUAL_DIR", "manual")
    pb = Problems()
    hier = json.loads((data_dir / "hierarchy.json").read_text(encoding="utf-8"))
    car_dir = ROOT / cfg["CAR_DIR"]
    if not (car_dir / "diagnose_map.json").is_file() and not cfg.get("MY_CAR_DIR"):
        # a car that is only a parts map so far: the app is the plain explorer
        for stale in ("my_car.json", "diagnose.json"):
            (data_dir / stale).unlink(missing_ok=True)
        print(f"Nothing to build: {car_dir} has no diagnose_map.json and no record of your own car is set up (see docs/SETUP.md).")
        return 0
    dmap = json.loads((car_dir / "diagnose_map.json").read_text(encoding="utf-8")) if (car_dir / "diagnose_map.json").is_file() else {}
    car = Car(hier, manual_dir, pb)
    if not cfg.get("MY_CAR_DIR"):
        return build_general(dmap, hier, car, manual_dir, data_dir, pb)
    # One owner's car: the maps that tie the record to parts, and that car's side of the diagnose data.
    my_dir = ROOT / cfg["MY_CAR_DIR"]
    if not (my_dir / "my_car_map.json").is_file():
        raise SystemExit(f"{my_dir / 'my_car_map.json'} is missing. MY_CAR_DIR is the folder with your own car's my_car_map.json "
                         "(and optionally diagnose_map.json); leave MY_CAR_DIR out of config.json to run without a record. See docs/SETUP.md.")
    if not (ROOT / cfg["RECORD_FILE"]).is_file():
        raise SystemExit(f"The maintenance record {ROOT / cfg['RECORD_FILE']} (RECORD_FILE in config.json) is missing.")
    cmap = json.loads((my_dir / "my_car_map.json").read_text(encoding="utf-8"))
    mine_file = my_dir / "diagnose_map.json"
    dmap = join_diagnose(dmap, json.loads(mine_file.read_text(encoding="utf-8")) if mine_file.is_file() else None, pb)
    for r in cmap["rules"]:
        r["nodes"] = car.check_nodes(r["nodes"], f"rule /{r['re']}/")

    rec = read_record(ROOT / cfg["RECORD_FILE"], cmap, car, pb)
    scans = read_scans(ROOT / cfg.get("SCANS_DIR", "service records"), cfg["SCANS_URL_PREFIX"], cmap, car, pb)
    conflicts = find_conflicts(rec, scans, cmap, pb)
    for c in conflicts:
        if "nodes" in c:
            c["nodes"] = car.check_nodes(c["nodes"], f"conflict '{c['title'][:30]}'")
    diag = build_diagnose(dmap, hier, rec, car, manual_dir, pb)

    # link each status item to the scanned visit of the same date
    by_date: dict[str, list[dict]] = {}
    for v in scans["visits"]:
        if v["date"]:
            by_date.setdefault(v["date"], []).append(v)
    for it in rec["items"]:
        it["visits"] = [v["n"] for d in it["dates"] for v in by_date.get(d, [])]
        it["evidence"] = "scan" if it["visits"] else "record"

    reminders = []
    for e in cmap.get("eventReminders", []):
        reminders.append({**e, "nodes": car.check_nodes(e.get("nodes", []), "event reminder"),
                          "source": car.check_source(e.get("source"), "event reminder")})

    wheels = rec["wheels"]
    wmap = cmap.get("wheels", {})
    wheels["nodes"] = car.check_nodes(wmap.get("nodes", []), "wheels")
    wheels["shapes"] = car.check_shapes(wmap.get("shapes", []), "wheels")
    wheels["lugBolts"] = [{**s, "source": car.check_source(s.get("source"), "wheels")} for s in wmap.get("lugBolts", [])]
    wheels["manualPressures"] = [{**s, "source": car.check_source(s.get("source"), "wheels")} for s in wmap.get("manualPressures", [])]
    wheels["checks"] = wmap.get("checks", [])

    text = rec.pop("_text")
    gaps = mdparse.section(mdparse.parse(text), 20)
    my_car = {
        "schema": 1,
        "record": {k: rec[k] for k in ("file", "hash", "title", "updated", "intro", "sections")},
        "overview": rec["overview"],
        "mileage": {"value": rec["mileage"], "source": "record section 1"},
        "mods": rec["mods"],
        "items": rec["items"],
        "oilLog": rec["oilLog"],
        "wheels": wheels,
        "plan": rec["plan"],
        "priorities": rec["priorities"],
        "intervals": rec["intervals"],
        "eventReminders": reminders,
        "narrative": rec["narrative"],
        "history": sorted(scans["visits"] + rec["ownershipVisits"], key=lambda v: (v["date"] or "", v.get("n") or 99)),
        "findings": scans["findings"],
        "mileageTimeline": scans["mileage"],
        "unreadable": scans["unreadable"],
        "claims": scans["claims"],
        "scans": {"files": scans["files"], "notTranscribed": scans["notTranscribed"], "otherDocuments": scans["otherDocuments"], "hash": scans["hash"]},
        "conflicts": conflicts,
        "gaps": " ".join(b["text"] for b in (gaps or {}).get("blocks", []) if b["type"] == "p"),
        "warnings": pb.warnings,
    }
    (data_dir / "my_car.json").write_text(json.dumps(my_car, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    (data_dir / "diagnose.json").write_text(json.dumps(diag, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    (data_dir / "my_car_report.md").write_text(report_md(rec, scans, conflicts, diag, pb, car), encoding="utf-8", newline="\n")

    print(f"my_car.json: {len(rec['items'])} status items, {sum(len(g['lines']) for g in rec['plan']['groups'])} plan lines, "
          f"{len(rec['intervals'])} intervals, {len(my_car['history'])} history entries, {len(conflicts)} conflicts")
    print(f"diagnose.json: {len(diag['issues'])} issues, {len(diag['symptoms'])} symptoms, {len(diag['weakPoints'])} weak points, {len(diag['dtcs'])} fault codes")
    print(f"{len(pb.warnings)} warnings, {len(pb.errors)} errors (see data/my_car_report.md)")
    for e in pb.errors:
        print("ERROR:", e)
    return 1 if pb.errors else 0


if __name__ == "__main__":
    sys.exit(main())
