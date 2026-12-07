export const PUBLISH_HELP = `Publish a Course: release the Main Branch's head Commit, land it in Dropbox,
then mark it Published.

Publish is the release operation (see GLOSSARY.md): it releases the Main
Branch's head Commit — the Course's newest Commit — and only that one. It only
moves forward: an older Commit is never Published (to change a release,
change the Draft, then Commit and Publish). Two ways in:

  --commit <commitId>  Publish that Commit, if it is the head. It is released
                       under its own name and description.
  Without --commit     Commit and Publish: Commit the Draft (a new Commit named
                       with --name and --description; the Draft stays put, ids
                       and all, so editing carries on) and release that. If the
                       Publish cannot start, nothing is Committed.

Either way it (1) starts the Publish, refusing anything but the head Commit
(NotHeadCommitError, exit 3) — a Commit made after that does not cancel it,
(2) validates the Commit's shippable output, (3) EXPORTS any Unexported Video
and LANDS the release at the same time — each Video starts uploading the
moment its own export finishes, into a content-addressed asset bundle in
Dropbox, and the release lands with the atomic course.json rename that is its
receipt, (4) reclaims stale exports, and (5) PROMOTES the Commit to
Published. Every step reads the Commit, never the Draft, so a Clip edit saved
mid-Publish can never invalidate work in flight, and the bundle's address is
knowable before any encoding starts. Publishing the same head Commit again
re-uploads nothing that already landed (see FAILURE HANDLING).

A JOB THE SIDECAR RUNS
  This command checks the name and the Course, then ENQUEUES a Publish Job and
  returns. The Sidecar (started by 'pnpm dev' / 'pnpm start' on the author's
  machine) runs it, exactly as it runs a Publish pressed on the web publish
  page: one Publish at a time, its progress in the Upload Manager, its log at
  .data/logs/jobs/<jobId>.jsonl. A Publish runs ONCE: it is never retried, and
  never re-run on its own after the Sidecar stops or dies mid-run. Pass --wait
  to follow it to the end. If the Sidecar is not running, the Job waits in the
  queue until it is.

LOCAL-ONLY
  The Publish is run by this machine's Sidecar, which renders with ffmpeg and
  mirrors the finished videos directory to Dropbox, so it needs the author's
  machine. On any other box it is refused before anything happens — _tag
  "LocalOnlyCommandError", exit 7, no Job, nothing half-done. Stop rather than
  retry.

CONCURRENCY
  Export and upload are separate pools with separate budgets, connected by a
  per-Video handoff: the export pool holds six Videos at once, of which ffmpeg
  encodes two at a time (FFMPEG_ENCODE_PERMITS, default 2, bounded by RAM),
  while uploads run at DROPBOX_UPLOAD_CONCURRENCY (default 8, network-bound). A Publish therefore costs roughly the longer of
  the two phases rather than their sum. Export garbage collection runs only
  once every upload has finished, so it can never unlink a file mid-transfer.

ADDRESSING
  The positional argument is the COURSE id (find it via 'cvm course list').
  --commit <commitId> names the head Commit ('cvm commit list <courseId>' lists
  the Commits, newest — the head — first). It is refused, before any Job is
  queued, with NotHeadCommitError (exit 3) when it names an older Commit
  (reason "older-commit"), the Draft ("draft") or another Course's Commit
  ("other-course"); the error names the head. The Publish checks again when it
  starts. An unknown id is NotFoundError (exit 2).

VERSION NAME (--name, required without --commit)
  Must be a lowercase-'v' prefixed SemVer: v<major>.<minor>.<patch>, optionally
  with a -prerelease and/or +build suffix. Examples: v1.0.0, v2.3.1,
  v1.0.0-beta.2. A malformed name, or one already used by a Commit of this
  course, is rejected (exit 3) before anything is written. The name is checked
  again at the Commit, so a second Publish of the same name queued before the
  first ran ends PublishValidationError { versionNameTaken } (exit 3, with
  --wait) and releases nothing. With --commit, --name and --description are
  refused (exit 3): the Commit already has its name.

THE PLACEHOLDER FLOOR (--placeholders)
  A PLACEHOLDER LESSON is a Lesson this release announces by title alone — no
  video, no body, no description — so a learner can read the shape of a Course
  before it is filmed. The PLACEHOLDER FLOOR is the lowest Lesson Priority band
  whose unshippable Lessons ship that way: 'none' (announce nothing, the
  default), 'p1', 'p2', 'p3'. Any other spelling is refused by the parser,
  before the machine gate and before anything is written.
  Three rules decide what a floor announces:
    A gap Autofill can close never makes a Lesson a Placeholder Lesson. Only
    three HARD GAPS count — no active Video, a Video with no Clips, a Video with
    no body. A missing description, missing Chapters and an unexported .mp4 are
    not gaps at all. A Text Lesson (its only Video has no Clips and has a body)
    is not missing its Clips: it ships as a written lesson, with no .mp4.
    A Lesson is all-or-nothing: one hard gap on any active Video decides the
    whole Lesson.
    The floor BEATS the to-do toggle inside the bands it names: a to-do,
    unshippable Lesson at or above the floor is announced, not withheld.
    Outside those bands --exclude-todo keeps its job.
  An unshippable Lesson BELOW the floor is WITHHELD — left out of the release
  exactly as an unfinished Lesson is left out today — rather than failing the
  Publish. Ask 'cvm course readiness --placeholders <band>' first to read the
  placeholderLessons and withheldLessons a floor produces; this command ships
  the release those lists describe.

VALIDATION
  The Commit's course view must be lint-clean for the effective output. If it is
  not, the publish is refused with a PublishValidationError — nothing is
  uploaded, and the Commit is handled as in PUBLISH STATUS AND FAILURE HANDLING.
  A Video that would ship in full while it still has active Clip Mockups (its
  Animatic) refuses it the same way: the error's activeClipMockupVideos names
  each one ({ id, title, clipMockupCount }). Clear Animatic with
  'cvm video clear-animatic <id>', then Publish again. Placeholder and withheld
  Lessons, and Shorts, are not gated. An Unexported Video blocks nothing: Publish renders it
  itself as its export stage. Only if that render FAILS does the publish stop,
  with a PublishValidationError naming the failed video ids (and the Commit's
  Publish already failed).

PUBLISH STATUS AND FAILURE HANDLING
  Every Commit shows a Publish Status ('cvm commit list'): none, in progress,
  landed or failed. Starting a Publish sets the Commit in progress, and a
  second Publish of the Course while one is in progress is refused. The Draft
  stays put.

  Publish then exports any Unexported Video and the landing uploads it to
  Dropbox, ending in the atomic course.json rename (the receipt): the release
  lands, and the Commit's Publish Status becomes landed. An export is measured
  when it is made: a file more than a second shorter than its Clips ask for is
  a truncated encode, so that export FAILS rather than shipping — and the
  Publish fails, exit 3 with PublishValidationError. A short file already
  sitting at the export address is treated the same way: it is re-rendered
  rather than trusted, and only a second short encode fails the Publish. A
  caught landing failure fails it too: a sync failure is retried once
  in-flight first; missing asset files fail it at once, naming the missing
  videos. Either way the command exits 4 with PublishCommitFailedError.

  Every caught failure, either way in, sets the Commit's Publish Status to
  failed and deletes nothing. The Commit stays, so fix the cause and Publish
  it again with --commit while it is the head. After a Commit and Publish,
  the Draft already matches that Commit, so its name is taken: re-Publish
  it, rather than Commit and Publish again. The upload is content-addressed,
  so a re-publish re-uploads nothing that already landed. A Publish
  interrupted partway is never resumed: see below.

  Edits racing a publish are safe: a write to the Draft serializes with the
  Commit and lands either before the copy (carried into the release) or after
  it (in the Draft only). A cvm write naming a Commit's row is redirected to
  the Draft's row of the same Lineage, with a note on stderr naming it.

  A Publish cut off mid-run (its Sidecar stopped or died) ends "interrupted"
  and is NEVER re-run on its own. If it got past the Commit, the Commit is
  left in progress; the web publish page reconciles it on load against the
  receipt (landed if the receipt names it, else failed). From the CLI, 'cvm
  course publish reconcile <courseId>' does the same, refusing while the
  Publish is still running or when the receipt cannot be read. With --wait
  the cut-off run ends PublishInterruptedError, exit 4.

  A short network drop is not a cut-off: the Sidecar keeps the Publish running
  while its database is unreachable, for up to five minutes, and the Publish's
  queries wait for the database to answer again.

FLAGS
  --commit <commitId> publish this Commit; refused unless it is the Main
                      Branch's head. Without it, the Draft is Committed and
                      that Commit is published.
  --name <vX.Y.Z>     (required without --commit) the new Commit's name.
  --description <text> (required without --commit) the new Commit's
                      description.
  --exclude-todo      withhold to-do Lessons (default ships every Lesson, matching
                      the standalone Dropbox mirror).
  --placeholders <band>
                      the Placeholder Floor: none | p1 | p2 | p3 (default none —
                      announce nothing, today's behaviour exactly).
  --wait              follow the Publish Job until it settles (default: return
                      as soon as it is queued).

OUTPUT
  Without --wait: one pretty JSON object, { jobId, status: "queued",
  commitId (with --commit), name, description, log } — the Job is queued, not
  done. Follow it in the Upload
  Manager, or run the command with --wait.
  With --wait: one pretty JSON object once the Publish succeeds: { jobId,
  publishedVersionId, newDraftVersionId, name, description, lessons }.
  'lessons' is { ships, placeholders, withheld } — the three Lesson Publish
  Status counts for the release that just went out, under the floor and the
  to-do setting this run used. Together they are every Lesson in the version
  tree. Run 'cvm course readiness --placeholders <band>' to see which Lessons
  they are. While it runs, STDERR carries one JSON line per step of the Job
  ({ "event": "stage", "stage": "exporting" }, …); a failure's tagged object is
  the LAST line of STDERR. A failed Publish ends PublishValidationError (exit
  3) or PublishCommitFailedError (exit 4) as before, or PublishJobFailedError
  (exit 4) for any other cause — read the Job's log for the whole chain. A Job
  that succeeded but never recorded its result ends PublishResultLostError
  (exit 4): the release IS out, so do not publish again.
  Errors go to STDERR as the usual tagged contract object.

EXAMPLES
  cvm course publish course_123 --commit cv_456 --wait
  cvm course publish course_123 --name v1.0.0 --description "first cut"
  cvm course publish course_123 --name v1.1.0 --description "adds the testing section" --wait
  cvm course publish course_123 --name v2.0.0-beta.1 --description "beta" --exclude-todo
  cvm course publish course_123 --name v0.1.0 --description "the syllabus" --placeholders p2`;
