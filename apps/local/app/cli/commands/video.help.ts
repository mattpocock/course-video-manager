/**
 * Long-form --help text for the `cvm video` verbs, split out of video.ts to
 * keep that command module under the repo's per-file token budget (mirrors
 * segment.help.ts). Domain-teaching prose consumed only by
 * Command.withDescription — keep in sync with GLOSSARY.md.
 */

export const VIDEO_HELP = `Video — a container of Clips and Chapters that represents a single producible video output.

A Video holds two ordered, interleaved children:
  - Clips:    timestamped slices of source footage (start/end time + a source
              filename), each carrying transcribed 'text'. Clips are the words.
  - Chapters: named markers/dividers that visually group Clips and map 1:1 to
              YouTube chapters. Chapters are the headings.
Together, projected in timeline order, Clips + Chapters form the Video's
TRANSCRIPT (see 'video transcript').

A Standalone Video has no lesson association (lessonId = NULL) and is used for
reference or temporary content; it may be packaged by a Pitch. A lesson-bound
Video belongs to a Lesson inside a Section of a Course's Draft or a Commit.

IDS. A lesson-bound Video's 'id' differs in the Draft and every Commit (each Commit
copies the Draft with fresh ids; the Draft keeps its own); its 'lineageId'
never does. STORE THE
lineageId. Every verb that takes a Video id (here, and --video on clip,
chapter, overlay, file, clip-mockup …) also takes the lineageId, and resolves an
id from a Commit to the same Video in the current Draft, with a one-line
note on stderr naming the id it used. A Standalone Video's id never changes.

Every Video has a Video Format (the 'format' field): one of 'landscape' (a
horizontal, long-form video — the default) or 'short' (a vertical, short-form
video, the kind posted to YouTube Shorts / TikTok / etc.). Format distinguishes
a Short from a Landscape video, and is a SEPARATE axis from Standalone (a
Standalone video may be either format; every Short is standalone).

This command exposes ONLY Standalone Videos for 'list' (the complete set, not
the UI's recent-5). 'get', 'tree' and 'transcript' accept ANY video id
(standalone or lesson-bound).

Archived Videos are soft-deleted (hidden from active views); 'archive' is the
verb that soft-deletes one and 'unarchive' brings one back. Only Standalone Videos have a real viewable archive
— pass --archived to 'list' to see them. A lesson-bound Video can be archived
too, it just drops out of its Lesson with nowhere listing it afterwards.

Verbs:
  list                 every Standalone Video (active by default; --archived for the archive)
  get <id...>          a Video plus its Chapters and clipCount — no Clips (variadic; NDJSON when >1 id)
  tree <id>            slim skeleton: video -> clip ids + chapters (--full adds clip text)
  transcript <id>      the ordered text projection (Clips + Chapters as prose)
  chapters <id>        each Chapter's start time in the exported video (as YouTube / course.json get them)
  create --name <n>    create a Video (--lesson <id> | --pitch <id> | neither=standalone; --format for standalone) (WRITE)
  move <id>            re-home a Video to a lesson/pitch (--lesson | --pitch) (WRITE)
  update <id>          patch a Video's name / body / SEO description / Setup Instructions / format /
                       free flag (WRITE)
  archive <id>         soft-delete a Video (WRITE)
  unarchive <id>       restore an archived Video to where it was (WRITE)
  clear-animatic <id>  Clear Animatic: archive every active Clip Mockup of a filmed Video (WRITE)
  export <id>          export the Video, as its Export button does, and wait for the Exported
                       Video's path (--no-wait, --timeout <s>; local-only)
  agent-sessions set|get|clear <id>
                       the Claude Code session(s) on screen in the Video (Agent Sessions; set/clear WRITE)

Worked example (find a video, then read it):
  cvm video list | jq -r '.id'                     # map name -> id
  cvm video get <id> | jq '.clipCount'             # how many clips
  cvm video tree <id>                              # skeleton overview
  cvm video transcript <id> | jq -r '.transcript'  # the prose transcript`;

