/**
 * Long-form --help text for the `cvm overlay` verbs, split out of overlay.ts
 * to keep that command module under the repo's per-file token budget. These
 * are domain-teaching prose strings consumed only by Command.withDescription.
 *
 * The ease's own numbers are INTERPOLATED, never typed. It is retuned by eye
 * against a real render (it has already gone 2s -> 1s -> 0.8s), and prose that
 * restates it teaches an agent a rule the CLI no longer enforces.
 */
import {
  BULLET_PANEL_ANIMATION_IN_SECONDS,
  lastBulletRevealAtInSeconds,
} from "@/features/videos/bullet-panel";

/** Seconds as the help spells them: no trailing zeros, no float dust. */
const secs = (value: number) => `${Number(value.toFixed(3))}s`;

const EASE = secs(BULLET_PANEL_ANIMATION_IN_SECONDS);
const TWO_EASES = secs(BULLET_PANEL_ANIMATION_IN_SECONDS * 2);
const LAST_OF_FIVE = secs(
  lastBulletRevealAtInSeconds({ durationInSeconds: 5 })
);
const LAST_OF_FIVE_CUT = secs(
  lastBulletRevealAtInSeconds({
    durationInSeconds: 5,
    disableExitAnimation: true,
  })
);

export const OVERLAY_HELP = `overlay — a visual layer composited on top of a Video's footage.

An Overlay is anchored to ONE Clip at '--at', a plain offset in SECONDS from
that Clip's own start (0 = the first frame of the Clip). Anchoring to a Clip
rather than to the Video's timeline is the point: retiming or reordering
earlier Clips carries the Overlay's anchor along with them.

Its '--duration' is INDEPENDENT of the anchor Clip's length. An Overlay
commonly runs on past the end of its anchor Clip and across however many
further Clips it takes to fill its length, truncated at the Video's own end.

CONTENT — the '--kind'. An Overlay carries one content-kind, and each kind has
its own content flags. Passing the other kind's is refused, not ignored.

Overlays are GRAPHICS ONLY, drawn above every one of the Clip's Layers. There
is no B-roll Kind: footage over footage is a Footage Layer, part of the Clip's
own picture ('cvm clip layer --help').

  definitionCard (the default, and what every Overlay authored before the flag
    existed is): '--title' plus '--description' — a small, branded on-screen
    card defining a term at the moment it is spoken.
  bulletPanel: '--title' (the panel's own heading) plus '--bullets-json', a
    JSON file of at most 4 bullets, each an icon, a line of text and its own
    'revealAt'. The panel is drawn down the LEFT of frame — the side is fixed,
    not a choice — while the footage slides right to clear room for it.
  chatCard: a Chat Card, SHORTS ONLY — one Chat Highlight (a chat message
    shown on a Live Stream), fading in and out. It is drawn at the top of
    the Short, or below the captions when Matt's face is at the top: it is
    never drawn over his face (the Face Area of every camera picture under
    it). When neither place is clear, the render and 'cvm clip frame'
    refuse; move it, or change the Clips' camera Layers. Its author and
    text are COPIED into title and description, so it outlives the stream.
    '--chat-highlight <id>' picks it ('cvm chat-highlight list'); omitted,
    it is the one showing at the anchor point of a Clip from a Streamed
    Recording Session: the latest shown by then, if not yet hidden. It
    takes no --title, --description or bullets, is refused on any
    Video but a Short, and is drawn only in the Shorts editor and the Short's
    render, never on the Live Stream. 'update' cannot change its content or
    turn anything into or out of one.
  callToAction: a Call to Action, SHORTS ONLY — a branded card centred in the
    lower half of the Short: '--title' is its headline (e.g. a URL),
    '--description' its subline, both optional. With NEITHER given it says
    the old AI Hero card's words, "AIhero.dev" / "Go from Zero To AI Hero";
    with only one given, the other is empty and the card draws that line
    alone. It fades in, drifts up and fades out (the Animation Toggles cut
    either end). A Short has none unless one is added. To recreate the old
    call to action, add one with '--at 0 --duration 5' on the Short's first
    Clip. It takes no --bullets-json or Chat Card flag, is refused on any
    Video but a Short, and 'update' may edit its words, anchor, duration and
    toggles but cannot turn anything into or out of one. It may share the
    screen with a Chat Card (see ONE AT A TIME), never with another Call to
    Action or any other Kind.

'revealAt' is SECONDS AFTER THE OVERLAY'S OWN START, so an authoring agent
derives it straight from the transcript as 'wordStartTime - overlayAt'. Bullets
must be listed in STRICTLY ascending reveal order — no two share a moment — and
none may be negative. Each also needs ${TWO_EASES} of room at the end: ${EASE} to ease
in plus the ${EASE} the panel spends easing out, so a 5s panel's last bullet may
be revealed at ${LAST_OF_FIVE}. '--disable-exit-animation true' gives the second
${EASE} back (${LAST_OF_FIVE_CUT}), because a cut exit holds the panel to the very last frame.

Icons are lucide names, kebab-case ("circle-check", "triangle-alert"). Any
lucide name works; one that is not a lucide name is refused at authoring time,
not discovered in a render.

The text is written inline on each Overlay; there is no shared glossary or
dictionary entity to pick from, and no deduplication between placements — two
Overlays that define the same term each carry their own copy of the words.

ANIMATION. An Overlay eases in and out by default. '--disable-enter-animation
true' and '--disable-exit-animation true' hard-cut instead, and they govern the
panel content and the camera move TOGETHER so the two can never desync. With
the enter animation off, bullets still appear at their own 'revealAt' — the
timing holds, only the motion goes.

THE CAMERA — derived, never authored. An Overlay's kind decides whether the
footage underneath it MOVES. A 'bulletPanel' SLIDES the footage right — by
exactly the panel's own width, so the shot ends up beside the panel rather than
behind it — for the Overlay's window, then slides it back. There is no flag for
the move and no keyframes to write: making it a 'bulletPanel' is what gets it.
A 'definitionCard', 'chatCard' or 'callToAction' moves nothing.

The slide NEVER ZOOMS. The footage keeps the scale it was filmed at and only
travels sideways; the frame it vacates is filled with the panel's own ground
colour. A Clip Zoom is the opposite — a crop that magnifies, baked into the
footage by then — so a camera-moving Overlay whose window lands on any Clip
with a Clip Zoom is still refused (exit 3) rather than mixing the two ideas.
Clear that Clip's zoom ('cvm clip update --zoom none <id>'), or move the
Overlay off it.

ONE AT A TIME. At most one Overlay is ever on screen at a given moment across
the whole Video — there are no tracks and no layering. An 'add' or an 'update'
whose window would overlap another Overlay's is refused (exit 3), whichever
Clips they are anchored to. ONE EXCEPTION: a 'callToAction' and a 'chatCard'
may overlap, because on a Short the Chat Card sits at the top and the Call to
Action in the lower half, and the Short's render, 'cvm clip frame' and the
Portrait Studio draw both. Two Calls to Action, two Chat Cards, or a Call to
Action and any other kind are still refused. The comparison is on
the VIDEO's flattened timeline, because an Overlay's duration is free to outrun
its anchor Clip. Windows that merely touch — one Overlay starting exactly where
the last one ended — are fine.

Overlays are a WRITE surface with no editor UI: 'cvm overlay' is the only way
to author one. Writes are immediate — no confirmation, no dry-run — and each
echoes the affected row as one pretty JSON object.

DELETE IS A REAL DELETE. Unlike clip/chapter, an Overlay has no archived
flag: 'overlay delete' removes the row outright and there is no restore. Its
title and description are gone with it.

Output fields: id, clipId (the anchor Clip), at (Clip-relative seconds),
durationInSeconds, kind, title, description, bullets, disableEnterAnimation,
disableExitAnimation.

Verbs (flags come BEFORE the positional <id> — a flag after it exits 3):
  list   --video <id> [--clip <id>]   every Overlay on a Video, timeline order
  get    <id...>                      one or more Overlays by id (variadic)
  add    --clip <id> --at <s> --duration <s> [--kind <k>] --title <t>
         (--description <d> | --bullets-json <path|->)
  add    --clip <id> --at <s> --duration <s> --kind chatCard
         [--chat-highlight <id>]
  add    --clip <id> --at <s> --duration <s> --kind callToAction
         [--title <headline>] [--description <subline>]
  update [flags] <id>                 re-anchor and/or edit in place
  delete <id>                         hard-delete (no archive, no restore)

Examples:
  cvm overlay list --video vid_123
  cvm overlay add --branch rework --clip clip_9 --at 4.25 --duration 5 \\
    --title "Hydration" --description "Attaching event handlers to server HTML."
  cvm overlay add --branch rework --clip clip_9 --at 12 --duration 9 --kind bulletPanel \\
    --title "Three checks" --bullets-json ./bullets.json
  cvm overlay add --branch rework --clip clip_1 --at 0 --duration 5 --kind callToAction
  cvm overlay update --branch rework --at 6 ovl_456
  cvm overlay update --branch rework --clip clip_10 --at 0 ovl_456
  cvm overlay delete --branch rework ovl_456`;

