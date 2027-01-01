import { Command, Options } from "@effect/cli";
import { entityIdArg } from "../entity-id";
import { ConfigProvider, Effect, Option } from "effect";
import * as NodeContext from "@effect/platform-node/NodeContext";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import {
  PUBLISH_BLOCKING_LISTS,
  validatePublishability,
} from "@/services/course-publish-readiness";
import { loadRepoEnv } from "@/packages/env";
import {
  NEEDS_FINISHED_VIDEOS_DIRECTORY,
  requireLocalMachine,
} from "@/cli/local-only";
import {
  detail,
  emitObject,
  notFound,
  resolveDraftOrCommitId,
} from "@/cli/helpers";
import {
  PLACEHOLDER_FLOOR_BANDS,
  placeholderFloorFromBand,
} from "@/packages/course-json";

/**
 * `cvm course readiness <courseId>` — the READ half of publish validation.
 *
 * Answers "what is actually between this Course and shipping?" in one object:
 * the outstanding-work lists (Unexported Videos, course-view lints, Videos
 * with active Clip Mockups, invalid Lesson role combos, incomplete Videos)
 * plus a toggle-independent progress count. Only four of those five lists
 * actually block a release — see
 * PUBLISH_BLOCKING_LISTS in the readiness module, and the `publishable` /
 * `exportsRequired` split below.
 *
 * COMPUTED LOCALLY, NOT VIA THE SERVER. Whether a Video is exported is
 * filesystem-derived (an Export Hash matched against
 * `{courseId}-{exportHash}.mp4` in finished-videos/ on a Storage Root — see GLOSSARY.md),
 * so this needs a filesystem, not an HTTP round-trip, and `cvm` must keep
 * working with the dev server stopped. The computation lives in
 * CoursePublishService's readiness module, so the CLI and the publish gate can
 * never disagree.
 */

const courseId = entityIdArg("course", "courseId");

const commitOpt = Options.text("commit").pipe(
  Options.optional,
  Options.withDescription("pin a Commit (default: the course's Draft)")
);

const excludeTodoOpt = Options.boolean("exclude-todo").pipe(
  Options.withDescription(
    "report the position where to-do Lessons are WITHHELD (default: every Lesson ships)"
  )
);

const placeholdersOpt = Options.choice("placeholders", [
  ...PLACEHOLDER_FLOOR_BANDS,
]).pipe(
  Options.optional,
  Options.withDescription(
    "set the Placeholder Floor and also report what it announces and what it drops: none | p1 | p2 | p3 (default: not reported at all)"
  )
);

