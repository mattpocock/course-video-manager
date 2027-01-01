/**
 * Long-form --help text for the `cvm lesson` verbs, split out of lesson.ts
 * to keep that command module under the repo's per-file token budget. These
 * are domain-teaching prose strings consumed only by Command.withDescription.
 */
export const LESSON_HELP = `lesson — a Lesson: the leaf authoring unit inside a Section of a Course's Draft or a Commit.

WHAT IT IS
  A Lesson belongs to one Section (sectionId) and contains Videos. Each Video is
  an ordered sequence of Clips. A lesson id already says which tree it is in:
  the Draft and every Commit own their own lesson rows (a Commit copies the
  Draft), so there is no --commit flag here — address the lesson you want by
  its id.

KEY FIELDS
  authoringStatus  Where a lesson sits in the authoring workflow: "todo"
                   (default for newly created lessons) or "done" (marked ready
                   in the UI).
  description      Free-text description of the lesson. Never null — an absent
                   description is the empty string, so clearing one means
                   writing "".
  path             The lesson's slug/segment (often number-prefixed, e.g.
                   "01-intro"). Unique per section among non-archived lessons.
  title            Human-readable lesson title (may be empty; untitled lesson).
  optional         true for an Optional Lesson: a learner may skip it and still
                   finish the Course (a Section's FAQ, say). Default false
                   (required). Published as "optional": true in course.json,
                   and only when true. Set with 'update --optional'.
  order            Sort position within the section (lower sorts first).
  priority         Lesson Priority: 1, 2 or 3 (lower is more important).
                   A Lesson with Learning Goals takes its most important
                   goal's priority; only a Lesson with none has its own,
                   hand-set one (default 2), set with 'update --priority'.
  priorityFromGoals
                   true when its Learning Goals set its priority, which is
                   then read-only.
  sectionId        Parent Section id.

ARCHIVED
  Archived lessons are hidden: 'get', 'tree', 'update' and 'move' treat them
  as absent, and 'list' leaves them out unless you pass --archived. 'archive'
  hides a lesson and 'unarchive' brings it back (see their --help).

VERBS
  list --section <id> [--archived]
                        All active (or, with --archived, archived) lessons in
                        a Section (NDJSON, identity-rich).
  get <id...>           One or more lessons with their Section/Draft/Course
                        hierarchy. Variadic: many ids => NDJSON.
  tree <id> [--depth N] Skeleton tree lesson -> videos -> clips.
  create --section <id> --title <t> [--before|--after <lessonId>]
                        Create a lesson in a Section (WRITE).
  update <id> [--title <t>] [--description <d>] [--authoring-status todo|done]
         [--priority 1|2|3] [--optional true|false]
                        Rename a lesson, rewrite its description, set its
                        authoring status, its priority and/or whether it is
                        optional (WRITE; slug unchanged).
  move <id> [--section <id>] [--before|--after <lessonId>]
                        Reorder within a section, or re-home to another (WRITE).
  archive <id>          Hide the lesson (WRITE; 'unarchive' undoes it).
  unarchive <id>        Put an archived lesson back in its Section (WRITE).
  search <id> <query>   Substring search down this lesson's subtree
                        (--type lesson|video).

WRITES honour correctness: reordering or moving a lesson renumbers path prefixes.
Writes only ever target the Draft.

IDS. A Lesson's 'id' differs in the Draft and every Commit (each Commit copies the
Draft with fresh ids; the Draft keeps its own); its 'lineageId' never does. STORE THE lineageId. Every
verb that takes a Lesson id also takes the lineageId, and resolves an id from a
Commit to the same Lesson in the current Draft, with a one-line note on
stderr naming the id it used. An id whose Lesson has no copy in the Draft is a
not-found (exit 2) naming its latest copy.

EXAMPLES
  cvm lesson list --section sec_123
  cvm lesson get les_abc
  cvm lesson get les_abc les_def
  cvm lesson tree --depth all les_abc
  cvm lesson tree les_abc | jq '.children[].id'   # video ids, then: cvm video get <id>`;

export const LIST_HELP = `List every ACTIVE lesson in a Section (the complete set, not a UI-bounded slice).

Requires --section <id>. Output is NDJSON, one compact lesson object per line,
ordered by the lesson's 'order'. Each line is identity-rich (id, name, title,
path, sectionId) plus authoringStatus so an agent can map a name to an id
and judge todo-vs-done in one call. 'name' is the uniform display label every
noun's 'list' carries (for a lesson it is the title, falling back to path when
the title is empty), so you never have to guess the label field. Archived lessons
are left out; pass --archived to list ONLY the archived ones instead (the ids
'unarchive' takes). Empty section => no output, exit 0.

Example:
  cvm lesson list --section sec_123
  cvm lesson list --section sec_123 --archived
  cvm lesson list --section sec_123 | jq -c '{id, title, authoringStatus}'`;