export const LIST_HELP = `List the COMPLETE set of Standalone Videos (lessonId = NULL, pitch-bound or not).

Active videos only by default, ordered by most-recently-updated. Each row is the
full video plus its non-archived Clips, so an agent can map name -> id in one
call. Output is NDJSON (one compact JSON object per line); an empty set prints
nothing and exits 0.

Key fields:
  id         the stable video id (use with get/tree/transcript)
  name       uniform display label every noun's 'list' carries (mirrors 'title'),
             so you never have to guess the label field
  title      the video's name within its lesson (its display/file name)
  pitchId    set when a Pitch packages this standalone video; else null
  format     the Video Format: 'landscape' (long-form, default) or 'short'
  archived   soft-delete flag (always false here unless --archived)
  clips[]    the video's clips in timeline order (order, text, source times)
  oldScript  the read-only OLD SCRIPT, present only when there is one

Flags:
  --archived        include the ARCHIVE instead: only soft-deleted Standalone
                    Videos (getArchivedStandaloneVideos). Standalone Videos are
                    the only videos with a viewable archive.
  --format <f>      filter to a single Video Format: 'landscape' or 'short'.
                    Combines with --archived (filters the archive too).

Examples:
  cvm video list
  cvm video list --archived
  cvm video list --format short
  cvm video list | jq -r '"\\(.id)\\t\\(.title)"'`;

export const GET_HELP = `Get one or more Videos by id (variadic): the video row, its Chapters, and a
little parent context. NO Clips.

Accepts ANY video id — standalone OR lesson-bound. Returns the video row, its
non-archived Chapters, a clipCount, and its Lesson / Section / Draft or Commit
when lesson-bound.

Clips are deliberately left out: on a filmed Video they run to hundreds of KB
(overlays, words, search vectors) and drown the row. To read them:
  cvm clip list --video <id>     the Video's Clips in timeline order (NDJSON)
  cvm video transcript <id>      the spoken text, Clips and Chapters interleaved
  cvm video chapters <id>        each Chapter's start time in the exported video
  cvm video tree <id>            the Clip/Chapter skeleton, ids only

Output:
  - exactly one id, found    -> one pretty JSON object, exit 0
  - exactly one id, missing  -> {"_tag":"NotFoundError","entity":"video",...} on
                                stderr, exit 2
  - multiple ids             -> NDJSON of the FOUND videos on stdout; any missing
                                ids are reported on stderr and the exit code is 2
                                (stdout stays pure data)

The owning course's free-text 'memory' field is STRIPPED from the parent
context by default (it can run to 1000+ chars and is rarely what a video
command's caller wants) — pass --full to keep it, or read it
directly with 'cvm course get <courseId>'.

Selected fields:
  id, title, lessonId, pitchId, archived
  free       true for a FREE VIDEO: released free, on YouTube and the AI Hero
             site, while the rest of its Course is paid (set with
             'video update --free on|off'). Only a flag.
  clipCount  number of non-archived Clips (the Clips themselves: 'cvm clip list')
  chapters[] { id, order, name } — named YouTube-style dividers
  setupInstructions  the SETUP INSTRUCTIONS: the Markdown checklist of things
             to do before filming, or null. Internal: never in course.json.
  oldScript  the OLD SCRIPT: the Video's Script from before Setup
             Instructions, kept read-only. Present only when there is one;
             nothing writes it.

Examples:
  cvm video get <id>
  cvm video get <id1> <id2> <id3>
  cvm video get <id> | jq '{title, clipCount}'`;

export const TREE_HELP = `Print the SKELETON of a Video: its Clips and Chapters as a shallow tree.

The default output is SLIM: it shows the structure, not the content. Use this
to see a video's shape at a glance, then 'video get' / 'cvm clip get <id>' to
pull detail. A Video's natural children are its non-archived Clips and
Chapters, interleaved in timeline order (array order IS timeline order):
  video    { id, kind:"video", name, clipCount, chapterCount, children }
  clip     { id, kind:"clip" }            NO text: a Clip's text is transcript,
                                          not structure
  chapter  { id, kind:"chapter", name }   name = the chapter heading

--full   The old, larger shape: each clip node has name = its full clip text,
         and the video node has no counts. To read the words, prefer
         'video transcript <id>'.

Depth:
  --depth N      expand N levels (default 1 = video + its direct clips/chapters)
  --depth all    expand the full subtree
Clips and Chapters are leaves, so a Video's tree is fully expanded at depth 1.

NOTE ON FLAG ORDER
  Options must come BEFORE the positional id (e.g. 'tree --depth all <id>', NOT
  'tree <id> --depth all') — a flag placed after the id is rejected (exit 3).

Examples:
  cvm video tree <id>
  cvm video tree --depth all <id>
  cvm video tree <id> | jq '.children[] | select(.kind=="chapter") | .name'
  cvm video tree --full <id>`;

