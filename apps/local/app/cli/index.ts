import { Command } from "@effect/cli";
import { courseCommand } from "./commands/course";
import { commitCommand } from "./commands/commit";
import { sectionCommand } from "./commands/section";
import { lessonCommand } from "./commands/lesson";
import { videoCommand } from "./commands/video";
import { shortCommand } from "./commands/short";
import { clipCommand } from "./commands/clip";
import { chapterCommand } from "./commands/chapter";
import { clipMockupCommand } from "./commands/clip-mockup";
import { clipMockupCommentCommand } from "./commands/clip-mockup-comment";
import { overlayCommand } from "./commands/overlay";
import { chatHighlightCommand } from "./commands/chat-highlight";
import { learningGoalCommand } from "./commands/learning-goal";
import { fileCommand } from "./commands/file";
import { footageCommand } from "./commands/footage";
import { activeTimeCommand } from "./commands/active-time";
import { pitchCommand } from "./commands/pitch";
import { deliverableCommand } from "./commands/deliverable";
import { diagramCommand } from "./commands/diagram";
import { placementCommand } from "./commands/placement";
import { searchCommand } from "./commands/search";
import { whoamiCommand } from "./commands/whoami";
import { loginCommand, logoutCommand } from "./commands/login";
import { agentCommand, agentKeyCommand } from "./commands/agent";
import { editLogCommand } from "./commands/edit-log";

/**
 * Top-level `cvm --help` text. This is a DOMAIN-TEACHING document — keep it in
 * sync with GLOSSARY.md by hand (see the pointer added to CLAUDE.md). It teaches
 * the domain model, addressing, and version conventions; each noun/verb adds
 * its own ubiquitous-language help.
 */
