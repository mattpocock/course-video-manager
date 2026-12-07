# Video Editor

One Video's Clips on a timeline, with its Script and overlays.

## Sub-features

- **Clip list** — one `First frame <timestamp> <transcript text>` button per
  Clip, in order.
- **SCRIPT / ANIMATIC / SUGGESTIONS / REFERENCE tabs** — switch the middle
  panel. Animatic shows only when the Video has Clip Mockups, Reference only
  when a reference Video is picked. There is no Beats tab: a Video is
  planned as its Chapters.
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
content changes when you switch SCRIPT and SUGGESTIONS.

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
