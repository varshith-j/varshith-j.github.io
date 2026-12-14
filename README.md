# Personal site

Source for https://varshith-j.github.io/.

Static HTML and CSS. No JavaScript, no framework, and no build step on the server. The one font is
self-hosted, so the page makes no third-party requests at all.

Pushing to `main` publishes. GitHub Pages serves this repository's `main` branch at
https://varshith-j.github.io/, and a push is usually live within half a minute.

## Files

- `index.html` is the main page: work, talks, experience, recognition, skills, certifications,
  education and contact. All content is in the file.
- `tldr.html` is the list of reports, write-ups and projects, linked from the nav on both pages. It
  is generated, do not edit it by hand.
- `tldr.template.html` is the shell for that page, with `<!-- ENTRIES -->` and `<!-- UPDATED -->`
  markers the build fills in.
- `data/tldr.json` is the content for the TLDR page. Add an entry there, then run the build.
- `build.py` renders `tldr.html` from the template and the JSON. Standard library only.
- `resume/resume.html` is the source for `Jakkaraju_Varshith_Resume.pdf`.
- `404.html` is the not-found page, served by GitHub Pages for any missing path. It uses root-relative
  URLs so it works at any depth.
- `certificates/` holds the certificate PDFs linked from the Certifications section.
- `fonts/` holds JetBrains Mono, subset to the characters the pages use: about 5 KB per weight.
  Licence in `fonts/OFL.txt` (SIL Open Font License 1.1). To rebuild the subsets after adding
  characters, subset from the upstream release:

      pyftsubset JetBrainsMono-Regular.ttf --text-file=charset.txt \
        --flavor=woff2 --layout-features='' --no-hinting --desubroutinize \
        --output-file=fonts/jetbrains-mono-regular.woff2

## Adding something to the TLDR page

Add an object to `data/tldr.json` and rebuild:

    python3 build.py

Each entry takes `title`, `type`, `date` (YYYY-MM-DD), `summary`, `tags` and `links`. The first
link becomes the title link. Entries are sorted newest first.

## Regenerating the resume

    google-chrome --headless --no-pdf-header-footer \
      --print-to-pdf=Jakkaraju_Varshith_Resume.pdf resume/resume.html

## Look and feel

One monospace family, a single left-aligned column, and rules rather than boxes. All colour, type
and measure lives in the `:root` block at the top of `styles.css`. The screen palette is black and
only black: there is no light theme and no theme switching, so the page looks the same whatever the
visitor's device is set to. Print is the one other token set, white paper and dark ink, because
that is the only place white belongs. Change the tokens, not the rules, to retheme the site.

## Preview locally

    python3 -m http.server 8000
