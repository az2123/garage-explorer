#!/usr/bin/env python3
"""Phase 1 ingest: offline service manual -> data/manual_tree.json

    python ingest/ingest_manual.py            (from the repo root)

Reads MANUAL_DIR in place (never writes there) and writes only to DATA_DIR:

    data/manual_tree.json     every manual page as a node in one tree
    data/ingest_report.json   counts, orphans, broken links, anomalies
    data/ingest_report.md     the same, readable

Re-runnable and idempotent: the output depends only on the manual's files, so
two runs over the same manual produce byte-identical JSON.

How the manual is laid out (what this script relies on):
  * pages/1.html links to two root indexes: 2 (Repair and Diagnosis) and
    3 (Parts and Labor).
  * An "index" page holds a <ul> tree. Every <a> in it has a `name` attribute
    with its full URL-encoded path inside that page; anchors with an href are
    pages, anchors without one are folders. <li> tags are never closed, so the
    hierarchy is taken from the `name` path, not from the HTML nesting.
  * Index pages nest: a link in a root index often opens another index page.
  * Everything else is a content page, a parts table, a labor-times table, or
    a clickable exploded diagram ("Images" pages in Parts and Labor).
  * Every page carries a breadcrumb. It is used to cross-check the crawl and
    to place the few pages no index links to.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import quote, unquote

from bs4 import BeautifulSoup, Tag

ROOT = Path(__file__).resolve().parent.parent
DEFAULTS = {
    "MANUAL_DIR": "manual",
    "DATA_DIR": "data",
    "MANUAL_URL_PREFIX": "/manual/",
}
SECTIONS = {2: "repair", 3: "parts"}
SCHEMA_VERSION = 1

PAGE_HREF = re.compile(r"^(?:\.\./)?pages/(\d+)\.html(?:#(.*))?$")
NM_RE = re.compile(r"(?<![\w.,])(\d+(?:[.,]\d+)?)\s*Nm\b")
FTLB_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:ft\.?\s*[-/]?\s*lbs?|ftlbs?)\b", re.I)
FTLB_ALT_RE = re.compile(r"Nm\s*\(ftlb\.?\)\s*\(\s*\+?\s*(\d+(?:[.,]\d+)?)\s*\)")
DTC_RE = re.compile(r"\b([PBCU][0-9][0-9A-F]{3})\b")
TOOL_WORD_RE = re.compile(
    r"\b(?:tools?|puller|gauge|tester|wrench|adapter|mandrel|pliers|sleeve|bridge|fixture)\b", re.I
)
CAP_QTY_RE = re.compile(
    r"\b\d+(?:[.,]\d+)?\s*(?:liters?|litres?|ltr\.?|l\b|cm3|cc\b|ml\b|quarts?|qts?\b|US gal)", re.I
)
CAP_WORD_RE = re.compile(r"oil|coolant|fluid|capacity|filling|refrigerant|fuel|ATF", re.I)
BARE_TORQUE_RE = re.compile(
    r"(?i)tightening torque|final tightening|initial tightening|torque|\bNm\b|\bor\b|"
    r"ft\.?\s*[-/]?\s*lbs?\.?|ftlbs?\.?|\bstep\b|\bto\b|\d")
STUB_MARK = "full subscription is required"
PX_RE = re.compile(r"(left|top|width|height)\s*:\s*(-?\d+)px")


# --------------------------------------------------------------------------
# small helpers
# --------------------------------------------------------------------------
def norm(s: str) -> str:
    return " ".join(s.replace("\xa0", " ").split())


def key_name(s: str) -> str:
    return norm(s).casefold()


def num(s: str) -> float:
    return float(s.replace(",", "."))


def canon_frag(raw: str) -> str:
    """Canonical form of an in-page path ('A%20B/C/'), safe to compare."""
    parts = [p for p in raw.split("/") if p != ""]
    return "/".join(quote(unquote(p), safe="") for p in parts) + "/"


def frag_names(raw: str) -> list[str]:
    return [norm(unquote(p)) for p in raw.split("/") if p != ""]


class Formats:
    """How this maker writes part numbers and tool numbers.

    They differ from maker to maker, so they come from the car folder: the
    "manual" block of car.json (CAR_DIR in config.json), each a regular
    expression. A car that gives none simply gets no part numbers from
    procedure text, no tidied part numbers in the parts tables (the number is
    kept as the manual prints it) and no tool numbers.

      partNumberInText  a part number in running text; its groups are joined
                        with numberJoin (the whole match when it has no groups)
      oemNumber         a whole part number from a parts table, tested after
                        spaces, dots and hyphens are removed; its non-empty
                        groups are joined with numberJoin
      toolNumber        a special-tool number on a line that mentions a tool
      numberJoin        what goes between the groups, "." unless given
    """

    def __init__(self, spec: dict | None = None):
        spec = spec or {}

        def rx(key: str) -> re.Pattern | None:
            pat = spec.get(key)
            if not pat:
                return None
            try:
                return re.compile(pat)
            except re.error as e:
                raise SystemExit(f'car.json: "manual.{key}" is not a valid regular expression: {e}')

        self.pn_text = rx("partNumberInText")
        self.oem = rx("oemNumber")
        self.tool = rx("toolNumber")
        self.join = spec.get("numberJoin", ".")

    def text_numbers(self, line: str) -> list[str]:
        if not self.pn_text:
            return []
        # an optional group that did not take part in the match is None: leave it out, as format_pn does
        return [self.join.join(g for g in m.groups() if g) if m.re.groups else m.group(0) for m in self.pn_text.finditer(line)]

    def tool_numbers(self, line: str) -> list[str]:
        if not self.tool:
            return []
        return [m.group(1) if m.re.groups else m.group(0) for m in self.tool.finditer(line)]

    def format_pn(self, raw: str) -> str | None:
        """A parts-table number in the maker's usual form, e.g. '99761817216' -> '997.618.172.16'."""
        if not self.oem:
            return None
        m = self.oem.fullmatch(re.sub(r"[ .\-]", "", raw).upper())
        if not m:
            return None
        return self.join.join(g for g in m.groups() if g) if m.re.groups else m.group(0)


# Set by main() from the car folder before any page is parsed.
FORMATS = Formats()


