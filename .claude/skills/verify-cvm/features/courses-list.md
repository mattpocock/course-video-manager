# Courses list

The home page: every Course, with an Active / Archived filter ([ADR 0067](https://github.com/mattpocock/personal-wiki/issues/1049)).

## Sub-features

- **Active** — the Courses not archived, newest first. Each row opens its Course.
- **Archived** — `/?show=archived`. Each row has **Unarchive** — WRITES.
- `/archived-courses` redirects to the Archived filter.

## How to get to it (user POV)

`/`, or **All Courses** under the sidebar's Courses card.

## Driving it with agent-browser

```bash
# AB="$V ab <run>" from the skill's launch step — this run's own browser and server.
$AB open "/"
$AB wait --load networkidle
$AB snapshot -i -c -d 3
```

`get title` reads `CVM - Courses`. This page is the best smoke test in the app:
it loads fast, names every sidebar destination with its href, and proves the
database connection in one request.

## Gotchas

- The filter is in the URL only; switching it leaves the Write Ledger clean.