export const GET_HELP = `Fetch one or more Lessons by id, each with its parent hierarchy
(Section -> Draft or Commit -> Repo).

'get' is ID-only and variadic. One id => a single pretty-printed JSON object.
Multiple ids => NDJSON of the found lessons. A missing id renders a NotFoundError
on STDERR and exits 2 (for multiple ids, found lessons are still emitted to
STDOUT first, then the missing ids are reported on STDERR). STDOUT stays pure.

The Repo's free-text 'memory' field is STRIPPED from that parent hierarchy by
default (it can run to 1000+ chars and is rarely what a lesson command's
caller wants) — pass --full to keep it, or read it directly with
'cvm course get <courseId>'.

See authoringStatus field meaning in 'cvm lesson --help'.

Examples:
  cvm lesson get les_abc
  cvm lesson get les_abc les_def les_ghi
  cvm lesson get les_abc | jq '{id, title, section: .section.path}'`;

export const TREE_HELP = `Print a SKELETON tree for a Lesson: lesson -> videos -> clips.

Each node is {id, kind, title|path, children} only — no full entity fields. Use
'get' once you have the id you want. 'kind' is one of "lesson", "video", "clip".

DEPTH
  --depth N    Expand N levels below the lesson. Default 1 = the lesson plus its
               direct Videos (no clips). --depth 2 (or more) adds each Video's
               Clips. The lesson tree is at most 2 levels deep.
  --depth all  Expand the full subtree (equivalent to depth 2 here).

A missing lesson id renders NotFoundError on STDERR and exits 2.

NOTE ON FLAG ORDER
  Options must come BEFORE the positional id (e.g. 'tree --depth all <id>', NOT
  'tree <id> --depth all') — a flag placed after the id is rejected (exit 3).

Examples:
  cvm lesson tree les_abc
  cvm lesson tree --depth all les_abc
  cvm lesson tree --depth all les_abc | jq '.children[].children[].id'   # clip ids`;

export const CREATE_HELP = `Create a lesson inside a Section. Requires --section <id> and --title <t>.

The lesson's 'path' (slug) is derived from the title.

Flags:
  --section <id>       (required) the Section to create the lesson in.
  --title <text>       (required) the lesson title (also slugified into 'path').
  --before <lessonId>  place immediately before that lesson (of --section).
  --after  <lessonId>  place immediately after that lesson.
                       (omit both to append to the end of the section.)

--before/--after are mutually exclusive; an anchor that is not a lesson of
--section is a not-found (exit 2). A title whose slug collides with an existing
lesson in the section is invalid input (exit 3). Echoes the created lesson row
as one pretty JSON object.

Examples:
  cvm lesson create --branch rework --section sec_123 --title "Intro to Effect"
  cvm lesson create --branch rework --section sec_123 --title "Setup" --before les_abc`;