def load_formats(cfg: dict) -> Formats:
    car_dir = cfg.get("CAR_DIR")
    car_file = car_dir / "car.json" if car_dir else None
    if not car_file or not car_file.exists():
        return Formats()
    return Formats(json.loads(car_file.read_text(encoding="utf-8")).get("manual"))


def load_config(path: Path) -> dict:
    cfg = dict(DEFAULTS)
    if path.exists():
        cfg.update(json.loads(path.read_text(encoding="utf-8-sig")))  # -sig: Windows editors may add a byte-order mark
    base = path.parent if path.exists() else ROOT
    for k in ("MANUAL_DIR", "DATA_DIR", "CAR_DIR"):
        if not cfg.get(k):
            continue
        p = Path(cfg[k])
        cfg[k] = p if p.is_absolute() else (base / p)
    if not cfg["MANUAL_URL_PREFIX"].endswith("/"):
        cfg["MANUAL_URL_PREFIX"] += "/"
    return cfg


# --------------------------------------------------------------------------
# page parsing
# --------------------------------------------------------------------------
def parse_crumbs(soup: BeautifulSoup) -> list[dict]:
    crumbs = []
    for a in soup.select("a.breadcrumb-part"):
        crumbs.append((a.get("href", ""), norm(a.get_text())))
    last_site = max((i for i, (h, _) in enumerate(crumbs) if h.endswith("pages/1.html")), default=-1)
    out = []
    for href, text in crumbs[last_site + 1:]:
        m = PAGE_HREF.match(href)
        if m:
            out.append({"page": int(m.group(1)), "frag": m.group(2), "name": text})
    return out


def parse_index(main: Tag) -> list[dict]:
    entries = []
    for a in main.find_all("a"):
        raw = a.get("name")
        if raw is None:
            continue
        href = a.get("href")
        target = None
        if href:
            m = PAGE_HREF.match(href)
            target = int(m.group(1)) if m else None
        icon = None
        prev = a.find_previous_sibling()
        if isinstance(prev, Tag) and prev.name == "img" and "folder-icon" in (prev.get("class") or []):
            icon = Path(prev.get("src", "")).stem or None
        entries.append({
            "raw": canon_frag(raw),
            "name": norm(a.get_text()),
            "target": target,
            "isFolder": href is None,
            "icon": icon,
        })
    return entries


def table_rows(table: Tag) -> list[list[Tag]]:
    """Rows as lists of <td>, tolerant of unclosed <tr> and of cells with no <tr>."""
    thead = table.find("thead")
    rows: list[list[Tag]] = []
    last_parent = None
    for td in table.find_all("td"):
        if thead is not None and thead in td.parents:
            continue
        if td.parent is not last_parent:
            rows.append([])
            last_parent = td.parent
        rows[-1].append(td)
    return rows


OPPOSITES = {w: "|".join(pair) for pair in (
    ("with", "without"), ("front", "rear"), ("left", "right"), ("upper", "lower"),
    ("inner", "outer"), ("intake", "exhaust"), ("driver", "passenger")) for w in pair}


def sibling_key(heading: str) -> str:
    return " ".join(OPPOSITES.get(w, w) for w in key_name(heading).split())


def push_heading(stack: list[str], heading: str, last_was_data: bool) -> None:
    # The tables carry no depth information, so this is a heuristic.
    # Consecutive headings nest. A heading that follows a data row goes back to
    # the level of its counterpart ("With Ceramic Brakes" after "Without Ceramic
    # Brakes", "Rear Brakes" after "Front Brakes"); failing that, it replaces
    # the deepest heading.
    if last_was_data and stack:
        k = sibling_key(heading)
        for i in range(len(stack) - 1, -1, -1):
            if sibling_key(stack[i]) == k:
                del stack[i:]
                stack.append(heading)
                return
        stack[-1] = heading
    else:
        stack.append(heading)


def is_note(td: Tag) -> bool:
    """One-cell rows indented with &nbsp; are remarks ("See THROTTLE BODY, R&R")."""
    return td.get_text().startswith("\xa0")


def parse_parts(main: Tag, anomalies: list) -> tuple[list[dict], list[dict]]:
    table = main.find("table", class_="parts-table")
    parts, notes, stack, last_was_data = [], [], [], False
    for cells in table_rows(table):
        texts = [norm(td.get_text()) for td in cells]
        if len(texts) == 1:
            if is_note(cells[0]):
                notes.append({"about": list(stack), "text": texts[0]})
                continue
            push_heading(stack, texts[0], last_was_data)
            last_was_data = False
            continue
        if len(texts) == 5:
            name, mfr, oem, price, remark = texts
        elif len(texts) == 4:  # malformed row: the part-name cell is missing
            name, (mfr, oem, price, remark) = None, texts
            anomalies.append("parts row without a name cell")
        else:
            anomalies.append(f"parts row with {len(texts)} cells: {texts}")
            continue
        row = {"name": name, "group": list(stack), "manufacturer": mfr, "oem": oem}
        pn = FORMATS.format_pn(oem)
        if pn:
            row["pn"] = pn
        elif not re.search(r"\d", oem):  # "NOT SERVICED", "NOT LISTED"
            row["noPartNumber"] = True
        if price:
            try:
                row["price"] = float(price)
            except ValueError:
                row["priceRaw"] = price
        if remark:
            row["notes"] = remark
        parts.append(row)
        last_was_data = True
    return parts, notes


def parse_labor(main: Tag, anomalies: list) -> tuple[list[dict], list[dict]]:
    table = main.find("table", class_="labor-times-table")
    rows, notes, op, stack, last_was_data = [], [], None, [], False
    for cells in table_rows(table):
        texts = [norm(td.get_text()) for td in cells]
        if len(texts) == 1:
            if is_note(cells[0]):
                notes.append({"about": ([op] if op else []) + stack, "text": texts[0]})
            elif cells[0].find("b") is not None:
                op, stack, last_was_data = texts[0], [], False
            else:
                push_heading(stack, texts[0], last_was_data)
                last_was_data = False
            continue
        if len(texts) != 5:
            anomalies.append(f"labor row with {len(texts)} cells: {texts}")
            continue
        item, std, warranty, skill, remark = texts
        if cells[0].find("b") is not None:  # hours sit on the operation line itself
            op, stack, item = item, [], None
        row = {"operation": op, "group": list(stack), "item": item}
        for k, v in (("standardHours", std), ("warrantyHours", warranty)):
            try:
                row[k] = float(v)
            except ValueError:
                if v:
                    row[k + "Raw"] = v
        if skill:
            row["skillLevel"] = skill
        if remark:
            row["notes"] = remark
        rows.append(row)
        last_was_data = True
    return rows, notes


