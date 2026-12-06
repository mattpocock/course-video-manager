/**
 * Long-form --help text for the `cvm learning-goal` verbs, split out of
 * learning-goal.ts to keep that command module under the repo's per-file
 * token budget. These are domain-teaching prose strings consumed only by
 * Command.withDescription.
 */
export const HELP = `Learning Goal — the pre-Beat planning artifact for a Section.

A Learning Goal states one thing a learner should come away knowing, authored
BEFORE lessons/videos/Beats exist for the Section. It is the first step of the
authoring flow: Learning Goals -> scaffold Lessons/Videos/Beats -> Script ->
recording -> article. Learning Goals belong to a Section (not a Lesson/Video)
and carry a title, a free-text description, and a triage priority (same
convention as Lesson/Pitch: integer, lower sorts first, default 2).

Read-mostly in the UI: the Section card shows Learning Goals in a closed-by-
default collapsible, and they are NOT editable there (see 'cvm --help' —
'learning-goal' is one of the write-capable nouns). The cvm CLI is the primary
editing surface: create/update/move/delete, in addition to list/get.

Every Beat is expected to serve at least one Learning Goal of its Section: a
Section that has any Learning Goals surfaces a warning in the UI for a
Learning Goal no Beat yet serves (empty 'beatIds' below), and for a Beat that
serves none. Attach a Beat to a Learning Goal from the Beat side — see
'cvm beat --help', 'update --learning-goal'. The one exception is
'update --unlink-beat', a targeted single-link removal for cleaning up a
stale id left by a Beat that has already been deleted.

A Learning Goal Dependency says one Learning Goal must be learned before
another: the dependent depends on its prerequisite. Dependencies may cross
Sections, and no chain of them may loop. They are the arrows of the Planning
Diagram, so edit them here with 'depend'/'undepend' rather than keeping a
file of them. An archived (deleted) Learning Goal's dependencies are kept but
don't count anywhere until it is restored. 'cvm course graph' prints them all.

Output fields: id, sectionId, title, description, priority, order (sort key
within the Section), beatIds (the ACTIVE Beats currently serving this goal —
a deleted Beat's id never lingers here; read-only here apart from
'update --unlink-beat'), archived, createdAt. 'get' adds dependencies (the
ids of the live goals this one depends on).

Verbs (flags come BEFORE the positional <id> — a flag after it exits 3):
  list   --section <id>            A Section's Learning Goals, ordered
  get    <id>...                   One or more Learning Goals by id
  create --section <id> [flags]    Create a Learning Goal in a Section
  update [flags] <id>              Patch title/description/priority, or unlink one Beat
  move   [flags] <id>              Reorder within its Section
  delete <id>                      Archive (delete) a Learning Goal
  deps   <id>                      Its dependencies and dependents
  depend --on <id> <id>            Make <id> depend on the --on goal
  undepend --on <id> <id>          Remove that dependency

Every write echoes the affected row as one pretty JSON object ('depend' and
'undepend' echo the dependent's 'deps').

Examples:
  cvm learning-goal list --section sec_123
  cvm learning-goal create --section sec_123 --title "Explain closures" --priority 1
  cvm learning-goal update --description "..." lg_456
  cvm learning-goal update --unlink-beat beat_789 lg_456
  cvm learning-goal move --after lg_789 lg_456
  cvm learning-goal delete lg_456
  cvm learning-goal depend --on lg_123 lg_456   # lg_456 builds on lg_123`;

export const LIST_HELP = `List a Section's full, ordered Learning Goals as NDJSON (one compact JSON
object per line; empty list prints nothing). Requires --section <sectionId>.

Already sorted by 'order' ascending. Archived (deleted) Learning Goals are
always excluded — there is no flag to include them.

By DEFAULT each line is the compact projection: id, priority (integer, lower
sorts first), title, beatIds (ACTIVE Beats currently serving this goal — a
deleted Beat's id never lingers here). 'order' is omitted from this
projection: the NDJSON stream is already sorted by it, so the field would
only repeat each line's own position. Pass --full for the complete row, which
adds order back plus description, sectionId (redundant with --section),
archived (always false) and createdAt.

Find a section id with 'cvm section list' or 'cvm section tree <id>'.

Examples:
  cvm learning-goal list --section sec_123
  cvm learning-goal list --section sec_123 | jq -r '.title'
  cvm learning-goal list --full --section sec_123 | jq -r '.description'`;

export const GET_HELP = `Get one or more Learning Goals by id (ID-only, variadic).

Each row carries 'dependencies': the ids of the live Learning Goals it
depends on (its Learning Goal Dependencies; 'deps' gives titles and the other
direction).

A single id prints one pretty-printed JSON object. Multiple ids print NDJSON
(one compact object per line) of the ones that were found; any missing ids
are reported on stderr and the exit code is 2 (stdout stays pure data).

Examples:
  cvm learning-goal get lg_123
  cvm learning-goal get lg_a lg_b > goals.ndjson`;

export const CREATE_HELP = `Create a Learning Goal in a Section's plan. Requires --section <sectionId>.

Flags:
  --section <id>        (required) the Section to add the Learning Goal to.
  --title <text>        short label (default "").
  --description <text>  free-text statement of what the learner should come
                        away knowing (default "").
  --priority <n>        triage rank (integer; lower sorts first; default 2).
  --before <id>         place immediately before that Learning Goal.
  --after <id>          place immediately after that Learning Goal.
                        (omit both --before/--after to append to the end.)

Echoes the created Learning Goal row (including its new id and computed
order) as one pretty JSON object. --before/--after are mutually exclusive; an
anchor that is not a Learning Goal of --section is a not-found (exit 2).

Examples:
  cvm learning-goal create --section sec_123 --title "Explain closures"
  cvm learning-goal create --section sec_123 --title "Explain closures" --priority 1 --description "The learner can describe lexical scoping."
  cvm learning-goal create --section sec_123 --title "Set up the repo" --before lg_456`;