const READINESS_HELP = `Report PUBLISH READINESS and authoring progress for a Course — what is actually
between it and shipping.

This runs the exact computation 'cvm course publish' runs before it writes
anything, read-only. It reports five outstanding-work lists, but they are NOT
equivalent — see WHAT ACTUALLY BLOCKS A PUBLISH.

ADDRESSING
  The positional argument is the COURSE id (find it via 'cvm course list'). By
  default the course's DRAFT is measured; --commit <id> pins a Commit (its
  id, short id or any longer unique prefix).

THE TO-DO TOGGLE
  A publish ships every Lesson by default; --exclude-todo withholds Lessons whose
  authoringStatus is "todo". Blockers differ between the two positions, so this
  command reports the one you asked for and mirrors the flag back as
  includesTodoLessons. Pass the same flag you would pass to 'course publish'.

THE PLACEHOLDER FLOOR (--placeholders)
  A PLACEHOLDER LESSON is a Lesson a release announces by title alone — no
  video, no body, no description — so a learner can read the shape of a Course
  before it is filmed. The PLACEHOLDER FLOOR is the lowest Lesson Priority band
  whose unshippable Lessons ship that way: 'none' (announce nothing), 'p1',
  'p2', 'p3'. Pass a band and this command answers "if I set the floor here,
  what would this release announce, and what would it drop?" — two extra lists,
  placeholderLessons and withheldLessons.
  Three rules decide them:
    A gap Autofill can close never makes a Lesson a Placeholder Lesson. Only
    three HARD GAPS count — no active Video, a Video with no Clips, a Video with
    no body. A missing description, missing Chapters and an unexported .mp4 are
    not gaps at all. A Text Lesson (its only Video has no Clips and has a body)
    is not missing its Clips: it ships as a written lesson, with no .mp4.
    A Lesson is all-or-nothing: one hard gap on any active Video decides the
    whole Lesson.
    The floor BEATS the to-do toggle inside the bands it names: a to-do,
    unshippable Lesson at or above the floor is announced, not withheld. Outside
    those bands the toggle keeps its job.
  Omit the flag and nothing changes: the output is exactly what it was before
  the floor existed. Pass '--placeholders none' to read the two lists at the
  announce-nothing position.

WHAT ACTUALLY BLOCKS A PUBLISH
  Four of the five lists stop a release, and 'publishable' reflects exactly
  those four:
    courseViewLints       REFUSE the publish outright.
    activeClipMockupVideos
                          REFUSE the publish outright: a Video that would ship
                          in full still has active Clip Mockups (its Animatic).
                          'cvm video clear-animatic <id>' clears one.
    invalidLessonCombos   Not checked at the gate, but they fail the later
                          course.json build — so the publish cannot land.
    incompleteVideos      Counted over the SHIPPING Lessons only, and no longer
                          fail the build (ADR 0029, mattpocock/personal-wiki#1007); the lint gate above is what
                          refuses such a release.
    unexportedVideos      Do NOT block. 'course publish' RENDERS them itself as
                          its exporting stage and carries on. They are pending
                          machine work, reported separately as exportsRequired.
  So publishable:true with exportsRequired:8 is a real and common state: this
  course WILL ship, and publishing it will render 8 videos on the way. Do not
  gate a decision on the unexported list.

EXPORT IS FILESYSTEM-DERIVED
  A Video is EXPORTED when a rendered {courseId}-{exportHash}.mp4 exists in the
  finished-videos directory, where the Export Hash is derived from its clip
  filenames, timestamps, clip order and the Export Version Key. An UNEXPORTED
  VIDEO is one whose current hash matches no file on disk. This is read straight
  off disk; the dev server does NOT need to be running.

LOCAL-ONLY
  Because that disk is the author's, this verb is refused on any other machine
  before it does anything: _tag "LocalOnlyCommandError", exit 7. Stop rather
  than retry — there is no answer to give from a box with no finished videos
  directory, and an empty one would read as "nothing is exported".

OUTPUT (one pretty JSON object)
  courseId              The Course measured.
  versionId             The id of the tree actually measured: the Draft, or
                        the Commit --commit pinned. (The field keeps its name
                        until the rename is finished.)
  includesTodoLessons   Whether to-do Lessons are counted as shipping.
  placeholderFloor      Only present when --placeholders was given: the band
                        asked for, mirrored back.
  publishable           true when courseViewLints, activeClipMockupVideos,
                        invalidLessonCombos and incompleteVideos are ALL empty.
                        Ignores unexportedVideos (see above).
  blockedBy[]           Which of those four lists are non-empty — the reason
                        publishable is false, in one field. Empty when true.
  exportsRequired       How many Videos a publish would render first. Costs
                        time, not authoring; never affects publishable.
  unexportedVideos[]    { id, title } — Videos with no .mp4 on disk. title is
                        "<sectionPath>/<lessonPath>/<title>".
  courseViewLints[]     Lesson Warnings + Video Warnings on the LESSONS THAT
                        SHIP — a gate may only speak about what a release
                        contains, so these stay silent about a Lesson shipping
                        as a Placeholder Lesson. Itemised: { scope, sectionPath, lessonPath,
                        kind } plus videoTitle when scope is "video". A
                        course-scope entry belongs to no single video —
                        { scope: "course", kind: "duplicateQuizId", quizId,
                        videoPaths[] } names every video sharing one quiz id.
                        Includes the kinds the app's Autofill owns
                        (missingChapters, missingDescription): they still
                        refuse a publish, the authoring surfaces just no
                        longer show them.
  activeClipMockupVideos[]
                        { id, title, clipMockupCount } — Videos that would
                        ship in full (by Lesson Publish Status) and still have
                        active Clip Mockups. title is
                        "<sectionPath>/<lessonPath>/<title>". Placeholder and
                        withheld Lessons, and Shorts, are never listed.
  invalidLessonCombos[] Lessons whose Video roles are ambiguous (e.g. a
                        Solution with no Problem). Narrowed the same way as
                        courseViewLints: silent about a Placeholder Lesson.
  incompleteVideos[]    Shipping Videos missing a required field, and narrowed
                        the same way. A Video with no Clips or no Body is a hard
                        gap instead, so its Lesson does not ship and it is not
                        named here (ADR 0029, mattpocock/personal-wiki#1007).
  placeholderLessons[]  Only with --placeholders. The Lessons this floor
                        announces by title alone:
                        { sectionPath, lessonPath, title, priority, hardGaps[] }.
                        priority is the Lesson Priority the floor let it
                        through on.
  withheldLessons[]     Only with --placeholders. The Lessons this release
                        leaves out, each naming its reason: same fields plus
                        reason — "no-videos", "no-clips", "no-body" (a hard gap
                        below the floor) or "todo" (shippable, but the to-do
                        toggle withholds it).
  counts                One integer per list above, for a cheap glance.
  progress              Toggle-INDEPENDENT authoring counts over the whole
                        measured tree (including Lessons no publish would ship,
                        because those are the work still to do):
                          sections
                          lessons { total, todo, done }
                          videos  { total, exported, unexported, noClips }
                        a Lesson with no authoringStatus counts as done,
                        so todo + done === total.
                        noClips = a Video with no Clips yet, so nothing to export.

NOTE ON FLAG ORDER
  Options must come BEFORE the positional id ('readiness --exclude-todo <id>',
  NOT 'readiness <id> --exclude-todo') — a flag after the id is rejected (exit 3).

EXAMPLES
  cvm course readiness course_123
  cvm course readiness --exclude-todo course_123
  cvm course readiness --commit ver_abc course_123
  cvm course readiness --placeholders p2 course_123
  # What would a P2 floor announce, and what would it still drop?
  cvm course readiness --placeholders p2 course_123 |
    jq -c '{counts, announces: [.placeholderLessons[].lessonPath],
            dropped: [.withheldLessons[] | {lessonPath, reason}]}'
  # Is it shippable right now, and if not why?
  cvm course readiness course_123 | jq -c '{publishable, blockedBy}'
  # What would a publish have to render on the way?
  cvm course readiness course_123 | jq -r '.unexportedVideos[].title'
  # One-line summary for a daily sweep:
  cvm course readiness course_123 |
    jq -c '{publishable, blockedBy, exportsRequired, progress}'`;