def image_url(src: str, prefix: str) -> str | None:
    if src.startswith("../images/"):
        return prefix + "images/" + src[len("../images/"):]
    return None


def parse_diagrams(main: Tag, prefix: str) -> list[dict]:
    """Exploded diagrams with clickable regions (pixel boxes on the image)."""
    out = []
    for div in main.find_all("div", class_="oxe-image"):
        regions = []
        for a in div.find_all("a", class_="oxe-region"):
            m = PAGE_HREF.match(a.get("href", ""))
            if not m:
                continue
            box = {k: int(v) for k, v in PX_RE.findall(a.get("style", ""))}
            regions.append({
                "x": box.get("left"), "y": box.get("top"),
                "w": box.get("width"), "h": box.get("height"),
                "page": int(m.group(1)), "frag": m.group(2),
            })
        if not regions:
            continue
        img = div.find("img")
        cap = div.find_previous_sibling("h3")
        out.append({
            "caption": norm(cap.get_text()).rstrip(":") if cap else None,
            "image": image_url(img.get("src", ""), prefix) if img else None,
            "regions": regions,
        })
    return out


def parse_content(main: Tag, prefix: str) -> dict:
    h1 = main.find("h1")
    title = norm(h1.get_text()) if h1 else ""
    if h1:
        h1.extract()

    images: list[str] = []
    for img in main.find_all("img"):
        u = image_url(img.get("src", ""), prefix)
        if u and u not in images:
            images.append(u)

    links, seen_links = [], set()
    for a in main.find_all("a", href=True):
        if "oxe-region" in (a.get("class") or []):
            continue
        m = PAGE_HREF.match(a["href"])
        if not m:
            continue
        k = (int(m.group(1)), m.group(2))
        if k in seen_links:
            continue
        seen_links.add(k)
        links.append({"text": norm(a.get_text()), "page": k[0], "frag": k[1]})

    # Flatten to lines. \x02..\x03 mark bold runs so headings can be told apart.
    for br in main.find_all("br"):
        br.replace_with("\n")
    for b in main.find_all(["b", "h3"]):
        b.insert_before("\x02")
        b.insert_after("\x03")
    for div in main.find_all("div", class_="oxe-image"):
        div.insert_before("\n")
        div.insert_after("\n")
    raw_lines = [norm(l) for l in main.get_text().split("\n")]

    headings: list[str] = []
    torques, part_numbers, tools, capacities = [], [], [], []
    seen_t, seen_pn, seen_tool, dtcs = set(), set(), set(), set()
    body: list[str] = []
    heading, prev = None, None
    for l in raw_lines:
        if not l:
            continue
        is_heading = l.startswith("\x02") and l.endswith("\x03") and l.count("\x02") == 1
        line = norm(l.replace("\x02", " ").replace("\x03", " "))
        if not line:
            continue
        if is_heading and 2 < len(line) <= 140:
            heading = line
            if line not in headings:
                headings.append(line)
        else:
            body.append(line)

        nm = NM_RE.findall(line)
        if nm:
            t = {"text": line[:320], "nm": [num(x) for x in nm]}
            ft = FTLB_RE.findall(line) + FTLB_ALT_RE.findall(line)
            if ft:
                t["ftlb"] = [num(x) for x in ft]
            if heading and heading != line:
                t["heading"] = heading
            # A bare "Tightening torque: 10 Nm" needs the step before it to mean anything.
            rest = BARE_TORQUE_RE.sub(" ", line)
            if len(re.sub(r"[^A-Za-z]", "", rest)) < 12 and prev and prev != heading:
                t["context"] = prev[:200]
            k = (t["text"], t.get("context"))
            if k not in seen_t:
                seen_t.add(k)
                torques.append(t)
        for pn in FORMATS.text_numbers(line):
            if pn not in seen_pn:
                seen_pn.add(pn)
                part_numbers.append({"pn": pn, "text": line[:200]})
        if TOOL_WORD_RE.search(line):
            for tool in FORMATS.tool_numbers(line):
                if tool not in seen_tool:
                    seen_tool.add(tool)
                    tools.append({"tool": tool, "text": line[:200]})
        if CAP_QTY_RE.search(line) and CAP_WORD_RE.search(line):
            if line[:240] not in capacities and len(capacities) < 25:
                capacities.append(line[:240])
        dtcs.update(DTC_RE.findall(line))
        prev = line

    text = " ".join(body)
    data: dict = {"title": title, "textLength": len(text)}
    if text:
        data["excerpt"] = text[:220]
    if headings:
        data["headings"] = headings[:40]
    if images:
        data["images"] = images
    if torques:
        data["torques"] = torques
    if part_numbers:
        data["partNumbers"] = part_numbers
    if tools:
        data["tools"] = tools
    if capacities:
        data["capacities"] = capacities
    if dtcs:
        data["dtcs"] = sorted(dtcs)
    if links:
        data["links"] = links
    return data


def parse_page(no: int, html_text: str, prefix: str) -> dict:
    soup = BeautifulSoup(html_text, "html.parser")
    main = soup.find("div", class_="main")
    page: dict = {"no": no, "crumbs": parse_crumbs(soup), "anomalies": []}
    if main is None:
        page["kind"] = "unparsed"
        page["anomalies"].append("no main div")
        return page
    h1 = main.find("h1")
    page["title"] = norm(h1.get_text()) if h1 else ""
    if main.find("button", id="expand-all") is not None:
        page["kind"] = "index"
        page["entries"] = parse_index(main)
    elif main.find("table", class_="parts-table") is not None:
        page["kind"] = "parts"
        page["parts"], page["tableNotes"] = parse_parts(main, page["anomalies"])
    elif main.find("table", class_="labor-times-table") is not None:
        page["kind"] = "labor"
        page["labor"], page["tableNotes"] = parse_labor(main, page["anomalies"])
    else:
        diagrams = parse_diagrams(main, prefix)
        data = parse_content(main, prefix)
        if diagrams:
            page["kind"] = "diagram"
            data["diagrams"] = diagrams
        elif STUB_MARK in data.get("excerpt", ""):
            page["kind"] = "stub"
        else:
            page["kind"] = "content"
            if data["textLength"] == 0 and not data.get("images"):
                data["empty"] = True
        page["data"] = data
    return page


