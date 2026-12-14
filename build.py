#!/usr/bin/env python3
"""Render tldr.html and feed.xml from tldr.template.html and data/tldr.json.

Run from the repository root:

    python3 build.py

Standard library only, so it runs anywhere Python 3 does. Both output files are
committed, which keeps the published site a plain static page with no build step
on the server.
"""

import datetime
import email.utils
import html
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent
TEMPLATE = ROOT / "tldr.template.html"
DATA = ROOT / "data" / "tldr.json"
OUT = ROOT / "tldr.html"
FEED = ROOT / "feed.xml"

SITE = "https://varshith-j.github.io"
PAGE_URL = f"{SITE}/tldr.html"
SITE_NAME = "Jakkaraju Varshith"

ENTRY_MARKER = "<!-- ENTRIES -->"
UPDATED_MARKER = "<!-- UPDATED -->"
DATA_MARKER = "<!-- STRUCTURED_DATA -->"

INDEX = ROOT / "index.html"
INDEX_START = "<!-- UPDATED:START -->"
INDEX_END = "<!-- UPDATED:END -->"

# A summary longer than this, with a sentence break in the second half, is
# folded behind a details element so the list stays scannable.
FOLD_OVER = 280


def esc(value):
    return html.escape(str(value), quote=True)


def pretty_date(iso_date):
    """2026-10-12 -> (2026/10/12, <time datetime=...>2026/10/12</time>)"""
    d = datetime.date.fromisoformat(iso_date)
    stamp = d.strftime("%Y/%m/%d")
    return stamp, f'<time datetime="{d.isoformat()}">{stamp}</time>'


def slug(text):
    text = text.lower()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text[:60].rstrip("-")


def split_summary(summary):
    """Split a long summary at a sentence break, as late as possible but still
    leaving a readable second half. Returns (head, tail) or (summary, None)."""
    if len(summary) <= FOLD_OVER:
        return summary, None
    breaks = [m.end() for m in re.finditer(r"(?<=[.!?]) ", summary)]
    late = [b for b in breaks if b >= len(summary) * 0.45 and len(summary) - b >= 90]
    if not late:
        return summary, None
    cut = late[0]
    return summary[:cut].strip(), summary[cut:].strip()


def render_entry(entry):
    title = esc(entry["title"])
    anchor = slug(entry["title"])
    links = entry.get("links") or []
    primary = links[0]["url"] if links else None

    head_title = f'<a href="{esc(primary)}">{title}</a>' if primary else title
    _, stamp = pretty_date(entry["date"])

    head, tail = split_summary(entry.get("summary", ""))

    parts = [
        f'      <li class="entry" id="{anchor}">',
        f'        <p class="when">{stamp}</p>',
        '        <div class="row-main">',
        "          <h3 class=\"entry-title\">"
        f'{head_title} <span class="kind">{esc(entry.get("type", "entry").lower())}</span>'
        f'<a class="anchor" href="#{anchor}" aria-label="Permalink to {title}">#</a></h3>',
        f'          <p class="entry-lede{" is-folded" if tail else ""}">{esc(head)}</p>',
    ]

    if tail:
        parts.append('          <details class="entry-more">')
        parts.append("            <summary>Read the rest</summary>")
        parts.append(f"            <p>{esc(tail)}</p>")
        parts.append("          </details>")
        # Browsers leave a closed details out of the printed page, so the whole
        # summary is repeated for paper and only for paper.
        parts.append(
            f'          <p class="entry-print">{esc(head)} {esc(tail)}</p>'
        )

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


def render_entries(entries):
    """One block per year, newest year first, entries newest first inside it."""
    if not entries:
        return (
            '    <ul class="entry-list">\n'
            '      <li class="entry entry-empty"><p>Nothing published here yet.</p></li>\n'
            "    </ul>"
        )

    blocks = []
    current = None
    for entry in entries:
        year = entry["date"][:4]
        if year != current:
            if current is not None:
                blocks.append("    </ul>")
            current = year
            blocks.append(
                f'    <h2 class="year"><span class="hash" aria-hidden="true">##</span>{year}</h2>'
            )
            blocks.append('    <ul class="entry-list">')
        blocks.append(render_entry(entry))
    blocks.append("    </ul>")
    return "\n".join(blocks)


def structured_data(entries):
    items = []
    for i, entry in enumerate(entries, start=1):
        items.append(
            {
                "@type": "ListItem",
                "position": i,
                "name": entry["title"],
                "url": f'{PAGE_URL}#{slug(entry["title"])}',
            }
        )
    doc = {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "name": f"TLDR | {SITE_NAME}",
        "url": PAGE_URL,
        "description": "Reports, write-ups, tools and the projects behind the talks, newest first.",
        "isPartOf": {"@type": "WebSite", "name": SITE_NAME, "url": f"{SITE}/"},
        "mainEntity": {
            "@type": "ItemList",
            "numberOfItems": len(items),
            "itemListElement": items,
        },
    }
    body = json.dumps(doc, ensure_ascii=False, indent=2)
    return f'<script type="application/ld+json">\n{body}\n</script>'


def absolute(url):
    """A link in the data may be a page on this site; the feed needs the full URL."""
    if url.startswith(("http://", "https://", "mailto:")):
        return url
    return f"{SITE}/{url.lstrip('/')}"


def rfc822(iso_date):
    d = datetime.datetime.fromisoformat(iso_date).replace(tzinfo=datetime.timezone.utc)
    return email.utils.format_datetime(d)


def render_feed(entries, updated):
    out = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        "  <channel>",
        f"    <title>{esc(SITE_NAME)}, TLDR</title>",
        f"    <link>{esc(PAGE_URL)}</link>",
        "    <description>Reports, write-ups, tools and the projects behind the talks.</description>",
        "    <language>en</language>",
        f"    <lastBuildDate>{rfc822(updated)}</lastBuildDate>",
        f'    <atom:link href="{esc(SITE)}/feed.xml" rel="self" type="application/rss+xml"/>',
    ]
    for entry in entries:
        anchor = f'{PAGE_URL}#{slug(entry["title"])}'
        links = entry.get("links") or []
        link = absolute(links[0]["url"]) if links else anchor
        summary = entry.get("summary", "")
        tags = entry.get("tags") or []
        body = summary
        if tags:
            body += " " + " ".join(f"[{t}]" for t in tags)
        out += [
            "    <item>",
            f"      <title>{esc(entry['title'])}</title>",
            f"      <link>{esc(link)}</link>",
            f'      <guid isPermaLink="false">{esc(anchor)}</guid>',
            f"      <pubDate>{rfc822(entry['date'])}</pubDate>",
            f"      <description>{esc(body)}</description>",
            "    </item>",
        ]
    out += ["  </channel>", "</rss>", ""]
    return "\n".join(out)


def main():
    template = TEMPLATE.read_text(encoding="utf-8")
    data = json.loads(DATA.read_text(encoding="utf-8"))

    entries = sorted(data.get("entries", []), key=lambda e: e["date"], reverse=True)
    updated_iso = data.get("updated", datetime.date.today().isoformat())

    rendered = render_entries(entries)
    _, updated = pretty_date(updated_iso)

    out = (
        template.replace(ENTRY_MARKER, rendered)
        .replace(UPDATED_MARKER, updated)
        .replace(DATA_MARKER, structured_data(entries))
    )
    OUT.write_text(out, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} with {len(entries)} entries")

    FEED.write_text(render_feed(entries, updated_iso), encoding="utf-8")
    print(f"wrote {FEED.relative_to(ROOT)} with {len(entries)} items")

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
