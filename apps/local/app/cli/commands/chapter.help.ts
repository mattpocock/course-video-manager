/**
 * Long-form --help text for the `cvm chapter` verbs, split out of chapter.ts to
 * keep that command module under the repo's per-file token budget. These are
 * domain-teaching prose strings consumed only by Command.withDescription.
 */
export const HELP = `chapter — a named divider grouping a Video's Clips and the Clip Mockups planned for it.

A Chapter is a titled marker within a Video that groups the Clips filmed under
it and the Clip Mockups planned for it (it maps 1:1 to a YouTube chapter). A
Clip Mockup is a placeholder for a Clip to be filmed, and its Chapter is the
Chapter above it, as a Clip's is. Clips, Clip Mockups and Chapters share ONE
fractional 'order' space — interleaving the Clips and Chapters in timeline
order is exactly what forms the Video's Transcript, where each Chapter renders as a '## <title>'
header. Chapters are children of a Video, addressed by id only; there is no
version scoping and archived chapters are always hidden (no --archived flag, no
restore verb; UNLIKE 'clip delete',
which supports --archived viewing and 'clip restore').

A Chapter is also how a Video is planned: each Chapter serves one or more
Learning Goals of its Course (the Course of its Video's Lesson). A goal in no
Lesson, or in another Lesson than the Video's, is linked with a warning (the
Chapter Goal Flag). A Chapter of an unfilmed Video (no active Clips) that serves
none raises a Chapter Warning, and a Learning Goal no Chapter in its Section
serves raises a Learning Goal Warning; 'cvm section lint' reports all three.
None of them blocks a Publish.

Verbs:
  chapter list --video <videoId>          every active chapter on a Video (NDJSON)
  chapter get <id...>                      fetch one or more chapters by id (variadic)
  chapter add --video <id> --title <t>     add a chapter (append by default, or
              [--before | --after <id>]    place relative to a clip/chapter id)
  chapter update <id> --title <t>          rename a chapter (a save: carries
              [--expected-rev <n>]         and bumps its Rev)
  chapter move <id> --before/--after <id>  reposition within the timeline
  chapter delete <id>                       archive the chapter (soft delete; no restore)
  chapter link-goal --learning-goal <id>   the Chapter serves these Learning Goals
              <chapterId>                  (repeat the flag for several)
  chapter unlink-goal --learning-goal <id> it stops serving them
              <chapterId>

All writes are immediate — no confirmation, no dry-run (agent-facing tool). Like
every clip/chapter write they need the Video to be in the Draft.`;

export const LIST_HELP = `List every active (non-archived) Chapter on a Video, in timeline order.

Requires --video <videoId>. Output is NDJSON — one compact chapter object per
line; a Video with no chapters prints nothing and exits 0. An unknown video id
is a not-found (exit 2).

Each line carries the chapter row: id, videoId, name (its title), order,
rev, createdAt, and learningGoalIds (the active Learning Goals it serves).

Examples:
  cvm chapter list --video vid_123
  cvm chapter list --video vid_123 | jq -r '.name'`;

export const GET_HELP = `Fetch one or more Chapters by id. Variadic: 'chapter get <id> [<id> ...]'.

Output contract (same as 'clip get'):
  - one id, found     -> a single pretty-printed JSON object (exit 0)
  - one id, missing   -> NotFoundError on stderr, exit 2
  - many ids          -> NDJSON of the FOUND chapters on stdout; any missing ids
                         are reported on stderr and the process exits 2

Archived chapters are treated as deleted and are never returned. Args are ids
ONLY — find them with 'chapter list --video <id>'.

Examples:
  cvm chapter get chap_abc
  cvm chapter get chap_abc chap_def`;

export const ADD_HELP = `Add a Chapter to a Video's timeline.

Requires --video <id> and --title <t>. Optionally one of --before / --after
<id> to place it against another item on the SAME video; because clips and
chapters share one order space, the anchor may be a Clip OR a Chapter id
(so 'chapter add --after <clipId>' opens a chapter right after a given clip).
With neither flag the chapter is appended to the END of the timeline.

Echoes the created chapter row. An unknown --video is a not-found (exit 2);
passing both --before and --after is invalid input (exit 3). Immediate, no
confirmation (agent-facing tool); needs the Video to be in the Draft.

Examples:
  cvm chapter add --branch rework --video vid_123 --title "Introduction"
  cvm chapter add --branch rework --video vid_123 --title "Setup" --after clip_abc
  cvm chapter add --branch rework --video vid_123 --title "Wrap up" --before chap_def`;