# --------------------------------------------------------------------------
# tree building
# --------------------------------------------------------------------------
class Builder:
    def __init__(self, pages: dict[int, dict], prefix: str):
        self.pages = pages
        self.prefix = prefix
        self.nodes: dict[str, dict] = {}
        self.aliases: list[dict] = []
        self.broken_tree_links: list[dict] = []
        self.orphans: list[dict] = []
        self.unmapped: list[dict] = []

    # -- node construction --------------------------------------------------
    def add(self, nid, name, parent, section, kind, page=None, icon=None) -> dict:
        node = {"id": nid, "name": name, "section": section, "kind": kind}
        if page is not None:
            node["page"] = page
            node["url"] = f"{self.prefix}pages/{page}.html"
        if icon:
            node["icon"] = icon
        node["parent"] = parent
        node["children"] = []
        self.nodes[nid] = node
        if parent is not None:
            self.nodes[parent]["children"].append(nid)
        return node

    def add_page(self, no: int, name: str, parent: str, section: str, icon=None) -> dict:
        p = self.pages[no]
        node = self.add(f"p{no}", name, parent, section, p["kind"], page=no, icon=icon)
        if p.get("title") and p["title"] != name:
            node["title"] = p["title"]
        if p["kind"] == "parts":
            node["parts"] = p["parts"]
            for row in node["parts"]:
                if row["name"] is None:  # malformed row: fall back to the component's name
                    row["name"], row["nameInferred"] = self.nodes[parent]["name"], True
        elif p["kind"] == "labor":
            node["labor"] = p["labor"]
        if p.get("tableNotes"):
            node["tableNotes"] = p["tableNotes"]
        elif "data" in p:
            for k, v in p["data"].items():
                if k != "title":
                    node[k] = v
        return node

    def ensure_folder(self, index_page: int, raw: str, owner: str, section: str) -> str:
        nid = f"f{index_page}#{raw}"
        if nid in self.nodes:
            return nid
        segs = raw.rstrip("/").split("/")
        parent = owner if len(segs) == 1 else self.ensure_folder(
            index_page, "/".join(segs[:-1]) + "/", owner, section)
        node = self.add(nid, norm(unquote(segs[-1])), parent, section, "folder")
        node["implicit"] = True  # only created because a child's path named it
        return nid

    def crawl(self, index_page: int, owner: str, section: str) -> None:
        for e in self.pages[index_page]["entries"]:
            segs = e["raw"].rstrip("/").split("/")
            parent = owner if len(segs) == 1 else self.ensure_folder(
                index_page, "/".join(segs[:-1]) + "/", owner, section)
            if e["isFolder"]:
                nid = f"f{index_page}#{e['raw']}"
                if nid in self.nodes:  # was created implicitly; now seen for real
                    self.nodes[nid].pop("implicit", None)
                    if e["icon"]:
                        self.nodes[nid]["icon"] = e["icon"]
                else:
                    self.add(nid, e["name"], parent, section, "folder", icon=e["icon"])
                continue
            t = e["target"]
            if t is None or t not in self.pages:
                self.broken_tree_links.append({"from": index_page, "name": e["name"], "page": t})
                continue
            if f"p{t}" in self.nodes:
                self.aliases.append({"page": t, "alsoLinkedFrom": index_page, "as": e["name"],
                                     "under": parent})
                self.nodes[f"p{t}"].setdefault("aliases", []).append(parent)
                self.nodes[parent].setdefault("aliasChildren", []).append(f"p{t}")
                continue
            self.add_page(t, e["name"], parent, section, icon=e["icon"])
            if self.pages[t]["kind"] == "index":
                self.crawl(t, f"p{t}", section)

    # -- pages no index links to: place them by their breadcrumb -------------
    def place_orphans(self) -> None:
        pending = sorted(n for n in self.pages if f"p{n}" not in self.nodes)
        progress = True
        while pending and progress:
            progress = False
            for no in list(pending):
                if f"p{no}" in self.nodes:  # placed while crawling another orphan
                    pending.remove(no)
                    progress = True
                    continue
                crumbs = self.pages[no]["crumbs"]
                if len(crumbs) < 2 or crumbs[-1]["page"] != no:
                    continue
                up = crumbs[-2]
                parent = f"f{up['page']}#{canon_frag(up['frag'])}" if up["frag"] else f"p{up['page']}"
                if parent not in self.nodes:
                    continue
                section = self.nodes[parent]["section"]
                name = crumbs[-1]["name"]
                twin = next((c for c in self.nodes[parent]["children"]
                             if key_name(self.nodes[c]["name"]) == key_name(name)), None)
                node = self.add_page(no, name, parent, section)
                node["orphan"] = True  # reachable only by direct URL in the manual
                if twin:
                    node["sameNameSibling"] = twin
                self.orphans.append({"page": no, "name": name, "placedUnder": parent,
                                     "sameNameSibling": twin})
                if self.pages[no]["kind"] == "index":
                    self.crawl(no, f"p{no}", section)
                pending.remove(no)
                progress = True
        for no in pending:
            p = self.pages[no]
            self.unmapped.append({"page": no, "title": p.get("title"),
                                  "breadcrumb": [c["name"] for c in p["crumbs"]]})

    # -- derived fields -------------------------------------------------------
    def finish(self) -> None:
        nodes = self.nodes
        # path / depth / category, top-down in creation order (parents first)
        for n in nodes.values():
            par = nodes[n["parent"]] if n["parent"] else None
            if par is None or par["parent"] is None:  # p1, or p2 / p3
                n["path"] = []
            else:
                n["path"] = par["path"] + [n["name"]]
        for n in nodes.values():
            if n["path"]:
                n["category"] = n["path"][0]

    def path_index(self) -> dict:
        idx: dict = {}
        for n in self.nodes.values():
            if n["path"]:
                idx.setdefault((n["section"], tuple(key_name(x) for x in n["path"])), n["id"])
        return idx