export const TRANSCRIPT_HELP = `Render a Video's TRANSCRIPT — its ordered text projection.

The Transcript interleaves the Video's Clips and Chapters in timeline order and
renders each Chapter as a '## <name>' heading between paragraphs of clip text
(the same projection shipped as {video}.transcript.md at Publish). This is the
unit of comparison for changelog diffs.

Accepts a SINGLE video id (standalone or lesson-bound). Missing id ->
NotFoundError on stderr, exit 2.

Output is one JSON object:
  { id, title, lessonId, transcript, wordCount, items }
where 'transcript' is the rendered prose string and 'items' is the structured
sequence of { type:"section", name } / { type:"clip", text } entries.

The Transcript is FILMED WORDS ONLY: Clip Mockups are left out by default.

  --with-clip-mockups  Read the planned Video in one call. Each active Clip
                       Mockup's line joins 'items' in its timeline place as
                       { type:"clipMockup", line }, and joins the prose
                       'transcript' (and 'wordCount') in that place, unmarked.
                       Clips and Chapters are unchanged. Flags go before the id.

Examples:
  cvm video transcript <id>
  cvm video transcript <id> | jq -r '.transcript'
  cvm video transcript <id> | jq '.wordCount'
  cvm video transcript --with-clip-mockups <id> | jq -r '.transcript'`;

export const CREATE_HELP = `Create a Video. Requires --name <n> (the video's name / title).

Choose the parent with a flag (they are mutually exclusive):
  --lesson <id>   create the video inside that Lesson.
  --pitch <id>    create the video packaged by that Pitch (a Standalone video).
  (neither)       create a free Standalone video (no lesson, no pitch).
  --format <f>    the Video Format ('landscape' or 'short') for the new video.
                  Standalone/pitch videos only; a Short is always standalone, so
                  combining --format with --lesson is invalid input (exit 3).
                  Defaults to 'landscape'.

--name is ALWAYS required, including under --pitch. Passing both --lesson and
--pitch is invalid input (exit 3). An unknown --lesson / --pitch id is a
not-found (exit 2). A --name that collides with an existing video in the same
lesson is invalid input (exit 3). Echoes the created video row.

Examples:
  cvm video create --name "Intro"
  cvm video create --branch rework --name "01-setup" --lesson les_abc
  cvm video create --name "My Pitch Cut" --pitch pit_123
  cvm video create --name "Quick tip" --format short`;

export const MOVE_HELP = `Re-home an existing Video to a Lesson or a Pitch. Requires EXACTLY ONE of
--lesson <id> / --pitch <id> (passing both, or neither, is invalid input,
exit 3).

"move" enforces the single-parent invariant: moving to a lesson clears any pitch
association, and moving to a pitch clears any lesson association — a Video always
ends up with exactly one parent. An unknown video / lesson / pitch id is a
not-found (exit 2). Moving into a lesson where the video's name is already taken
is invalid input (exit 3). Flags must come BEFORE the <id>. Echoes the moved row.

Examples:
  cvm video move --branch rework --lesson les_abc vid_123
  cvm video move --branch rework --pitch pit_123 vid_123`;

