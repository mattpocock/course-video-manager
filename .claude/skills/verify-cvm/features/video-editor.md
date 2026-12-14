# Video Editor

One Video's Clips on a timeline, with its Setup Instructions and overlays.

## Sub-features

- **Clip list** — one `First frame <timestamp> <transcript text>` button per
  Clip, in order.
- **Clip Mockups** — the Animatic: one row per Clip Mockup, in place among the
  Clips and Chapters. One click selects a row, a second plays it. A copied
  `?clip-mockup=` or `?clip-mockup-comment=` link selects its row (a Comment
  link also opens its thread); an old `/videos/<id>/animatic` link redirects
  here with that selection.
- **SETUP INSTRUCTIONS / SUGGESTIONS / REFERENCE tabs** — switch the middle
  panel. Setup Instructions shows any Old Script read-only under them.
  Reference shows only when a reference Video is picked.
- **Edit / Open in writer** — the editing surfaces for the Video's body.
- **Playhead** — a `slider` carrying the current time in seconds.
- **Actions menu** and **Post** — Actions holds the destructive verbs; Post
  opens the social publishing flow. Both WRITE.

## How to get to it (user POV)

From `/shorts` or `/videos`, click a Video; or from a Lesson's Video in the
Course View.

## Driving it with agent-browser

```bash
# AB="$V ab <run>" from the skill's launch step — this run's own browser and server.
$AB open "/videos/<videoId>/edit"
$AB wait --load networkidle
$AB find role button click --name "SUGGESTIONS"
$AB snapshot -i -c -d 3
```

Get a `<videoId>` off the Shorts list:

```bash
$AB open "/shorts"
$AB snapshot -i -u -d 2 | grep -oE 'videos/[0-9a-f-]{36}' | head -1
```

What proves it works: the Clip buttons carry real transcript text, and the panel
content changes when you switch SETUP INSTRUCTIONS and SUGGESTIONS.

## Gotchas

- **The first visit breaks.** This route pulls in tldraw, Remotion and Monaco,
  so Vite optimises the dependencies mid-render, reloads, and React dies with
  `Cannot read properties of null (reading 'useRef')`. The page reads
  "Something went wrong". This is the dev server warming up, not a bug in the
  app. Wait a few seconds and `$AB reload`; it comes back whole. Confirm before
  you report a failure here.
- **This route sets no document title**, so `get title` returns empty even when
  the page is healthy. Check `get url` and the `heading` in the snapshot instead.
- `$AB errors` is empty on the broken render — the failure surfaces as page text,
  not as a console error. Read `$AB get text body` when a page looks blank.