def resolve_links(b: Builder, report: dict) -> None:
    """Point cross-reference links and diagram regions at nodes; flag dead ones."""
    idx = b.path_index()
    stats = Counter()
    broken: dict[tuple, dict] = {}

    # Component names -> nodes, for links whose target page was not exported and
    # which carry only their link text ("crankshaft", "brake pads").
    by_name: dict[str, list[str]] = defaultdict(list)
    for n in b.nodes.values():
        if n["path"] and n["children"] and n["section"] in ("repair", "parts"):
            full = key_name(n["name"])
            for k in {full, full.split(",")[0].strip()}:
                by_name[k].append(n["id"])

    def by_text(text: str | None):
        t = key_name(text or "")
        if not t:
            return None, []
        variants = [t, t[:-1] if t.endswith("s") else t + "s"]
        if t.endswith("ies"):
            variants.append(t[:-3] + "y")
        cands = [c for v in variants for c in by_name.get(v, ())]
        if not cands:
            return None, []
        # Repair pages first, then the shallowest; a tie stays unresolved.
        rank = lambda c: (b.nodes[c]["section"] != "repair", len(b.nodes[c]["path"]))
        cands.sort(key=lambda c: (rank(c), c))
        best = [c for c in cands if rank(c) == rank(cands[0])]
        return (best[0] if len(best) == 1 else None), cands[:6]

    def resolve(src: dict, page: int, frag: str | None, text: str | None):
        if page in b.pages:
            stats["toExistingPage"] += 1
            return f"p{page}", None
        if frag:
            key = tuple(key_name(x) for x in frag_names(frag))
            for sec in ("parts", "repair"):
                nid = idx.get((sec, key))
                if nid:
                    stats["deadPageResolvedByPath"] += 1
                    return nid, "path"
        nid, cands = by_text(text)
        if nid:
            stats["deadPageResolvedByName"] += 1
            return nid, "name"
        if cands:
            stats["deadPageAmbiguousName"] += 1
            return cands, "ambiguous"
        stats["broken"] += 1
        k = (page, frag)
        rec = broken.setdefault(k, {"page": page, "path": "/".join(frag_names(frag)) if frag else None,
                                    "text": text, "from": []})
        if src["page"] not in rec["from"]:
            rec["from"].append(src["page"])
        return None, "broken"

    for n in b.nodes.values():
        for l in n.get("links", ()):
            target, how = resolve(n, l["page"], l["frag"], l["text"])
            frag = l.pop("frag")
            if how == "ambiguous":
                l["candidates"] = target
            elif target:
                l["target"] = target
            if how in ("path", "name"):
                l["via"] = how  # the linked page itself is not in the export
            elif how == "broken":
                l["broken"] = True
                if frag:
                    l["path"] = "/".join(frag_names(frag))
        for d in n.get("diagrams", ()):
            for r in d["regions"]:
                target, how = resolve(n, r["page"], r["frag"], None)
                frag = r.pop("frag")
                if frag:
                    r["label"] = frag_names(frag)[-1]
                if target:
                    r["target"] = target
                if how == "path":
                    r["via"] = "path"
                elif how == "broken":
                    r["broken"] = True
    report["links"] = dict(sorted(stats.items()))
    report["brokenLinks"] = sorted(broken.values(), key=lambda r: r["page"])


def add_counterparts(b: Builder, report: dict) -> None:
    """Link a Parts-and-Labor node to the Repair node at the same path, and back."""
    idx = b.path_index()
    matched = 0
    for n in b.nodes.values():
        if not n["path"]:
            continue
        other = "repair" if n["section"] == "parts" else "parts"
        nid = idx.get((other, tuple(key_name(x) for x in n["path"])))
        if nid:
            n["counterpart"] = nid
            matched += 1
    report["counterpartLinks"] = matched


def add_stats(b: Builder) -> None:
    """Subtree totals on every node that has children."""
    nodes = b.nodes
    own = {}
    for nid, n in nodes.items():
        s = Counter()
        if "page" in n:
            s["pages"] = 1
        s["images"] = len(n.get("images", ())) + 0
        s["torques"] = len(n.get("torques", ()))
        s["parts"] = len(n.get("parts", ()))
        s["labor"] = len(n.get("labor", ()))
        s["diagrams"] = len(n.get("diagrams", ()))
        own[nid] = s
    total = {nid: Counter(s) for nid, s in own.items()}
    for nid in reversed(list(nodes)):  # children are always created after parents
        par = nodes[nid]["parent"]
        if par:
            total[par].update(total[nid])
    for nid, n in nodes.items():
        if n["children"]:
            n["stats"] = {k: v for k, v in sorted(total[nid].items()) if v}


# --------------------------------------------------------------------------
# reporting
# --------------------------------------------------------------------------
def has_pn(n: dict) -> bool:
    return bool(n.get("partNumbers")) or any(
        p.get("oem") and not p.get("noPartNumber") for p in n.get("parts", ()))


def has_images(n: dict) -> bool:
    return bool(n.get("images")) or bool(n.get("diagrams"))


def subtree(b: Builder, nid: str):
    stack = [nid]
    while stack:
        n = b.nodes[stack.pop()]
        yield n
        stack.extend(reversed(n["children"]))


def crumb_check(b: Builder) -> list[dict]:
    bad = []
    for n in b.nodes.values():
        if "page" not in n or n["page"] == 1:
            continue
        chain, cur = [], n
        while cur and cur["id"] != "p1":
            chain.append(key_name(cur["name"]))
            cur = b.nodes[cur["parent"]] if cur["parent"] else None
        chain.reverse()
        crumbs = [key_name(c["name"]) for c in b.pages[n["page"]]["crumbs"]]
        if chain != crumbs:
            bad.append({"page": n["page"], "tree": chain, "breadcrumb": crumbs})
    return bad