export const UPDATE_HELP = `Patch a Video by id. A PARTIAL update: pass only the fields you want to change,
and only those columns are written (unset flags are left untouched). At least one
of --name / --body / --body-file / --description / --setup-instructions /
--setup-instructions-file / --format / --free is required (an update with none is
invalid input, exit 3).

Fields:
  --name <n>          the Video's 'name' (its 'title' column). For lesson-bound
                      videos the new name must be unique within the lesson (a
                      collision is invalid input, exit 3). Must be non-empty.
  --body <md>         the Video's markdown BODY (the 'body' column) as inline
                      text. Mutually exclusive with --body-file.
  --body-file <path>  read the markdown BODY from a file; '-' reads STDIN.
                      Mutually exclusive with --body. An unreadable path is
                      invalid input (exit 3).
  --description <s>   the Video's SEO DESCRIPTION (the 'video_description'
                      column) as inline text.
  --setup-instructions <md>
                      the Video's SETUP INSTRUCTIONS: a Markdown checklist of
                      things to do before filming, as inline text. Internal:
                      never in course.json. "" clears them. Mutually exclusive
                      with --setup-instructions-file.
  --setup-instructions-file <p>
                      read the SETUP INSTRUCTIONS from a file; '-' reads STDIN.
                      Mutually exclusive with --setup-instructions. An
                      unreadable path is invalid input (exit 3).
  --format <f>        the Video Format: 'landscape' or 'short'. IMPORTANT:
                      setting a format calls updateVideoFormat, which ALSO NULLs
                      the video's lessonId (re-homing it to standalone) — this is
                      existing app behavior, since a Short is always standalone.
                      Each Clip's Footage Layers are carried into the new frame
                      in the same write: the Placement by fractions of the
                      frame, the Source Crop narrowed about its centre to the
                      box's new aspect (never stretched), as 'short create'
                      does. Scene Layers are unchanged. Refused without a Draft.
  --free on|off       make the Video a FREE VIDEO ('on') or not ('off'): one
                      released free, on YouTube and the AI Hero site, while the
                      rest of its Course is paid. Only a flag: nothing is
                      published, uploaded or synced differently. A field of the
                      Course tree, so it is written on a Branch and Commit,
                      Merge, Tree Diff and Duplicate Course carry it. The
                      Course page shows the Course's free share once any Video
                      is free. 'video get' prints it as 'free'. Any other
                      value is invalid input (exit 3).
  --expected-rev <n>  the Rev you last read: the 'rev' every get and every
                      write prints. The write lands only while the row is
                      still at that Rev. If anything saved it since (the app,
                      another agent), it is a Stale Write: exit 8, _tag
                      StaleWriteError with its currentRev, nothing written.
                      Read it again and redo the edit. Without the flag the
                      write is unchecked, and still bumps the Rev.
                      Several fields land together or not at all: the Rev
                      is checked once, and each field counts as one save,
                      so the printed 'rev' goes up by one per field.

Body and SEO description are the DB-owned fields the AI Hero auto-link publishes.
Passing an empty string ("") stores an empty value (it does not clear to null).
An unknown id is a not-found (exit 2). Flags must come BEFORE the <id>. Echoes
the updated video row, its new 'rev' included. An update bumps the Video's Rev;
move, archive and unarchive leave it alone.

Examples:
  cvm video update --branch rework --name "02-refactor" vid_123
  cvm video update --branch rework --description "Learn to refactor a reducer" vid_123
  cvm video update --branch rework --body "# Intro\\n\\nWelcome…" vid_123
  cvm video update --branch rework --body-file ./notes.md vid_123
  some-tool | cvm video update --body-file - vid_123
  cvm video update --branch rework --name "03-final" --description "The finished cut" vid_123
  cvm video update --branch rework --format short vid_123   # re-homes to standalone, moves Footage Layers
  cvm video update --branch rework --setup-instructions "- [ ] Close Slack" vid_123
  cvm video update --branch rework --free on vid_123        # a Free Video
  cvm video update --branch rework --expected-rev 7 --setup-instructions-file ./setup.md vid_123`;

export const ARCHIVE_HELP = `Archive a Video by id — the soft delete. The row stays in the database with
'archived' flipped to true; nothing is destroyed, and its Clips and Chapters
stay attached to it.

Works on ANY Video:
  Standalone      drops out of 'video list' and appears in 'video list
                  --archived', which is the only real viewable archive here.
                  (A Standalone Video packaged by a Pitch is listed by neither —
                  'list' covers pitch-free Standalone Videos — but it is still
                  readable by id.)
  Lesson-bound    drops out of its Lesson (and out of 'lesson tree' /
                  'lesson get'). It must be in the DRAFT: archiving a Video
                  in a Commit is refused with NotDraftError (exit 3), same as every other
                  structural write.

'video unarchive' undoes it. An archived
Video is still addressable: 'video get <id>' returns it with archived:true,
which is why re-archiving one is invalid input (exit 3) rather than a not-found.
An unknown id is a not-found (exit 2). Echoes the archived row.

Examples:
  cvm video archive --branch rework vid_123
  cvm video list --archived | jq -r '.id'   # what is in the archive now`;

export const UNARCHIVE_HELP = `Unarchive a Video by id — the undo of 'archive'. Flips 'archived' back to
false; its Clips and Chapters come back with it.

The Video goes back where it was:
  Standalone      back in 'video list' (still on its Pitch, if it had one).
  Lesson-bound    back in its Lesson. If a live Video in that Lesson has taken
                  its name meanwhile, refused (exit 3) — rename one first. If
                  the Lesson or its Section has itself been archived, there is
                  nowhere live to go back to, so the Video comes back as a
                  Standalone Video instead; 'video move --lesson' re-homes it.
                  It must be in the DRAFT (NotDraftError, exit 3), as
                  for 'archive'.

Unarchiving a Video that is not archived is invalid input (exit 3); an unknown
id is a not-found (exit 2). Echoes the restored row — check 'lessonId' to see
where it landed.

Examples:
  cvm video list --archived | jq -r '.id'
  cvm video unarchive --branch rework vid_123`;
