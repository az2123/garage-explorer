#!/usr/bin/env python3
"""Check a service-manual folder before building from it, and say in plain words what was found.

The parser (ingest_manual.py) reads one layout: an offline manual saved as a
folder of web pages, unzipped, with

    index.html      the manual's own start page
    pages\\          one numbered file per page: 1.html, 2.html, 3.html, ...
    images\\         the pictures the pages show

Page 1 is the cover (it names the vehicle), and pages 2 and 3 are the two
contents pages every other page hangs from. Other layouts, such as carmakers'
own service sites or PDFs, need a new parser.

Run from the repo root:
    ingest\\.venv\\Scripts\\python ingest\\check_manual.py              the folder MANUAL_DIR in config.json points at
    ingest\\.venv\\Scripts\\python ingest\\check_manual.py D:\\my-manual   any other folder

Nothing is written and the manual is only read. Exit code 0: ready to build.
1: readable, but it does not look like the manual for this car. 2: not usable.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import ingest_manual

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = 40


class Check:
    def __init__(self) -> None:
        self.lines: list[str] = []
        self.usable = True
        self.matches = True
        self.title = ""

    def ok(self, text: str) -> None:
        self.lines.append(f"  ok       {text}")

    def note(self, text: str) -> None:
        self.lines.append(f"  note     {text}")

    def missing(self, text: str) -> None:
        self.usable = False
        self.lines.append(f"  MISSING  {text}")

    def mismatch(self, text: str) -> None:
        self.matches = False
        self.lines.append(f"  MISMATCH {text}")


def numbered(pages_dir: Path) -> list[int]:
    return sorted(int(p.stem) for p in pages_dir.glob("*.html") if p.stem.isdigit())


def inspect(manual: Path, car: dict | None = None) -> Check:
    """Look at a manual folder. `car` is the car's car.json, for the does-it-match check."""
    c = Check()
    if not manual.is_dir():
        c.missing(f"the folder {manual} does not exist")
        return c
    pages_dir = manual / "pages"
    if not pages_dir.is_dir():
        c.missing("a \"pages\" folder with the numbered page files (1.html, 2.html, ...)")
        if numbered(manual):
            c.note(f"this folder itself holds numbered pages: point at the folder above it, {manual.parent}")
        else:
            inside = [d for d in manual.iterdir() if d.is_dir() and (d / "pages").is_dir()]
            if inside:
                c.note(f"the manual seems to be one level down: point at {inside[0]}")
            elif any(p.suffix.lower() in (".zip", ".7z", ".rar") for p in manual.iterdir()):
                c.note("there is an archive here: unzip it first, then point at the unzipped folder")
            elif any(p.suffix.lower() == ".pdf" for p in manual.iterdir()):
                c.note("there are PDFs here: PDF manuals are not supported, only the web-page layout described above")
            elif not any(manual.iterdir()):
                c.note("the folder is empty")
        return c
    nums = numbered(pages_dir)
    if not nums:
        c.missing("numbered page files in \"pages\" (1.html, 2.html, ...): the folder has none")
        return c
    c.ok(f"\"pages\" folder with {len(nums):,} numbered pages")
    if (manual / "index.html").is_file():
        c.ok("index.html, the manual's own start page")
    else:
        c.note("no index.html: the parser does not need it, but its absence suggests this is not the whole manual")
    if (manual / "images").is_dir():
        c.ok("\"images\" folder")
    else:
        c.note("no \"images\" folder: pages will open, but their pictures and diagrams will not show")

    for n in (1, 2, 3):
        if n not in nums:
            c.missing(f"pages\\{n}.html: page 1 is the cover and pages 2 and 3 are the contents pages everything hangs from")
    if not c.usable:
        return c

    def parse(n: int) -> dict:
        raw = (pages_dir / f"{n}.html").read_text(encoding="utf-8", errors="replace")
        return ingest_manual.parse_page(n, raw, "/manual/")

    first = {n: parse(n) for n in (1, 2, 3)}
    if any(p["kind"] == "unparsed" for p in first.values()):
        c.missing("pages in the layout the parser reads: the first pages have no \"main\" block. "
                  "This is a different kind of manual; it would need a new parser")
        return c
    c.title = first[1].get("title", "")
    c.ok(f"cover page; the manual says it is for: {c.title or '(no title)'}")
    for n in (2, 3):
        entries = first[n].get("entries") or []
        if first[n]["kind"] != "index" or not entries:
            c.missing(f"a contents list on page {n}: it is not one of the two contents pages this layout starts with")
        else:
            c.ok(f"contents page {n}, \"{first[n].get('title', '')}\", with {len(entries)} sections")
    if not c.usable:
        return c

    step = max(1, len(nums) // SAMPLE)
    sample = nums[::step][:SAMPLE]
    bad = [n for n in sample if parse(n)["kind"] == "unparsed"]
    if len(bad) > len(sample) // 2:
        c.missing(f"readable pages: {len(bad)} of {len(sample)} sampled pages are not in the layout the parser reads")
        return c
    if bad:
        c.note(f"{len(bad)} of {len(sample)} sampled pages could not be read; the build report will list them")
    else:
        c.ok(f"all {len(sample)} sampled pages read")

    want = [w for w in ((car or {}).get("manual") or {}).get("titleIncludes", []) if w]
    if want:
        lacking = [w for w in want if w.casefold() not in c.title.casefold()]
        if lacking:
            c.mismatch(f"this car's map ({car.get('id', 'car')}) expects a manual whose cover mentions "
                       f"{', '.join(repr(w) for w in want)}; this one does not mention {', '.join(repr(w) for w in lacking)}. "
                       "It looks like the manual for a different car")
        else:
            c.ok(f"the cover mentions {', '.join(repr(w) for w in want)}, as this car's map expects")
    else:
        c.note("the car folder does not say what its manual's cover should mention (\"manual.titleIncludes\" in car.json), "
               "so check the vehicle named above is the right one")
    return c


def report(manual: Path, c: Check) -> str:
    out = [f"Manual folder: {manual}", *c.lines, ""]
    if not c.usable:
        out.append("Not usable as it is. The parser needs an unzipped offline manual in this layout: index.html, a "
                   "\"pages\" folder of numbered pages (1.html, 2.html, ...) and an \"images\" folder. "
                   "Use a manual you have the right to use. See docs/SETUP.md.")
    elif not c.matches:
        out.append("Readable, but not the manual for this car. Building with it would attach the wrong pages to the "
                   "car's parts, so the build will stop. Point MANUAL_DIR at the right manual, or remove MANUAL_DIR "
                   "to run without one.")
    else:
        out.append("Ready. Set \"MANUAL_DIR\" in config.json to this folder if it is not already, then build "
                   "(ingest_manual.py, build_hierarchy.py, build_my_car.py; see docs/SETUP.md).")
    return "\n".join(out)


def load_car(cfg_path: Path) -> tuple[dict | None, Path | None]:
    """(car.json or None, MANUAL_DIR or None) from the config file."""
    if not cfg_path.is_file():
        return None, None
    cfg = ingest_manual.load_config(cfg_path.resolve())
    car_file = cfg["CAR_DIR"] / "car.json" if cfg.get("CAR_DIR") else None
    car = json.loads(car_file.read_text(encoding="utf-8")) if car_file and car_file.is_file() else None
    return car, cfg.get("MANUAL_DIR")


def main() -> int:
    car, configured = load_car(Path(os.environ.get("EXPLORER_CONFIG") or ROOT / "config.json"))
    manual = Path(sys.argv[1]) if len(sys.argv) > 1 else configured
    if manual is None:
        print("No folder given and no config.json to read MANUAL_DIR from. Usage: check_manual.py <manual folder>")
        return 2
    c = inspect(manual, car)
    print(report(manual, c))
    return 2 if not c.usable else 0 if c.matches else 1


if __name__ == "__main__":
    sys.exit(main())