def build_report(b: Builder, pages: dict, source: dict) -> dict:
    nodes = b.nodes
    rep: dict = {"source": source}
    page_nodes = [n for n in nodes.values() if "page" in n]
    kinds = Counter(n["kind"] for n in nodes.values())
    rep["totals"] = {
        "pageFiles": len(pages),
        "pagesMapped": len(page_nodes),
        "pagesUnmapped": len(b.unmapped),
        "pagesPlacedByBreadcrumb": len(b.orphans),
        "nodes": len(nodes),
        "byKind": dict(sorted(kinds.items())),
        "maxDepth": max(len(n["path"]) for n in nodes.values()),
    }

    leaves = [n for n in nodes.values() if not n["children"]]
    leaf_kinds = Counter(n["kind"] for n in leaves)
    rep["leaves"] = {
        "total": len(leaves),
        "byKind": dict(sorted(leaf_kinds.items())),
        "withTorques": sum(1 for n in leaves if n.get("torques")),
        "withPartNumbers": sum(1 for n in leaves if has_pn(n)),
        "withLaborTimes": sum(1 for n in leaves if n.get("labor")),
        "withImages": sum(1 for n in leaves if has_images(n)),
        "withTools": sum(1 for n in leaves if n.get("tools")),
        "withCapacities": sum(1 for n in leaves if n.get("capacities")),
        "withDtcs": sum(1 for n in leaves if n.get("dtcs")),
        "stubs": leaf_kinds.get("stub", 0),
        "emptyContent": sum(1 for n in leaves if n.get("empty")),
        "emptyFolders": [n["id"] for n in leaves if n["kind"] == "folder"],
    }
    rep["extracted"] = {
        "torqueLines": sum(len(n.get("torques", ())) for n in nodes.values()),
        "partsTableRows": sum(len(n.get("parts", ())) for n in nodes.values()),
        "laborRows": sum(len(n.get("labor", ())) for n in nodes.values()),
        "partNumbersInText": sum(len(n.get("partNumbers", ())) for n in nodes.values()),
        "uniqueImages": len({i for n in nodes.values() for i in n.get("images", ())}),
        "diagramHotspots": sum(len(d["regions"]) for n in nodes.values() for d in n.get("diagrams", ())),
        # parts-table numbers that are not in the car's own format (car.json "manual.oemNumber");
        # null when the car gives no format to test against
        "oemNumbersNotInCarFormat": sum(
            1 for n in nodes.values() for p in n.get("parts", ()) if p.get("oem") and "pn" not in p
        ) if FORMATS.oem else None,
    }

    cats = []
    for root in ("p2", "p3"):
        for cid in nodes[root]["children"]:
            sub = list(subtree(b, cid))
            lv = [n for n in sub if not n["children"]]
            k = Counter(n["kind"] for n in sub)
            cats.append({
                "section": nodes[cid]["section"], "category": nodes[cid]["name"],
                "nodes": len(sub), "folders": k.get("folder", 0),
                "pages": sum(1 for n in sub if "page" in n),
                "index": k.get("index", 0), "content": k.get("content", 0),
                "parts": k.get("parts", 0), "labor": k.get("labor", 0),
                "diagram": k.get("diagram", 0), "stub": k.get("stub", 0),
                "leaves": len(lv),
                "leavesWithTorques": sum(1 for n in lv if n.get("torques")),
                "leavesWithPartNumbers": sum(1 for n in lv if has_pn(n)),
                "leavesWithLabor": sum(1 for n in lv if n.get("labor")),
                "leavesWithImages": sum(1 for n in lv if has_images(n)),
            })
    rep["categories"] = cats

    # Parts-and-Labor "components": a node with a Parts Information or Labor Times child
    comps = [n for n in nodes.values() if n["section"] == "parts" and
             any(nodes[c]["kind"] in ("parts", "labor") for c in n["children"])]

    def comp_info(n):
        kids = [nodes[c] for c in n["children"]]
        cp = nodes.get(n.get("counterpart", ""))
        st = cp.get("stats", {}) if cp else {}
        if cp and not cp["children"]:
            st = {"torques": len(cp.get("torques", ())), "images": len(cp.get("images", ()))}
        return {
            "parts": [p for k in kids for p in k.get("parts", ())],
            "labor": [l for k in kids for l in k.get("labor", ())],
            "cp": cp, "cpTorques": st.get("torques", 0), "cpImages": st.get("images", 0),
        }

    infos = {n["id"]: comp_info(n) for n in comps}
    rep["partsComponents"] = {
        "total": len(comps),
        "withPartNumbers": sum(1 for i in infos.values() if i["parts"]),
        "withLaborTimes": sum(1 for i in infos.values() if i["labor"]),
        "withBoth": sum(1 for i in infos.values() if i["parts"] and i["labor"]),
        "withRepairCounterpart": sum(1 for i in infos.values() if i["cp"]),
        "counterpartHasTorques": sum(1 for i in infos.values() if i["cpTorques"]),
        "counterpartHasImages": sum(1 for i in infos.values() if i["cpImages"]),
        "fullyParsed": sum(1 for i in infos.values()
                           if i["parts"] and i["labor"] and i["cpTorques"] and i["cpImages"]),
    }

    # Sample of 5 fully parsed parts: prefer ones that matter for this car.
    wanted = ["timing chain tensioner", "water pump", "drive belt", "spark plug", "ignition coil",
              "clutch slave cylinder", "clutch master cylinder", "thermostat", "brake pad",
              "brake rotor", "coolant reservoir", "oil filter"]
    full = [n for n in comps if (lambda i: i["parts"] and i["labor"] and i["cpTorques"] and i["cpImages"])(infos[n["id"]])]
    full.sort(key=lambda n: (next((i for i, w in enumerate(wanted) if w in key_name(n["name"])), 99), n["path"]))
    sample, seen_names = [], set()
    for n in full:
        if key_name(n["name"]) in seen_names:
            continue
        seen_names.add(key_name(n["name"]))
        i = infos[n["id"]]
        cp = i["cp"]
        procs, torques, images = [], [], []
        for s in subtree(b, cp["id"]):
            if s["kind"] == "content":
                procs.append({"name": " › ".join(s["path"][len(cp["path"]):]) or s["name"],
                              "url": s["url"], "torques": len(s.get("torques", ())),
                              "images": len(s.get("images", ()))})
                torques += [dict(t, page=s["page"]) for t in s.get("torques", ())]
                images += s.get("images", [])
        sample.append({
            "name": n["name"], "path": " › ".join(n["path"]),
            "partsNode": n["id"], "repairNode": cp["id"],
            "partNumbers": [{k: p[k] for k in ("name", "group", "pn", "oem", "price") if p.get(k)}
                            for p in i["parts"]][:8],
            "partNumberCount": len(i["parts"]),
            "laborTimes": [{k: l[k] for k in ("operation", "group", "item", "standardHours",
                                               "warrantyHours", "skillLevel") if l.get(k) not in (None, [], "")}
                           for l in i["labor"]][:6],
            "repairPages": procs[:10], "repairPageCount": len(procs),
            "torques": torques[:6], "torqueCount": len(torques),
            "imageCount": len(images), "firstImage": images[0] if images else None,
        })
        if len(sample) == 5:
            break
    rep["sample"] = sample

    rep["orphans"] = b.orphans
    rep["unmapped"] = b.unmapped
    rep["aliases"] = b.aliases
    rep["brokenTreeLinks"] = b.broken_tree_links
    rep["breadcrumbMismatches"] = crumb_check(b)
    rep["stubPages"] = [{"page": n["page"], "name": n["name"]} for n in page_nodes if n["kind"] == "stub"]
    anomalies = Counter()
    for p in pages.values():
        for a in p["anomalies"]:
            anomalies[a if len(a) < 60 else a[:60] + "…"] += 1
    rep["tableAnomalies"] = dict(sorted(anomalies.items()))
    return rep