export const LIST_HELP = `List every Overlay on a Video as NDJSON (one compact JSON object per line; a
Video with no Overlays prints nothing and exits 0). Requires --video <videoId>.

Ordering is TIMELINE order: by the anchor Clip's position in the Video, then by
'at' within that Clip. Overlays anchored to an archived (deleted) Clip are never
listed — an archived Clip is off the timeline and so are its Overlays.

  --video <id>   the Video whose Overlays to list (required).
  --clip  <id>   narrow to the Overlays anchored to just this Clip. The Clip
                 must belong to --video; one that does not simply matches
                 nothing (empty output, exit 0).

Each line carries: id, clipId, at, durationInSeconds, kind, title,
description, bullets, disableEnterAnimation, disableExitAnimation.

An unknown --video id is a not-found (exit 2). Find a video id with
'cvm video list'; find its clip ids with 'cvm clip list --video <id>'.

Examples:
  cvm overlay list --video vid_123
  cvm overlay list --video vid_123 --clip clip_9
  cvm overlay list --video vid_123 | jq -r '"\\(.at)s \\(.title)"'`;

export const GET_HELP = `Fetch one or more Overlays by id. Ids only — there is no lookup by title.

  cvm overlay get <id>          one pretty-printed JSON object.
  cvm overlay get <id> <id> …   NDJSON, one compact object per line.

A single unknown id is a not-found (exit 2). With several ids the found ones are
still emitted on STDOUT and the MISSING ids are reported on STDERR with exit 2,
so a partly-stale list of ids still tells you everything it can.

Fields: id, clipId, at, durationInSeconds, kind, title, description, bullets,
disableEnterAnimation, disableExitAnimation.

Examples:
  cvm overlay get ovl_456
  cvm overlay get ovl_456 ovl_789`;