export const UPDATE_HELP = `Patch a single Learning Goal's content by id, and/or unlink one Beat from
it. At least one of --title / --description / --priority / --unlink-beat is
required (an update with none of them is an invalid-input error, exit 3).

update ONLY changes content (and optionally one link) — it never repositions
the Learning Goal (use 'move' for that). Only the flags you pass change; the
rest are left untouched. Renaming is just --title (also how a UI
right-click-rename would route through, if ever added).

Flags:
  --title <text>          new short label.
  --description <text>    new free-text statement.
  --priority <n>           triage rank (integer; lower sorts first).
  --unlink-beat <beatId>  remove that Beat's link to this Learning Goal.

--unlink-beat is a single-link removal, distinct from 'beat update
--learning-goal's full-replace-the-set semantics on the Beat side — it exists
as a safety net for a Beat that has ALREADY been deleted, leaving a stale id
in this Learning Goal's 'beatIds' with no way to remove it from the Beat side
('beat update --learning-goal' requires an active Beat). Safe to call even if
the Beat id no longer resolves to anything, and idempotent if the Beat was
never linked (or the link was already removed) — neither is an error.
Beats are deprecated (ADR 0062), so --unlink-beat prints one deprecation
warning on stderr first; stdout and the exit code are unchanged.

Echoes the updated Learning Goal row. An unknown or already-deleted Learning
Goal id is a not-found (exit 2); an unknown --unlink-beat id is a silent no-op,
by design (see above). Flags must come BEFORE the <id> (a flag after it exits 3).

Examples:
  cvm learning-goal update --title "Explain closures" lg_456
  cvm learning-goal update --priority 1 --description "..." lg_456
  cvm learning-goal update --unlink-beat beat_789 lg_456`;

export const MOVE_HELP = `Reorder a Learning Goal within its Section (it never moves between Sections —
create a new one in the target Section and delete this one for that).

Placement uses the same anchors as 'create':
  --before <id>  place immediately before that Learning Goal.
  --after  <id>  place immediately after it.
  (neither)      append to the end of the Section's list.

--before/--after are mutually exclusive and must name a Learning Goal in the
SAME Section as <id>; otherwise it is a not-found (exit 2). Echoes the moved
row with its new computed order. Flags must come BEFORE the <id> (a flag
after it exits 3).

Examples:
  cvm learning-goal move --after lg_789 lg_456   # reorder in place
  cvm learning-goal move --before lg_789 lg_456
  cvm learning-goal move lg_456                  # to the end`;

export const DELETE_HELP = `Delete (archive) a single Learning Goal by id. archived == deleted: the
Learning Goal is removed from its Section's list and can never be listed or
addressed again (there is no restore verb).

Immediate — there is no confirmation prompt (this is an agent-facing tool).
Echoes the now-archived row ({ ..., archived: true }). An unknown or
already-deleted id is a not-found (exit 2).

Example:
  cvm learning-goal delete lg_456`;

const DEPS_SHAPE = `{ id, dependencies: [...], dependents: [...] }, where each entry is a
live Learning Goal's { id, title, priority, sectionId }: 'dependencies' are
the goals <id> builds on (its prerequisites), 'dependents' the goals that
build on it. Both are in Section then goal order.`;

export const DEPS_HELP = `List one Learning Goal's Learning Goal Dependencies, in both directions,
as one pretty JSON object:

  ${DEPS_SHAPE}

Only live goals count: an archived Learning Goal, or one in an archived
Section, appears in neither list, and an archived goal's own lists are empty
until it is restored. Works for a goal in the Draft or in a Commit. An
unknown id is a not-found (exit 2).

Example:
  cvm learning-goal deps lg_456`;

export const DEPEND_HELP = `Add one Learning Goal Dependency: <id> (the dependent) depends on the
--on goal (its prerequisite), which must be learned first. Writes the Draft
only.

Flags:
  --on <id>   (required) the prerequisite Learning Goal.

Echoes the dependent's 'deps' (see 'deps --help'). Adding a dependency that
already exists succeeds and changes nothing, so a retry is safe.

Refused, with nothing written:
  - a dependency that would close a loop: exit 9, _tag
    "LearningGoalDependencyLoopError", with 'loop' (and the message) naming
    the goals in order, starting and ending at the --on goal. Remove one of
    those dependencies first, or don't add this one;
  - <id> depending on itself (LearningGoalSelfDependencyError), goals in
    different Course versions (LearningGoalDependencyCrossVersionError), or an
    archived goal (LearningGoalArchivedError): exit 3;
  - a goal in a Commit: VersionNotDraftError, exit 3. Use the Draft's goal;
  - an unknown id: exit 2.
Flags must come BEFORE the <id> (a flag after it exits 3).

Example:
  cvm learning-goal depend --on lg_123 lg_456   # lg_456 builds on lg_123`;

export const UNDEPEND_HELP = `Remove one Learning Goal Dependency: <id> no longer depends on the --on
goal. Writes the Draft only.

Flags:
  --on <id>   (required) the prerequisite Learning Goal.

Echoes the dependent's 'deps' (see 'deps --help'). Removing a dependency that
isn't there succeeds and changes nothing, so a retry is safe. A goal in a
Commit is refused (VersionNotDraftError, exit 3); an unknown id is a
not-found (exit 2). Flags must come BEFORE the <id>.

Example:
  cvm learning-goal undepend --on lg_123 lg_456`;