def report_md(rep: dict) -> str:
    t, lv, ex, pc = rep["totals"], rep["leaves"], rep["extracted"], rep["partsComponents"]
    o: list[str] = []
    w = o.append
    w("# Manual ingest report\n")
    w(f"Source: {rep['source']['pages']} page files, {rep['source']['bytes']:,} bytes, "
      f"fingerprint `{rep['source']['fingerprint'][:12]}`.\n")
    w("## Coverage\n")
    w(f"- Page files: **{t['pageFiles']}** · mapped into the tree: **{t['pagesMapped']}** · "
      f"unmapped: **{t['pagesUnmapped']}**")
    w(f"- Placed by breadcrumb because no index links to them: {t['pagesPlacedByBreadcrumb']}")
    w(f"- Nodes: {t['nodes']} ({', '.join(f'{k} {v}' for k, v in t['byKind'].items())}); "
      f"max depth {t['maxDepth']}")
    w(f"- Breadcrumb cross-check failures: {len(rep['breadcrumbMismatches'])} · "
      f"pages linked from more than one index: {len(rep['aliases'])} · "
      f"dead index links: {len(rep['brokenTreeLinks'])}\n")
    w("## Leaves\n")
    w(f"{lv['total']} leaf nodes ({', '.join(f'{k} {v}' for k, v in lv['byKind'].items())}).\n")
    w("| Leaves with… | Count |\n|---|---:|")
    for k, label in (("withTorques", "torque values"), ("withPartNumbers", "part numbers"),
                     ("withLaborTimes", "labor times"), ("withImages", "images"),
                     ("withTools", "special-tool numbers"), ("withCapacities", "fluid quantities"),
                     ("withDtcs", "DTC codes"), ("stubs", "no content (subscription stub)"),
                     ("emptyContent", "no content (empty page)")):
        w(f"| {label} | {lv[k]} |")
    w("")
    w(f"Extracted: {ex['torqueLines']} torque lines, {ex['partsTableRows']} parts-table rows, "
      f"{ex['laborRows']} labor rows, {ex['partNumbersInText']} part numbers in procedure text, "
      f"{ex['uniqueImages']} unique images, {ex['diagramHotspots']} exploded-diagram hotspots.\n")
    w("## Parts and Labor components\n")
    w(f"{pc['total']} components (a node with a Parts Information or Labor Times page): "
      f"{pc['withPartNumbers']} with part numbers, {pc['withLaborTimes']} with labor times, "
      f"{pc['withBoth']} with both. {pc['withRepairCounterpart']} have a Repair and Diagnosis node at "
      f"the same path; of those, {pc['counterpartHasTorques']} carry torques and "
      f"{pc['counterpartHasImages']} carry images. **{pc['fullyParsed']}** have all four.\n")
    w("## Categories\n")
    w("| Section | Category | Nodes | Pages | Leaves | Torques | Part nos. | Labor | Images |\n"
      "|---|---|---:|---:|---:|---:|---:|---:|---:|")
    for c in rep["categories"]:
        w(f"| {c['section']} | {c['category']} | {c['nodes']} | {c['pages']} | {c['leaves']} | "
          f"{c['leavesWithTorques']} | {c['leavesWithPartNumbers']} | {c['leavesWithLabor']} | "
          f"{c['leavesWithImages']} |")
    w("\nThe last four columns count leaves.\n")
    w("## Sample: 5 fully parsed parts\n")
    for s in rep["sample"]:
        w(f"### {s['name']}\n")
        w(f"`{s['path']}` · parts node `{s['partsNode']}` · repair node `{s['repairNode']}`\n")
        w(f"- Part numbers ({s['partNumberCount']}): " + "; ".join(
            f"{' / '.join(p.get('group', []) + [p.get('name') or '—'])} {p.get('pn') or p.get('oem')}"
            for p in s["partNumbers"]))
        w(f"- Labor: " + "; ".join(
            " ".join(x for x in (l.get("operation"), *l.get("group", []), l.get("item")) if x)
            + f" {l.get('standardHours', '?')} h" for l in s["laborTimes"]))
        w(f"- Repair pages ({s['repairPageCount']}): " + "; ".join(
            f"{p['name']} ({p['url']})" for p in s["repairPages"][:5]))
        def show(t):
            txt = t["text"]
            i = max(0, txt.find("Nm") - 90)
            return ((t["context"][:70] + " → ") if t.get("context") else "") + \
                ("…" if i else "") + txt[i:i + 130] + f" [p.{t['page']}]"
        w(f"- Torques ({s['torqueCount']}): " + " | ".join(show(t) for t in s["torques"][:4]))
        w(f"- Images: {s['imageCount']}\n")
    w("## Pages no index links to (placed by breadcrumb)\n")
    for x in rep["orphans"]:
        twin = f" — same name as sibling `{x['sameNameSibling']}`" if x["sameNameSibling"] else ""
        w(f"- {x['page']} “{x['name']}” under `{x['placedUnder']}`{twin}")
    w("\n## Unmapped pages\n")
    w("\n".join(f"- {x['page']} {x['title']}" for x in rep["unmapped"]) or "None.")
    w(f"\n## Dead cross-reference links\n")
    w(f"Link resolution: {rep['links']}.\n")
    w(f"{len(rep['brokenLinks'])} distinct targets point at page files the export does not contain "
      "and could not be matched to a node by path or by name. First 25:\n")
    for x in rep["brokenLinks"][:25]:
        w(f"- page {x['page']} ({x['path'] or x['text'] or 'no label'}) — linked from "
          f"{len(x['from'])} page(s), e.g. {x['from'][:3]}")
    w("\n## Subscription stubs (title only, no content)\n")
    w("\n".join(f"- {x['page']} {x['name']}" for x in rep["stubPages"]) or "None.")
    w("\n## Table anomalies\n")
    w("\n".join(f"- {k}: {v}" for k, v in rep["tableAnomalies"].items()) or "None.")
    w("")
    return "\n".join(o)