export const ADD_HELP = `Place a new Overlay on a Clip. Everything but '--kind' and the animation
toggles is required: an Overlay with no anchor, no length or no words is not a
thing worth having. Which CONTENT flag is required depends on '--kind'.

  --clip <id>          the anchor Clip. Unknown or archived is a not-found
                       (exit 2).
  --at <seconds>       offset from that Clip's OWN start, in seconds. 0 is the
                       Clip's first frame. Must be >= 0 and LESS than that
                       Clip's own length (exit 3 otherwise) — the anchor is a
                       moment inside the Clip, so an offset past its end would
                       show the card over a later Clip instead.
                       Read a precise spoken moment off the Clip's transcript
                       rather than guessing.
  --duration <seconds> how long the card stays on screen. Must be > 0. NOT
                       bounded by the anchor Clip: an Overlay may run on past
                       the Clip's end and across the Clips that follow.
  --kind <kind>        which content-kind to carry: 'definitionCard' (the
                       default, applied when the flag is omitted),
                       'bulletPanel', which also moves the camera for the
                       Overlay's own window, 'chatCard' or 'callToAction'.
  --title <text>       the heading — the term being defined, the Bullet
                       Panel's own title, or a callToAction's headline.
                       Required, except optional for a callToAction and
                       refused for a chatCard.
  --description <text> the definition itself — the card's body, or a
                       callToAction's subline. REQUIRED for a definitionCard,
                       optional for a callToAction, refused for a bulletPanel
                       or a chatCard. A callToAction with neither --title nor
                       --description says "AIhero.dev" / "Go from Zero To AI
                       Hero"; with one, the other is empty.
  --bullets-json <path|->
                       the Bullet Panel's bullets, as a JSON file ('-' reads
                       STDIN). REQUIRED for a bulletPanel, refused for a
                       definitionCard. An array of at most 4 objects:
                         [{ "icon": "circle-check",
                            "text": "It ships behind a flag",
                            "revealAt": 1.5 }]
                       'icon' is a lucide name (kebab-case); an unknown one is
                       refused here rather than at render time. 'revealAt' is
                       seconds after THIS OVERLAY's start — derive it as
                       'wordStartTime - overlayAt'. Bullets must be listed in
                       strictly ascending reveal order (no ties), none may be
                       negative, and the last may be revealed no later than
                       duration - ${TWO_EASES} — its own ${EASE} ease plus the ${EASE}
                       the panel spends leaving. '--disable-exit-animation
                       true' makes that duration - ${EASE}.
  --disable-enter-animation <true|false>
  --disable-exit-animation <true|false>
                       hard-cut in/out instead of easing. Governs the panel
                       content and the camera move together. Default false.
                       With the enter animation off, bullets still appear at
                       their own 'revealAt'.

  --chat-highlight <id>
                       a chatCard's Chat Highlight. Omitted: the one showing
                       at the anchor point of a Streamed Recording Session's
                       Clip; with none showing, refused (exit 3) naming that
                       session's Chat Highlights (id, time in, author). An
                       unknown id is refused (exit 3). chatCard only.

A chatCard or a callToAction is refused (exit 3) on any Video but a Short.

Refused (exit 3) if the Overlay's window would overlap one already on this
Video, of any kind and on any Clip — only one Overlay is ever on screen at a
time, bar a callToAction beside a chatCard (see ONE AT A TIME in 'cvm overlay
--help'). 'cvm overlay list --video <id>' shows what is already placed. Also refused
(exit 3) if a camera-moving kind's window lands on a Clip that already has a
Clip Zoom: the two crops compound rather than compose.

Echoes the created Overlay row, including its new id, as one pretty JSON object.

Examples:
  cvm overlay add --branch rework --clip clip_9 --at 4.25 --duration 5 \\
    --title "Hydration" --description "Attaching event handlers to server HTML."
  cvm overlay add --branch rework --clip clip_9 --at 12 --duration 9 --kind bulletPanel \\
    --title "Three checks" --bullets-json ./bullets.json
  cvm overlay add --branch rework --clip clip_9 --at 0 --duration 20 --kind chatCard
  cvm overlay add --branch rework --clip clip_1 --at 0 --duration 5 --kind callToAction
  cvm overlay add --branch rework --clip clip_9 --at 3 --duration 4 --kind callToAction \\
    --title "example.com" --description "Free newsletter"`;