export const readinessCmd = Command.make(
  "readiness",
  {
    courseId,
    commit: commitOpt,
    excludeTodo: excludeTodoOpt,
    placeholders: placeholdersOpt,
  },
  ({ courseId, commit, excludeTodo, placeholders }) => {
    const includeTodoLessons = !excludeTodo;
    // An absent flag is not the same question as `--placeholders none`. Absent
    // means "do not ask about the floor at all", and the output is then exactly
    // what it was before the floor existed; `none` asks for the two lists at
    // the announce-nothing position.
    const band = Option.getOrUndefined(placeholders);

    const run = Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const course = yield* courseOps
        .getCourseById(courseId)
        .pipe(
          Effect.catchTag("NotFoundError", () => Effect.succeed(undefined))
        );
      if (course === undefined) {
        return yield* notFound("course", courseId);
      }

      const treeId = yield* resolveDraftOrCommitId({ courseId, commit });
      const readiness = yield* validatePublishability(
        treeId,
        band === undefined ? null : placeholderFloorFromBand(band)
      );
      const position = includeTodoLessons
        ? readiness.withTodo
        : readiness.withoutTodo;

      const lists = {
        unexportedVideos: position.unexportedVideos,
        courseViewLints: position.courseViewLints,
        activeClipMockupVideos: position.activeClipMockupVideos,
        invalidLessonCombos: position.invalidLessonCombos,
        incompleteVideos: position.incompleteVideos,
      };

      // Only the four PUBLISH_BLOCKING_LISTS decide `publishable`. Unexported
      // Videos are pointedly NOT among them: `cvm course publish` renders them
      // itself as its `exporting` stage and carries on, so a course whose only
      // outstanding item is un-rendered .mp4s WILL publish. Folding them in
      // would report publishable:false for the single most common state — the
      // one a daily stand-up asks about most — and be wrong.
      const blockedBy = PUBLISH_BLOCKING_LISTS.filter(
        (list) => lists[list].length > 0
      );

      // The floor's two lists are omitted entirely without the flag, so a
      // caller that never asks about the floor reads the same object it always
      // read — including the same key set.
      const floorReport = band === undefined ? {} : { placeholderFloor: band };
      const floorLists =
        band === undefined
          ? {}
          : {
              placeholderLessons: position.placeholderLessons,
              withheldLessons: position.withheldLessons,
            };

      yield* emitObject({
        courseId: readiness.courseId,
        versionId: readiness.versionId,
        includesTodoLessons: includeTodoLessons,
        ...floorReport,
        publishable: blockedBy.length === 0,
        blockedBy,
        // Pending machine work, not an authoring gap: publish would render
        // these first. Non-zero with publishable:true means "it will ship, but
        // it has N videos to export on the way".
        exportsRequired: lists.unexportedVideos.length,
        counts: {
          unexportedVideos: lists.unexportedVideos.length,
          courseViewLints: lists.courseViewLints.length,
          activeClipMockupVideos: lists.activeClipMockupVideos.length,
          invalidLessonCombos: lists.invalidLessonCombos.length,
          incompleteVideos: lists.incompleteVideos.length,
          ...(band === undefined
            ? {}
            : {
                placeholderLessons: position.placeholderLessons.length,
                withheldLessons: position.withheldLessons.length,
              }),
        },
        ...lists,
        ...floorLists,
        progress: readiness.progress,
      });
    });

    // STORAGE_ROOTS comes from the repo .env, and the export-hash
    // existence checks need a real filesystem — hence NodeContext here rather
    // than in the shared cliLayer. Like `course publish`, this builds no
    // WhisperTranscriptionService and no ffmpeg.
    //
    // LOCAL-ONLY, and checked FIRST: exportedness is a fact about this
    // machine's disk, so on a Remote Box there is no answer to give — only an
    // ENOENT that would read as "no videos are exported" if anyone caught it.
    return requireLocalMachine(
      "cvm course readiness",
      NEEDS_FINISHED_VIDEOS_DIRECTORY
    ).pipe(
      Effect.zipRight(Effect.sync(() => loadRepoEnv())),
      Effect.zipRight(
        run.pipe(
          Effect.provide(NodeContext.layer),
          Effect.withConfigProvider(ConfigProvider.fromEnv())
        )
      )
    );
  }
).pipe(Command.withDescription(detail(READINESS_HELP)));