export const UPDATE_HELP = `Update a lesson by id. Change its display TITLE, its DESCRIPTION, its
AUTHORING STATUS, its PRIORITY and/or whether it is OPTIONAL.

Flags (pass at least one — an update with none is invalid input, exit 3):
  --title <text>              new display title. The lesson's 'path' (its slug)
                              is deliberately left untouched, so renaming never
                              moves a URL. An empty title is invalid (exit 3).
  --description <text>        replace the lesson's free-text description. The
                              column is NOT NULL, so an empty description is
                              "" rather than null — and that makes
                              '--description ""' the way to CLEAR a stale
                              description. Unlike --title, an empty (or
                              whitespace-only) value is deliberately LEGAL here.
  --authoring-status <state>  set where the lesson sits in the authoring
                              workflow: "todo" (still needs work — the default
                              for newly created lessons) or "done" (marked
                              ready). Any other value is invalid input (exit 3).
  --priority <n>              set the Lesson Priority: 1, 2 (the default for
                              new lessons) or 3; lower is more important. It
                              is what the Placeholder Floor reads at publish.
                              Any other value is invalid input (exit 3), and
                              so is --priority on a Lesson with Learning
                              Goals: it takes its most important goal's
                              priority, so change a goal's instead.
  --optional <true|false>     "true" makes it an Optional Lesson: a learner may
                              skip it and still finish the Course. "false"
                              makes it required again (the default for new
                              lessons). Publish writes "optional": true on its
                              course.json node, and nothing for a required
                              lesson. Any other value is invalid input (exit 3).
  --expected-rev <n>          the Rev you last read: the 'rev' every get
                              and every write prints. The write lands only
                              while the row is still at that Rev. If anything
                              saved it since (the app, another agent), it is a
                              Stale Write: exit 8, _tag StaleWriteError with
                              its currentRev, nothing written. Read it again
                              and redo the edit. Without the flag the write is
                              unchecked, and still bumps the Rev.

This is a partial patch: only the flags you pass are changed; the rest are left
as-is. Editing a lesson in a Commit is refused (exit 3);
edits go to the Draft.

Echoes the updated lesson with its Section/Draft/Course hierarchy (as 'get'),
its new 'rev' included. An update bumps the Lesson's Rev; move, archive and
unarchive leave it alone.

Examples:
  cvm lesson update --branch rework les_abc --title "A clearer title"
  cvm lesson update --branch rework les_abc --description "What this lesson actually covers"
  cvm lesson update --branch rework les_abc --description ""          # clear a stale description
  cvm lesson update --branch rework les_abc --authoring-status done
  cvm lesson update --branch rework les_abc --authoring-status todo
  cvm lesson update --branch rework les_abc --title "Setup" --authoring-status todo
  cvm lesson update --branch rework --priority 3 les_abc
  cvm lesson update --branch rework --optional true les_abc           # an Optional Lesson
  cvm lesson update --branch rework --expected-rev 4 --title "Setup" les_abc`;

export const ARCHIVE_HELP = `WRITE. Archive a lesson — the only way to delete one.

Sets archived = true. The lesson drops out of this CLI's normal views: it stops
appearing in 'list' (see 'list --archived') and 'tree', 'get' returns
not-found, and 'update'/'move'/'archive' can no longer address it. Editing a
Commit is refused (exit 3); archiving only ever targets
the Draft. Echoes the archived lesson (shaped like 'get', with archived: true)
one last time — the lesson's own Section/Draft/Course hierarchy included,
since 'archive' does not re-fetch after the write.

Undo it with 'cvm lesson unarchive <id>' (the UI's Archived Lessons page does
the same).

EXAMPLES
  cvm lesson archive --branch rework les_abc
  cvm lesson list --section sec_123 | jq -r 'select(.title=="Scratch") | .id' \\
    | xargs -n1 cvm lesson archive`;

export const UNARCHIVE_HELP = `WRITE. Unarchive a lesson by id — the undo of 'archive'.

Sets archived back to false. The lesson returns to its Section with its
Videos, as it was:
  position   its original slot, when no live lesson has taken that order
             since; otherwise the END of the Section ('move' repositions it).
  Draft      only the DRAFT's lesson changes, and the Draft is marked as
             having changes, exactly as 'archive' does. A Commit's lesson is
             refused (exit 3).

Refused (exit 3) when the lesson is not archived, when its Section has been
archived (there is nowhere to go back to), or when a live lesson in the
Section has taken its title meanwhile (rename one first). An unknown id is a
not-found (exit 2). Echoes the restored lesson, shaped like 'get'.

EXAMPLES
  cvm lesson list --section sec_123 --archived | jq -r '.id'
  cvm lesson unarchive --branch rework les_abc`;

export const MOVE_HELP = `Reposition a lesson: reorder it within its Section, or re-home it to another.

  cvm lesson move --branch rework <id> [--section <id>] [--before|--after <lessonId>]

  --section <id>       destination Section (omit to reorder within the lesson's
                       current section).
  --before <lessonId>  place immediately before that lesson.
  --after  <lessonId>  place immediately after that lesson.
                       (omit both anchors to append to the end of the section.)

--before/--after are mutually exclusive. Within-section, the anchor must be a
sibling; cross-section, it must live in the destination section — otherwise
not-found (exit 2). Editing a Commit is refused (exit 3).

CORRECTNESS: moving/reordering a lesson renumbers path prefixes to keep derived
paths correct.

Echoes the moved lesson with its Section/Draft/Course hierarchy (as 'get').

Examples:
  cvm lesson move --branch rework les_abc --before les_def          # reorder within section
  cvm lesson move --branch rework les_abc --after les_def           # reorder within section
  cvm lesson move --branch rework les_abc --section sec_9            # append to another section
  cvm lesson move --branch rework les_abc --section sec_9 --before les_ghi`;