# --------------------------------------------------------------------------
def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--config", type=Path, default=Path(os.environ.get("EXPLORER_CONFIG") or ROOT / "config.json"))
    args = ap.parse_args()
    cfg = load_config(args.config.resolve())
    global FORMATS
    FORMATS = load_formats(cfg)
    manual, data_dir, prefix = cfg["MANUAL_DIR"], cfg["DATA_DIR"], cfg["MANUAL_URL_PREFIX"]
    pages_dir = manual / "pages"
    if not manual.is_dir():
        # no manual is a normal way to run: build_hierarchy.py then builds the car from its map alone
        print(f"No manual at {manual}: nothing to parse. The app runs without one; build_hierarchy.py is the next step. "
              "To add a manual see docs/SETUP.md.")
        if (data_dir / "manual_tree.json").exists():
            print(f"{data_dir / 'manual_tree.json'} is left from an earlier manual. It is not used while there is no manual "
                  "folder; delete it if that manual is gone for good.")
        return 0
    import check_manual  # here, not at the top: check_manual imports this module

    car_file = cfg["CAR_DIR"] / "car.json" if cfg.get("CAR_DIR") else None
    car = json.loads(car_file.read_text(encoding="utf-8")) if car_file and car_file.is_file() else None
    checked = check_manual.inspect(manual, car)
    if not (checked.usable and checked.matches):
        print(check_manual.report(manual, checked), file=sys.stderr)
        # a tree parsed from an earlier manual must not be built against this folder
        stale = data_dir / "manual_tree.json"
        if stale.is_file():
            stale.unlink()
            print(f"Removed {stale}, so that it is not built against this folder.", file=sys.stderr)
        return 2
    if manual.resolve() in [data_dir.resolve(), *data_dir.resolve().parents]:
        print("DATA_DIR must not be inside MANUAL_DIR (the manual is read-only).", file=sys.stderr)
        return 2

    files = sorted((int(p.stem), p) for p in pages_dir.glob("*.html") if p.stem.isdigit())
    skipped = sorted(p.name for p in pages_dir.iterdir() if not (p.suffix == ".html" and p.stem.isdigit()))
    fp, total = hashlib.sha256(), 0
    pages: dict[int, dict] = {}
    for i, (no, path) in enumerate(files, 1):
        raw = path.read_bytes()
        total += len(raw)
        fp.update(f"{no}:{len(raw)}:".encode() + hashlib.sha256(raw).digest())
        pages[no] = parse_page(no, raw.decode("utf-8", errors="replace"), prefix)
        if i % 1000 == 0:
            print(f"  parsed {i}/{len(files)} pages", file=sys.stderr)
    source = {"pages": len(files), "bytes": total, "fingerprint": fp.hexdigest()}

    b = Builder(pages, prefix)
    b.add_page(1, pages[1].get("title") or "Manual", None, "root")
    b.nodes["p1"]["kind"] = "root"
    for k in ("links", "excerpt", "textLength"):
        b.nodes["p1"].pop(k, None)
    for root, section in SECTIONS.items():
        b.add_page(root, pages[root]["title"], "p1", section)
        b.crawl(root, f"p{root}", section)
    b.place_orphans()
    b.finish()

    report: dict = {}
    resolve_links(b, report)
    add_counterparts(b, report)
    add_stats(b)
    link_part = {k: report[k] for k in ("links", "brokenLinks", "counterpartLinks")}
    report = build_report(b, pages, source)
    report.update(link_part)
    report["skippedNonPageFiles"] = skipped

    dtc_index = defaultdict(list)
    for n in b.nodes.values():
        if DTC_RE.fullmatch(n["name"]):
            dtc_index[n["name"]].append(n["id"])

    tree = {
        "schema": SCHEMA_VERSION,
        "source": source,
        "manualUrlPrefix": prefix,
        "root": "p1",
        "sections": {"repair": "p2", "parts": "p3"},
        "dtcIndex": dict(sorted(dtc_index.items())),
        "nodes": b.nodes,
    }
    data_dir.mkdir(parents=True, exist_ok=True)
    out = data_dir / "manual_tree.json"
    blob = json.dumps(tree, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out.write_bytes(blob)
    (data_dir / "ingest_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    (data_dir / "ingest_report.md").write_text(report_md(report), encoding="utf-8")

    t = report["totals"]
    print(f"manual_tree.json  {len(blob):,} bytes  sha256 {hashlib.sha256(blob).hexdigest()[:16]}")
    print(f"pages {t['pageFiles']}  mapped {t['pagesMapped']}  unmapped {t['pagesUnmapped']}  "
          f"nodes {t['nodes']}  {t['byKind']}")
    print(f"report: {data_dir / 'ingest_report.md'}")
    return 0 if t["pagesMapped"] + t["pagesUnmapped"] == t["pageFiles"] else 1


if __name__ == "__main__":
    sys.exit(main())