export const ROOT_HELP = `cvm — agent-facing access to this Course Video Manager project's domain data.

Read-mostly: most verbs are READS. A growing set of nouns has WRITE verbs —
'learning-goal' (create/update/move/set-lesson/delete/depend/undepend),
'clip' (add/update/move/delete), 'clip-mockup'
(add/update/move/delete), 'chapter'
(add/update/move/delete/link-goal/unlink-goal), 'overlay' (add/update/delete), 'section'
(create/rename/move/archive), 'lesson'
(create/update/move/archive), 'video'
(create/move/update/archive/unarchive), 'short' (create/render), 'file' (add/delete), 'footage' (transcribe), 'pitch'
(create/update), 'deliverable' (create/update/archive), 'diagram' (create/snapshot add),
'placement' (set/colour) and 'course' (publish).
Every other verb is read-only, and each verb's own --help is authoritative about
whether it reads or writes.

DOMAIN MODEL
  A Course is the primary entity. It has one Draft (its mutable working copy,
  the only thing that accepts writes) and zero or more Commits (immutable,
  named copies of the Draft; see 'cvm commit --help'), each with a Publish
  Status (none, in progress, landed or failed; at most one in progress per
  Course). The Course's Main Branch is its Draft with the newest Commit as
  head. Structure reads default to the Draft.
  The Draft and each Commit contain Learning Goals (the first planning
  artifact — what a learner should come away knowing, authored before the
  Lessons/Videos that teach it) and Sections (directory-backed groupings),
  each containing Lessons. A Learning Goal may belong to one Lesson, and its
  Section is that Lesson's. A Lesson contains Videos; a Video is an ordered sequence of Clips
  (recorded timeline) and is planned as an ordered sequence of Clip Mockups (one
  still image and one spoken line each — played in order they are the Video's
  Animatic, watched before filming; never published). A Video's Setup
  Instructions are the hand-written checklist of things to do before filming
  it ('video update --setup-instructions'; never published). An Overlay is a visual layer composited on
  top of the footage, anchored to a Clip at an offset in seconds and carrying a
  Definition Card (a title + description shown on screen). Pitches are video ideas with a derived
  Pitch State (deprecated, ADR 0064: read them, don't author new ones). Deliverables are calendar entries linking Courses and/or Pitches.

ADDRESSING (output is for agents)
  All 'get' arguments are IDs only. 'list' output is identity-rich (id, name/
  title, slug/path, parent ids) so you can map a name to an id in one call.
  Typical workflow: 'cvm <noun> list' to find an id, then 'cvm <noun> get <id>',
  or 'cvm <noun> tree <id>' then pipe to jq to drill in.

DRAFT OR COMMIT
  Structure reads (course tree, course readiness, section list) default to the
  Draft. Pass --commit <id> to pin a Commit ('cvm commit list' finds ids).

PUBLISH READINESS
  'cvm course readiness <courseId>' answers "what stands between this course and
  shipping": whether it is publishable and what is blocking if not, five lists of
  outstanding work (Unexported Videos, course-view lints, Videos with active
  Clip Mockups, invalid Lesson role combos, incomplete Videos), and authoring
  progress counts. A Video that would ship in full with active Clip Mockups
  blocks a publish until 'video clear-animatic' archives them. Note Unexported
  Videos do NOT block a publish — it renders them itself — so they are reported
  as exportsRequired, apart from the blocking lists. Exportedness is read
  straight off the filesystem; the CVM server does not need to be up.

SECTION LINT
  'cvm section lint <sectionId>' is the PLANNING-stage counterpart: it checks one
  Section's plan — no Learning Goals at all, Learning Goals no Chapter serves
  (counted across the whole Course), Chapters of unfilmed Videos serving no
  Learning Goal, and Chapter links to goals outside the Video's Lesson.
  Findings are
  DATA, not a failure: it exits 0 either way, so branch on 'clean'/'failedChecks'.
  It blocks no publish, and 'course readiness' reports none of it.
  'cvm course validate <courseId>' reads the whole Draft's goal graph for
  Planning Flags: a goal whose prerequisite is taught in a later Lesson or
  Section, and a Lesson whose Lesson Dependencies differ from the ones its
  goals imply. NDJSON, one flag per line; it exits 0 either way.

IDS AND LINKS
  Any CVM link or id works wherever an id is expected: a positional <id> or an
  id-valued flag (--video, --section, --before, ...). Paste the "Copy Link" URL
  from any origin (localhost or deployed), a Lesson's '#id' link, or a legacy
  'course:.../section:.../video:...' string; cvm reads the id out of it. A link
  for the wrong kind of entity is refused, exit 3 ("that's a Pitch link, this
  command wants a Video").

ARCHIVED
  'list' shows ACTIVE records only. Only 'course' and standalone 'video' have a
  viewable archive (use --archived to include it). For every other noun,
  archived means deleted and is never shown.

OUTPUT CONTRACT
  Raw JSON, no envelope. 'get' of one id => one JSON object. 'list' and multi-id
  'get' => NDJSON (one compact object per line). Empty list => no output, exit 0.
  Errors => a JSON object on STDERR carrying the Effect error _tag. STDOUT is
  always pure data. Exit codes: 0 ok, 2 not-found, 3 invalid-input, 4 db/internal,
  5 authentication, 6 out-of-date checkout, 7 needs the author's machine (the
  last three are explained in WHERE THE DATA LIVES and WHAT NEEDS A MACHINE),
  8 changed underneath you (another command edited the same thing between this
  one's read and its write; nothing was written: run it again). A Stale Write
  (below) exits 8 too. 9 is a Learning Goal Dependency that would close a loop
  ('cvm learning-goal depend --help'). 10 is NotAllowedError: your User may
  not do that; stop.

REVS AND STALE WRITES
  Every Section, Lesson and Video carries a Rev: a count of its saves, printed
  as 'rev' by every get and every write. Every save bumps it, whether the app
  or an agent makes it; moves, reorders and archive/unarchive leave it alone.
  Pass the Rev you last read with --expected-rev <n> on 'section rename',
  'lesson update' and 'video update', and the write lands only while the row
  is still at that Rev. Otherwise it is a Stale Write: exit 8, _tag
  "StaleWriteError" with the row's currentRev, and nothing written. Read the
  row again and redo your edit on what is there now; do not just retry with
  the new Rev, or you overwrite the edit you were warned about. Without
  --expected-rev a write is unchecked, and still bumps the Rev.

WHERE THE DATA LIVES
  cvm does not hold a database connection. It talks to the deployed Course
  Video Manager API over HTTP, so it runs on any machine — the author's, or a
  box you were handed. Two environment variables, read from the environment or
  from the repo-root .env (found by walking up from the install location, so
  cvm works from any working directory):
    CVM_API_URL     the deployed API's base URL
    CVM_API_TOKEN   an Agent Key, made on the local UI's "Agents" page
  Or a Person runs 'cvm login' to save a Login instead (see its --help);
  CVM_API_TOKEN, when set, wins over it.
  A key acts as its Agent, expires (90 days by default), and can be revoked at
  any moment. Exit 5 with _tag "AuthenticationError" means the API refused it —
  unknown, expired or revoked; it deliberately never says which. That is NOT a
  "not found": do not retry it, ask for a new token. Except: a Login unused
  for 90 days says so, once; run 'cvm login'.

  cvm also runs from a git checkout, and that checkout can fall behind the
  deployed API. Every request states which schema version it was built against
  and a mismatch is refused outright: exit 6, _tag
  "SchemaVersionMismatchError", naming both numbers. The fix is 'git pull' in
  this repo on this box — retrying as-is will keep failing.

WHAT NEEDS A MACHINE
  A few commands need the AUTHOR'S MACHINE rather than the data, because they
  read and write its disk:
    cvm file …              the Video Files directory
    cvm footage …           raw footage files on disk (transcribed with ffmpeg);
                            'footage stats' alone reads only the database
    cvm clip-mockup …       the Clip Mockup directory (a Video's Animatic frames)
    cvm diagram …           a headless browser and the running app (draws the PNG)
    cvm course readiness    the finished videos directory (exportedness)
    cvm course publish      the same, plus ffmpeg
    cvm short render        the Sidecar's ffmpeg and finished-videos/ (the vertical file)
    cvm video export        the same (the Exported Video, as the Export button makes it)
    cvm clip frame          raw footage and the overlay renderer (a Clip's composed frame)
  Anywhere else they are refused before doing any work — exit 7, _tag
  "LocalOnlyCommandError", with the reason in the message. That is a STOP, not
  a retry: no token, no pull and no repeat will make them work, and nothing is
  left half-changed. Everything else — every read, and every write verb listed
  below — works from any box with a token.

WRITES
  Write verbs hit the database immediately — no confirmation prompt, no dry-run —
  and each echoes the affected row as one pretty JSON object. Flags come BEFORE
  any positional <id> (a flag after it exits 3). The write surface:
    learning-goal
            create/update/move/      author a Course's first planning
            delete                   artifact — what a learner should come
                                     away knowing (title/description/
                                     priority), in one Lesson or none
            depend/undepend          add/remove a Learning Goal Dependency
                                     (the Planning Diagram's arrows)
    short   create                   cut a Standalone Short from ranges of a
                                     Video, a Recording Session or a Footage
                                     file (Clips point at the same Footage;
                                     the source is untouched)
    clip    add/update/move/delete   cut/retime/reorder/archive a Clip ('add'
                                     needs a footage file transcribed first)
    chapter add/update/move/delete   author a Video's Chapters (dividers that
            link-goal/unlink-goal    group its Clips and the Clip Mockups
                                     planned for it, and the Learning Goals
                                     each one serves; archiving one leaves
                                     its Clips and Clip Mockups under the
                                     Chapter above)
    overlay add/update/delete        place a Definition Card, Bullet Panel
                                     or (Shorts only) Chat Card or Call to
                                     Action on top of the footage, anchored
                                     to a Clip at an offset in seconds
                                     ('delete' is a HARD delete — no
                                     archive, no restore; footage over
                                     footage is 'clip layer')
    clip-mockup
            add/update/move/delete   author a Video's Animatic: one still image
                                     and one spoken line per moment, decided
                                     before filming, each a placeholder on
                                     the Video's timeline among its Clips
                                     and Chapters ('add'/'move' --before or
                                     --after any Clip, Chapter or Clip
                                     Mockup id, or --chapter <id>; LOCAL-ONLY;
                                     never published; needs the Draft).
                                     update/move/delete
                                     take a bare <id> OR --video <id> --at <n>,
                                     the 1-based position the author reads off
                                     'list' and the player, counting Clip
                                     Mockups only; 'delete' takes
                                     MANY ids in one call. 'capture' renders
                                     pages to PNGs and writes no row
    clip-mockup-comment
            add/update/delete        pin the author's notes to one Clip Mockup
                                     or one Chapter.
                                     'list --video <id>' reads them all. NOT
                                     local-only; needs the Draft;
                                     'delete' is a HARD delete
    footage transcribe               cache a raw footage file's transcript on
                                     disk (LOCAL-ONLY; feeds 'clip add')
    short render                     render a Short's vertical file into
                                     finished-videos/ and print its path
                                     (LOCAL-ONLY; a Sidecar Job)
    video export                     export a Video as its Export button
                                     does and wait for the Exported Video's
                                     path (--no-wait; --timeout <s>, default
                                     3600; LOCAL-ONLY; a Sidecar Job)
    section
            create/rename/move/      create a section in a Version, rename it,
            archive                  reorder it, or soft-delete it ('archive'
                                     is one-way, no restore)
    lesson
            create/update/move/      create a lesson, rename its title,
            archive                  set its status or priority, reorder /
                                     re-home it, or soft-delete it
                                     ('archive' is one-way, no restore)
    video
            create/move/update/      create a Video, re-home it to a lesson/
            archive                  pitch, rename it (--name), or soft-delete
                                     it ('archive' works on a standalone OR a
                                     lesson-bound Video; no restore verb)
            clear-animatic           Clear Animatic: archive every active
                                     Clip Mockup of a filmed Video (Draft
                                     only; its Chapters stay)
            agent-sessions set/clear store or remove the Claude Code session(s)
                                     on screen in a Video (Agent Sessions),
                                     read from session .jsonl files
    file    add/delete               attach scratch files to a Video (writer
                                     context); delete is a real unlink, and
                                     these are the only writes that do NOT
                                     need the CVM server running — but they
                                     DO need the author's machine (exit 7
                                     anywhere else, see WHAT NEEDS A MACHINE)
    pitch   create/update            create a Pitch (--title required) or patch
                                     its copy/ranking fields (deprecated:
                                     writes warn)
    deliverable
            create/update/archive    author the Deliverables Calendar — the
                                     ONLY date-of-intent in the schema. 'update'
                                     patches any subset (--date to slip a
                                     deadline, --status to close it out);
                                     'archive' is the only hide
    diagram create                   draft a NEW Diagram in the simple shape
                                     format — boxes, text, arrows, lines,
                                     icons — one drawing or a batch, each kept
                                     as a Preserved Snapshot; get back its
                                     playground url and a PNG per snapshot to
                                     check (LOCAL-ONLY; the format is in
                                     'cvm diagram --help')
    diagram snapshot add             change a Diagram: add ONE drawing as a
                                     Preserved Snapshot and make it the head
                                     (an unheld head is preserved first);
                                     'diagram render <snapshotId>' draws a
                                     stored snapshot to a PNG (LOCAL-ONLY)
    course  update                   Set the Course Role, what a Course's
                                     filming is for (--role revenue|audience|
                                     internal|unclassified)
    course  commit                   Record the Draft as a named Commit
                                     (--name); releases nothing
    course  revert                   Revert the head Commit: a new Commit
                                     holding its parent's content; rewrites
                                     the Draft to match (--yes)
    course  publish                  Release the head Commit, land it in Dropbox
                                     (--commit <id>, or --name vX.Y.Z to
                                     Commit the Draft first)
  See each noun's --help for the authoritative contract.

  Publish is heavier than the other writes: it also touches the filesystem
  (Dropbox) and reads publish-only config from the repo .env.

WHO YOU ARE
  'cvm whoami' prints the Acting User: the User the API runs this cvm as,
  from its token or Login. A User is a Person or an Agent a Person owns; every
  token minted before Users belongs to the Agent 'matt/legacy', owned by matt.
  'cvm logout' logs this machine out. Agents: 'cvm agent --help'.

EDIT LOG
  'cvm edit-log' lists the Edit Log as NDJSON, newest first: one append-only
  Edit per Draft write, Commit, Revert and Publish, naming its User, Course,
  entity kind, Lineage and action. Filter with --course, --user, --lineage,
  --action, --since and --until.

NOUNS
  course commit section learning-goal lesson video short clip clip-mockup
  clip-mockup-comment chapter overlay chat-highlight file footage
  active-time pitch deliverable diagram placement

  active-time stats --days <n>: Active Time (the stretches Matt works in the
  CVM, from UI focus and Recording Sessions, with a strict 2-minute idle
  cut-off) per Activity (planning, video review, diagramming, filming, other,
  and on older spans animatic review and editing) for the last n days and the
  n before. Read-only; not local-only.

  chat-highlight list (--recording-session <id> | --video <id>): a Streamed
  Recording Session's Chat Highlights (id, shownAt/hiddenAt in seconds on its
  clock, author, text): what a Chat Card is made from.

SEARCH
  search <query>   Case-insensitive substring search DOWN THE TREE across every
                   active course's Draft + every Standalone Video
                   (Landscape and Short) + all pitches (--type to narrow
                   result kinds). Scoped variants: 'cvm course|section|lesson
                   search <id> <query>' confine the walk to that subtree.`;

/**
 * The root `cvm` command. Each noun command lives at app/cli/commands/<noun>.ts
 * and is registered here. This file references ALL nouns up front so the noun
 * commands can be implemented in parallel WITHOUT editing this file.
 */
export const rootCommand = Command.make("cvm").pipe(
  Command.withDescription(ROOT_HELP),
  Command.withSubcommands([
    courseCommand,
    commitCommand,
    sectionCommand,
    lessonCommand,
    videoCommand,
    shortCommand,
    clipCommand,
    chapterCommand,
    clipMockupCommand,
    clipMockupCommentCommand,
    overlayCommand,
    chatHighlightCommand,
    learningGoalCommand,
    fileCommand,
    footageCommand,
    activeTimeCommand,
    pitchCommand,
    deliverableCommand,
    diagramCommand,
    placementCommand,
    searchCommand,
    whoamiCommand,
    loginCommand,
    logoutCommand,
    agentCommand,
    agentKeyCommand,
    editLogCommand,
  ])
);