export const UPDATE_HELP = `Patch a single Overlay by id. At least one flag is required (an update with no
fields is an invalid-input error, exit 3). Only the flags you pass change.

  --clip <id>          RE-ANCHOR the Overlay to a different Clip in the SAME
                       Video. This is how an Overlay is moved — there is no
                       'overlay move' verb, because an Overlay's position is
                       just its anchor Clip plus '--at'. Note the offset is
                       Clip-relative, so re-anchoring WITHOUT also passing --at
                       keeps the old number against the new Clip's start (and
                       is refused, exit 3, if it does not fit there). A Clip in
                       ANOTHER Video is refused (exit 3): an Overlay cannot
                       cross Videos — delete it and add one there instead.
  --at <seconds>       new Clip-relative offset. Must be >= 0 and less than the
                       anchor Clip's own length.
  --duration <seconds> new on-screen length in seconds. Must be > 0. SHORTENING
                       a Bullet Panel is refused (exit 3) if the bullets it
                       already carries would no longer fit the new window —
                       pass --bullets-json with new reveal times in the same
                       command, or leave the duration alone. Nothing is
                       clamped.
  --kind <kind>        new content-kind: 'definitionCard' or 'bulletPanel'
                       (never to or from 'chatCard' or 'callToAction':
                       delete it and 'add' instead). Changing it must bring the NEW kind's
                       content with it in the same command, and the old
                       kind's content is dropped.
                       Changing TO a camera-moving kind is refused (exit 3) if
                       the Overlay's window lands on a zoomed Clip.
  --title <text>       new heading (the term, the Bullet Panel's title, or a
                       callToAction's headline).
  --description <text> new card body (the definition, or a callToAction's
                       subline). Refused for a bulletPanel.
                       A chatCard takes neither --title nor --description:
                       its content is copied from its Chat Highlight.
  --bullets-json <path|->
                       replace the Bullet Panel's bullets outright — there is
                       no per-bullet edit. bulletPanel only. Validated against
                       the duration this command LEAVES the Overlay with.
  --disable-enter-animation <true|false>
  --disable-exit-animation <true|false>
                       turn a hard-cut on or off. Omitting one leaves it as it
                       was, which is why the value is spelled out. Turning
                       --disable-exit-animation back to false shortens the room
                       a bullet has, so it is refused (exit 3) on the same terms
                       --duration is.

A move or a resize (--clip / --at / --duration) that would put this Overlay on
screen at the same moment as another one on the Video is refused (exit 3);
editing only the content leaves the window where it is and is never refused for
that reason.

An unknown overlay id, or an unknown/archived --clip, is a not-found (exit 2).
Echoes the updated row. Flags must come BEFORE the <id> (a flag after it
exits 3).

Examples:
  cvm overlay update --branch rework --at 6.5 ovl_456
  cvm overlay update --branch rework --duration 8 --description "..." ovl_456
  cvm overlay update --branch rework --clip clip_10 --at 0 ovl_456   # move to the next Clip
  cvm overlay update --branch rework --bullets-json ./bullets.json ovl_456`;

export const DELETE_HELP = `Delete a single Overlay by id. This is a HARD delete: the row is removed, not
archived. There is no restore verb and no --archived listing to find it in
afterwards — the Overlay's own content, whichever kind it is, goes with it.

Immediate: there is no confirmation prompt (this is an agent-facing tool).
Echoes the row that was deleted, so the words are at least on your terminal if
you deleted the wrong one. An unknown id is a not-found (exit 2).

Example:
  cvm overlay delete --branch rework ovl_456`;
