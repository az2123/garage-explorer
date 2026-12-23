"""Small Markdown reader for the maintenance record and the scan transcription.

Both files are plain Markdown with numbered "## N. Title" sections that hold
paragraphs, bullet or checkbox lists, pipe tables and "### " sub-headings.
This reads that structure and nothing more; the files are never written.
"""
from __future__ import annotations

import re

H2 = re.compile(r"^##\s+(?:(\d+)\.\s+)?(.*)$")
H3 = re.compile(r"^###\s+(.*)$")
BULLET = re.compile(r"^\s*[-*]\s+(?:\[([ xX])\]\s+)?(.*)$")
RULE = re.compile(r"^\s*\|?\s*:?-{3,}")


def split_row(line: str) -> list[str]:
    line = line.strip()
    if line.startswith("|"):
        line = line[1:]
    if line.endswith("|"):
        line = line[:-1]
    return [c.strip() for c in re.split(r"(?<!\\)\|", line)]


def plain(text: str) -> str:
    """Markdown emphasis and code marks removed."""
    return re.sub(r"\*\*|`", "", text).strip()


def parse(text: str) -> dict:
    """-> {"title", "intro": [blocks], "sections": [{"n", "title", "blocks": [...]}]}

    Blocks: {"type": "p", "text"} | {"type": "h3", "text"} |
            {"type": "list", "items": [{"text", "checked": bool | None}]} |
            {"type": "table", "head": [...], "rows": [[...]]}
    """
    doc = {"title": "", "intro": [], "sections": []}
    blocks = doc["intro"]
    para: list[str] = []
    lines = text.replace("\r\n", "\n").split("\n")
    i = 0

    def flush():
        if para:
            blocks.append({"type": "p", "text": " ".join(para)})
            para.clear()

    while i < len(lines):
        line = lines[i]
        if line.startswith("# ") and not doc["title"]:
            doc["title"] = line[2:].strip()
        elif H2.match(line):
            flush()
            m = H2.match(line)
            sec = {"n": int(m.group(1)) if m.group(1) else None, "title": m.group(2).strip(), "blocks": []}
            doc["sections"].append(sec)
            blocks = sec["blocks"]
        elif H3.match(line):
            flush()
            blocks.append({"type": "h3", "text": H3.match(line).group(1).strip()})
        elif line.lstrip().startswith("|"):
            flush()
            rows = []
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                rows.append(lines[i])
                i += 1
            i -= 1
            head = split_row(rows[0])
            body = [split_row(r) for r in rows[1:] if not RULE.match(r)]
            blocks.append({"type": "table", "head": head, "rows": body})
        elif BULLET.match(line):
            flush()
            items = []
            while i < len(lines) and BULLET.match(lines[i]):
                m = BULLET.match(lines[i])
                items.append({"text": m.group(2).strip(), "checked": None if m.group(1) is None else m.group(1) != " "})
                i += 1
            i -= 1
            blocks.append({"type": "list", "items": items})
        elif not line.strip():
            flush()
        else:
            para.append(line.strip())
        i += 1
    flush()
    return doc


def section(doc: dict, n: int) -> dict | None:
    return next((s for s in doc["sections"] if s["n"] == n), None)


def tables(sec: dict | None) -> list[dict]:
    return [b for b in (sec or {}).get("blocks", []) if b["type"] == "table"]


def rows_as_dicts(table: dict) -> list[dict]:
    head = [plain(h) for h in table["head"]]
    return [dict(zip(head, r)) for r in table["rows"]]