export const UPDATE_HELP = `Rename a Chapter. Requires --title <t> (the new title).

  --title <t>              the new title.
  --expected-rev <n>       the Rev you last read: the 'rev' every list, get, add
                           and update prints. The rename lands only while the
                           Chapter is still at that Rev. If anything saved it
                           since (the app, another agent), it is a Stale Write:
                           exit 8, _tag StaleWriteError with its currentRev,
                           nothing written. Read it again and redo the edit.
                           Without the flag the write is unchecked, and still
                           bumps the Rev.

Echoes the updated Chapter row, its new 'rev' included; move and delete leave
the Rev alone. An unknown or archived id is a not-found (exit 2). Immediate, no
confirmation (agent-facing tool); needs the Video to be in the Draft. Flags
must come BEFORE the <id> (a flag after it exits 3).

Examples:
  cvm chapter update --branch rework --title "Getting started" chap_abc
  cvm chapter update --branch rework --expected-rev 2 --title "Getting started" chap_abc`;

export const MOVE_HELP = `Reposition a Chapter within its Video's timeline.

Requires exactly one of --before / --after <id>, where <id> is another item on
the SAME video (a Clip OR a Chapter, since they share one order space). Jumps
straight to the position in one call. The Clip Mockups straight under the
Chapter move with it, and it lands past any Clip Mockups that follow the
--after item, so no Clip Mockup changes Chapter. An unknown anchor, or a chapter that does
not exist / is archived, is a not-found (exit 2); passing both flags or neither
is invalid input (exit 3). Needs the Video to be in the Draft.

Examples:
  cvm chapter move --branch rework chap_abc --before chap_def
  cvm chapter move --branch rework chap_abc --after clip_ghi`;

export const DELETE_HELP = `Archive (soft-delete) a Chapter.

Sets 'archived: true'. Archived chapters are ALWAYS filtered out (no --archived
flag, no 'chapter get' access, no restore) (UNLIKE 'clip delete', which supports --archived viewing and
'clip restore'). Immediate, no confirmation (agent-facing tool); needs the
Video to be in the Draft. Echoes the archived row.

Its Clips and Clip Mockups are never archived with it, nor moved: they stay
where they are, now under the Chapter above (or none, above the first).

Example:
  cvm chapter delete --branch rework chap_abc`;

export const LINK_GOAL_HELP = `Make a Chapter serve one or more Learning Goals.

  --learning-goal <id>     a Learning Goal of the Chapter's Course. Repeat the
                           flag for several; at least one.

Every Chapter of an unfilmed Video should serve at least one Learning Goal (see
'cvm section lint'). A goal already linked is left alone, so linking twice is
not an error. Echoes the Chapter with its learningGoalIds.

A goal in no Lesson, or in another Lesson than the Chapter's Video, is linked
anyway, with one 'warning:' line per goal on STDERR (the Chapter Goal Flag).
The exit code stays 0.

Refusals, with nothing linked:
  - a goal of another Course, or any goal for a Chapter of a Video in no
    Course: ChapterLearningGoalCrossCourseError, exit 3
  - an archived goal: LearningGoalArchivedError, exit 3
  - an unknown goal, or an unknown or archived Chapter: exit 2
A link is not a save, so it takes no --expected-rev and leaves the Rev alone.
Needs the Video to be in the Draft. Flags come BEFORE the <chapterId>.

Examples:
  cvm chapter link-goal --branch rework --learning-goal lg_abc chap_123
  cvm chapter link-goal --branch rework --learning-goal lg_abc --learning-goal lg_def chap_123`;

export const UNLINK_GOAL_HELP = `Make a Chapter stop serving one or more Learning Goals.

  --learning-goal <id>     a Learning Goal to unlink. Repeat the flag for
                           several; at least one.

A goal the Chapter doesn't serve is ignored, so unlinking twice is not an
error. Echoes the Chapter with its learningGoalIds. An unknown or archived
Chapter is a not-found (exit 2). Needs the Video to be in the Draft.

Example:
  cvm chapter unlink-goal --branch rework --learning-goal lg_abc chap_123`;
