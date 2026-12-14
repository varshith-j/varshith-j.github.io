#!/usr/bin/env python3
"""Render tldr.html from tldr.template.html and data/tldr.json.

Run from the repository root:

    python3 build.py

Standard library only, so it runs anywhere Python 3 does. The output file is
committed, which keeps the published site a plain static page with no build
step on the server.
"""

import datetime
import html
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent
TEMPLATE = ROOT / "tldr.template.html"
DATA = ROOT / "data" / "tldr.json"
OUT = ROOT / "tldr.html"

ENTRY_MARKER = "<!-- ENTRIES -->"
UPDATED_MARKER = "<!-- UPDATED -->"

INDEX = ROOT / "index.html"
INDEX_START = "<!-- UPDATED:START -->"
INDEX_END = "<!-- UPDATED:END -->"


def esc(value):
    return html.escape(str(value), quote=True)


def pretty_date(iso_date):
    """2026-10-12 -> (2026/10/12, <time datetime=...>2026/10/12</time>)"""
    d = datetime.date.fromisoformat(iso_date)
    stamp = d.strftime("%Y/%m/%d")
    return stamp, f'<time datetime="{d.isoformat()}">{stamp}</time>'


def render_entry(entry):
    title = esc(entry["title"])
    links = entry.get("links") or []
    primary = links[0]["url"] if links else None

    head_title = f'<a href="{esc(primary)}">{title}</a>' if primary else title
    _, stamp = pretty_date(entry["date"])

    parts = [
        '      <li class="entry">',
        f'        <p class="when">{stamp}</p>',
        '        <div class="row-main">',
        f'          <h2 class="entry-title">{head_title} <span class="kind">{esc(entry.get("type", "entry").lower())}</span></h2>',
        f"          <p>{esc(entry.get('summary', ''))}</p>",
    ]

    tags = entry.get("tags") or []
    if tags:
        joined = " · ".join(esc(t) for t in tags)
        parts.append(f'          <p class="stack">{joined}</p>')

    if links:
        parts.append('          <p class="row-links">')
        parts.extend(
            f'            <a href="{esc(l["url"])}">{esc(l["label"]).lower()}</a>' for l in links
        )
        parts.append("          </p>")

    parts.append("        </div>")
    parts.append("      </li>")
    return "\n".join(parts)


def main():
    template = TEMPLATE.read_text(encoding="utf-8")
    data = json.loads(DATA.read_text(encoding="utf-8"))

    entries = sorted(data.get("entries", []), key=lambda e: e["date"], reverse=True)
    rendered = "\n".join(render_entry(e) for e in entries)

    if not entries:
        rendered = (
            '      <li class="entry entry-empty">'
            "<p>Nothing published here yet.</p></li>"
        )

    _, updated = pretty_date(data.get("updated", datetime.date.today().isoformat()))

    out = template.replace(ENTRY_MARKER, rendered).replace(UPDATED_MARKER, updated)
    OUT.write_text(out, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} with {len(entries)} entries")

    stamp_index(updated)


def stamp_index(updated):
    """Put the same date on the homepage, between its markers, so the two pages
    cannot drift apart. The markers survive, so this can run any number of times."""
    text = INDEX.read_text(encoding="utf-8")
    start = text.find(INDEX_START)
    end = text.find(INDEX_END)
    if start == -1 or end == -1 or end < start:
        raise SystemExit(f"{INDEX.name}: the {INDEX_START} and {INDEX_END} markers are missing")
    stamped = text[: start + len(INDEX_START)] + updated + text[end:]
    if stamped != text:
        INDEX.write_text(stamped, encoding="utf-8")
        print(f"stamped {INDEX.relative_to(ROOT)} with the same date")


if __name__ == "__main__":
    sys.exit(main())
