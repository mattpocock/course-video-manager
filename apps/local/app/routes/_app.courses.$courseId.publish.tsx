import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useFocusRevalidate } from "@/hooks/use-focus-revalidate";
import { UploadContext } from "@/features/upload-manager/upload-context";
import { isFinishedJob } from "@/features/jobs/jobs-reducer";
import { latestJobFor } from "@/features/jobs/jobs-selectors";
import { decidePublishAction } from "@/features/publish/publish-action";
import {
  HeadCommitPanel,
  type HeadCommit,
} from "@/features/publish/head-commit-panel";
import {
  AutofillSkipList,
  countBlockers,
  PublishBlockers,
  splitAutofillClearable,
} from "@/features/publish/publish-blockers";
import { PublishReconcileBanner } from "@/features/publish/publish-reconcile-banner";
import { PlaceholderFloorPanel } from "@/features/publish/placeholder-floor-panel";
import {
  readVersionBase,
  selectVersionName,
} from "@/features/publish/publish-page-reducer";
import { usePublishPageReducer } from "@/features/publish/use-publish-page-reducer";
import { placeholderFloorStorageKey } from "@/features/publish/placeholder-floor";
import {
  ANNOUNCE_NOTHING_BAND,
  PLACEHOLDER_FLOOR_BANDS,
  placeholderFloorFromBand,
  type PlaceholderFloorBand,
} from "@/packages/course-json/client";
import {
  collectLessonPublishStatuses,
  type LessonPublishStatuses,
} from "@/services/course-publish-lesson-statuses";
import { useLocalStorageOneOf } from "@/hooks/use-local-storage";
import { selectAutofillCandidates } from "@/services/autofill-candidates";
import { CoursePublishReadService } from "@/services/course-publish-reads";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import {
  readInProgressPublish,
  reconcilePublish,
} from "@/services/publish-reconcile.server";
import { isCommit, publishStatusOf } from "@cvm/core/services/commit";
import { commitFromPublishPage } from "@/services/publish-page-commit.server";
import { previewRelease } from "@/services/publish-preview.server";
import { CommitPanel } from "@/features/publish/commit-panel";
import { RevertPanel } from "@/features/publish/revert-panel";
import { CommitHistoryPanel } from "@/features/publish/commit-history-panel";
import { toCommitHistory } from "@/features/publish/commit-history";
import { revertFromPublishPage } from "@/services/publish-page-revert.server";
import { makeAction, makeLoader } from "@/services/route-action.server";
import { Effect } from "effect";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { useContext, useEffect, useMemo } from "react";
import { data, Link } from "react-router";
import type { Route } from "./+types/_app.courses.$courseId.publish";

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const commitOps = yield* CommitOperationsService;
      const publishService = yield* CoursePublishReadService;

      const [course, allVersions] = yield* Effect.all(
        [
          courseOps.getCourseById(params.courseId!),
          // Metadata only: the page reads the Draft's id and meta and
          // the previous Commit's name. Loading every Commit's full tree
          // (every Clip and Chapter of every past release) here cost seconds
          // and grew with each publish.
          commitOps.getDraftAndCommits(params.courseId!),
        ],
        { concurrency: "unbounded" }
      );

      const draft = allVersions.find((v) => v.commitState === "draft");
      if (!draft) {
        return yield* Effect.die(data("No version found", { status: 404 }));
      }

      const commits = allVersions.filter(isCommit);
      const headCommit = commits[0] ?? null;
      const head =
        headCommit === null
          ? null
          : yield* Effect.gen(function* () {
              const headTree = yield* commitOps.getVersionWithSections(
                headCommit.id
              );
              const readiness =
                yield* publishService.validatePublishabilityOfTree(headTree);
              return {
                id: headCommit.id,
                name: headCommit.name,
                description: headCommit.description,
                publishStatus: publishStatusOf(headCommit),
                lintCount: {
                  withTodo: readiness.withTodo.courseViewLintCount,
                  withoutTodo: readiness.withoutTodo.courseViewLintCount,
                },
                activeClipMockupVideos: {
                  withTodo: readiness.withTodo.activeClipMockupVideos,
                  withoutTodo: readiness.withoutTodo.activeClipMockupVideos,
                },
              };
            });

      const parentCommit = commits[1] ?? null;
      const revertTarget =
        headCommit === null || parentCommit === null
          ? null
          : {
              headId: headCommit.id,
              headName: headCommit.name,
              parentName: parentCommit.name,
            };

      // The previous release's name (commits are sorted newest first).
      const previousVersion =
        commits.find((c) => {
          const status = publishStatusOf(c);
          return status === "landed" || status === "in_progress";
        }) ?? null;

      // One read of the Draft's tree, shared by the validation gate
      // and by the Autofill and lesson statuses below.
      const versionTree = yield* commitOps.getVersionWithSections(draft.id);
      // Validation is computed for BOTH toggle positions in a single pass so the
      // publish page can flip instantly with no server round-trip. `withTodo` is
      // the default (everything ships); `withoutTodo` is what ships when to-do
      // Lessons are withheld.
      const { withTodo, withoutTodo } =
        yield* publishService.validatePublishabilityOfTree(versionTree);

      // THE PLACEHOLDER FLOOR, PRECOMPUTED AT EVERY POSITION.
      //
      // The floor is one value per `validatePublishability` call, and that call
      // carries an `exists()` per shipping Video — far too expensive to repeat
      // eight times just so a control can flip. But the floor decides ONLY the
      // Lesson Publish Status lists, and those come from a pure, filesystem-free
      // walk of the tree this loader already holds. So the floor loop is hoisted
      // here instead: two to-do settings × four bands, from one tree read, and
      // moving the control costs nothing. It is the same walk
      // `validatePublishability` and `buildCourseJson` read, so the cards and
      // the release can never disagree.
      const lessonStatusesByBand = (includeTodoLessons: boolean) =>
        Object.fromEntries(
          PLACEHOLDER_FLOOR_BANDS.map((band) => [
            band,
            collectLessonPublishStatuses(versionTree.sections, {
              includeTodoLessons,
              placeholderFloor: placeholderFloorFromBand(band),
            }),
          ])
        ) as Record<PlaceholderFloorBand, LessonPublishStatuses>;

      // Reconcile-on-load (#1404, #2825): find a Publish left in progress and
      // read it against the Dropbox course.json receipt. Read-only — the
      // banner asks this route's action to reconcile it.
      const [inProgressPublish, preview] = yield* Effect.all(
        [
          readInProgressPublish({
            courseId: course.id,
            courseName: course.name,
          }),
          previewRelease({ courseId: course.id, courseName: course.name }),
        ],
        { concurrency: "unbounded" }
      );

      const pagePosition = (
        position: typeof withTodo,
        includeTodoLessons: boolean
      ) => ({
        courseViewLintCount: position.courseViewLintCount,
        courseViewLints: position.courseViewLints,
        activeClipMockupVideos: position.activeClipMockupVideos,
        invalidLessonCombos: position.invalidLessonCombos,
        incompleteVideos: position.incompleteVideos,
        // The Autofill's candidate rule, on the same terms as the readiness
        // lists, so the page and the run agree on what Publish fills in
        // first. Deliberately NOT folded into Publish Readiness: the Autofill
        // is UI-only, and `cvm course readiness` must not grow a field for it.
        autofill: selectAutofillCandidates(
          versionTree.sections,
          includeTodoLessons
        ),
        lessonStatusesByBand: lessonStatusesByBand(includeTodoLessons),
      });

      const draftMeta = {
        id: draft.id,
        name: draft.name,
        description: draft.description,
        commitState: draft.commitState,
        createdAt: draft.createdAt,
      };
      return {
        course,
        inProgressPublish,
        draft: draftMeta,
        draftHasChanges: draft.hasChanges,
        head:
          head === null
            ? null
            : {
                ...head,
                preview:
                  preview?.headCommitId === head.id
                    ? {
                        liveName: preview.live?.name ?? null,
                        changelog: preview.changelog,
                      }
                    : null,
              },
        revertTarget,
        commitHistory: toCommitHistory(commits),
        previousVersionName: previousVersion?.name ?? null,
        withTodo: pagePosition(withTodo, true),
        withoutTodo: pagePosition(withoutTodo, false),
      };
    }),
});

/**
 * The Commit (`commitFromPublishPage`), and the reconcile of a Publish left in
 * progress (#1404, #2825). Landing or failing it is a compare-and-set on a
 * Commit in progress, so a stale banner or double-click cannot move a Commit
 * that already landed or failed — it just gets a 409.
 */
export const action = makeAction({
  input: "formData",
  errors: {
    PublishNotInProgressError: 409,
    PublishReconcileRefusedError: 409,
  },
  effect: ({ payload, params }) =>
    Effect.gen(function* () {
      const { intent, name, description, commitId, confirmed } = payload as {
        intent?: unknown;
        name?: unknown;
        description?: unknown;
        commitId?: unknown;
        confirmed?: unknown;
      };
      const courseId = params.courseId ?? "";
      if (intent === "commit") {
        return yield* commitFromPublishPage({
          courseId,
          name: typeof name === "string" ? name : "",
          description: typeof description === "string" ? description : "",
        });
      }
      if (intent === "revert") {
        return yield* revertFromPublishPage({
          courseId,
          commitId: typeof commitId === "string" ? commitId : "",
          confirmed: confirmed === "yes",
        });
      }
      if (intent === "reconcile") {
        return { reconciled: yield* reconcilePublish({ courseId }) };
      }
      return yield* Effect.die(data("Unknown intent", { status: 400 }));
    }),
});

export default function Component(props: Route.ComponentProps) {
  const {
    course,
    inProgressPublish,
    previousVersionName,
    draft,
    draftHasChanges,
    head,
    revertTarget,
    commitHistory,
    withTodo,
    withoutTodo,
  } = props.loaderData;
  const { jobs } = useContext(UploadContext);
  const { state, dispatch } = usePublishPageReducer();
  const { bumpLevel, description, includeTodoLessons, publishStarted } = state;

  const { baseSemver, previousWasSemver } = useMemo(
    () => readVersionBase(previousVersionName),
    [previousVersionName]
  );
  const name = selectVersionName(state, baseSemver);
  // The floor, unlike the to-do toggle, is remembered — per Course, so an
  // unlaunched Course and a shipped one never share one setting — and it
  // defaults to announcing nothing, so the first release after this lands
  // behaves exactly as one before it.
  const [floorBand, setFloorBand] = useLocalStorageOneOf<PlaceholderFloorBand>(
    placeholderFloorStorageKey(course.id),
    PLACEHOLDER_FLOOR_BANDS,
    ANNOUNCE_NOTHING_BAND
  );

  // This Course's Publish, a Job the Sidecar runs: one started in this tab,
  // or one still running when the tab was reopened, holds the button and
  // hides the reconcile banner — its Publish is in flight, not cut off. Once
  // it is interrupted, the banner reconciles it.
  const publishJob = latestJobFor(jobs, "publish", course.id);
  const hasActivePublish = !!publishJob && !isFinishedJob(publishJob);
  // This Course's Autofill, the hidden first step of a Publish: a Job the
  // Sidecar runs, with the Publish queued behind it. One still running when
  // the tab was reopened holds the button too.
  const autofillJob = latestJobFor(jobs, "autofill", course.id);
  const hasActiveAutofill = !!autofillJob && !isFinishedJob(autofillJob);
  const publishRunning = hasActivePublish || publishStarted;

  useFocusRevalidate({ enabled: !publishStarted });

  // Bridge: report this Course's Publish Job to the reducer, which re-reads
  // Publish Readiness when it settles.
  useEffect(() => {
    dispatch({ type: "publish-job-observed", running: hasActivePublish });
  }, [hasActivePublish, dispatch]);

  // The warnings and the publish button reflect whichever toggle position is
  // currently selected — flipping the toggle switches them instantly, with no
  // server round-trip.
  const effective = includeTodoLessons ? withTodo : withoutTodo;
  const courseViewLints = effective.courseViewLints;
  const invalidLessonCombos = effective.invalidLessonCombos;
  const incompleteVideos = effective.incompleteVideos;
  // Autofill is untouched by the floor: its candidates are still the shipping
  // Videos missing a description or chapters, so Publish still fills them in
  // on a pre-launch Course.
  const autofill = effective.autofill;
  const lessonStatuses = effective.lessonStatusesByBand[floorBand];
  const blockerLists = {
    courseViewLints,
    activeClipMockupVideos: effective.activeClipMockupVideos,
    incompleteVideos,
    invalidLessonCombos,
  };
  // Only what the Autofill leaves behind blocks the button: the rest is the
  // hidden first step of the Publish itself.
  const remainingBlockers = countBlockers(
    splitAutofillClearable(blockerLists, autofill.candidates).mine
  );

  // The rule lives in a pure function so it can be tested without rendering
  // this page.
  const action = decidePublishAction({
    publishInProgress: inProgressPublish !== null,
    hasBlockers: remainingBlockers > 0,
    hasVersionDescription: description.trim().length > 0,
    autofillRunning: hasActiveAutofill,
    publishRunning,
  });

  const handlePublishHead = (headCommit: HeadCommit) =>
    dispatch({
      type: "publish-head-clicked",
      context: {
        courseId: course.id,
        courseName: course.name,
        placeholders: floorBand,
        commitId: headCommit.id,
        commitName: headCommit.name,
        commitDescription: headCommit.description,
      },
    });

  const hasAutofillWork = autofill.candidates.length > 0;
  const handlePublish = () =>
    dispatch({
      type: "publish-clicked",
      context: {
        courseId: course.id,
        courseName: course.name,
        versionId: draft.id,
        baseSemver,
        placeholders: floorBand,
        hasAutofillWork,
      },
    });

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-3xl mx-auto p-6">
        <div className="mb-6">
          <Link to={`/courses/${course.id}`}>
            <Button variant="ghost" size="sm">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to {course.name}
            </Button>
          </Link>
        </div>

        <h1 className="text-2xl font-bold mb-2">Publish {course.name}</h1>

        {/* Reconcile-on-load banner (#1404, #2825). Suppressed while this
            Course's Publish Job is live — its Publish is in flight, not cut
            off, and lands or fails on its own. An interrupted Publish is
            never re-run on its own (plan §7.2): this banner reconciles it
            against the receipt. */}
        {!hasActivePublish && (
          <PublishReconcileBanner inProgress={inProgressPublish} />
        )}

        {previousVersionName && (
          <p className="text-sm text-muted-foreground mb-6">
            {previousVersionName} <ChevronRight className="inline w-3 h-3" />{" "}
            {name}
          </p>
        )}

        {/* Publish Form */}
        <div className="space-y-4 mb-8">
          <div className="space-y-2">
            <Label>Version</Label>
            <div className="flex items-center gap-3">
              <span className="text-lg font-mono font-semibold">{name}</span>
              <div className="flex gap-1">
                {(["patch", "minor", "major"] as const).map((level) => (
                  <Button
                    key={level}
                    variant={bumpLevel === level ? "default" : "outline"}
                    size="sm"
                    onClick={() =>
                      dispatch({ type: "bump-level-clicked", level })
                    }
                    disabled={publishStarted}
                    className="capitalize"
                  >
                    {level}
                  </Button>
                ))}
              </div>
            </div>
            {previousVersionName && (
              <p className="text-xs text-muted-foreground">
                Previous: {previousVersionName}
                {!previousWasSemver && " (not semver — starting from v0)"}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="version-description">Description *</Label>
            <Textarea
              id="version-description"
              placeholder="Describe what changed in this version..."
              value={description}
              onChange={(e) =>
                dispatch({
                  type: "description-edited",
                  description: e.target.value,
                })
              }
              disabled={publishStarted}
              rows={3}
            />
          </div>
        </div>

        {/* Include to-do lessons toggle */}
        <div className="mb-8 rounded-lg border border-border p-4">
          <div className="flex items-start gap-3">
            <Checkbox
              id="include-todo"
              checked={includeTodoLessons}
              onCheckedChange={(checked) =>
                dispatch({
                  type: "include-todo-toggled",
                  checked: checked === true,
                })
              }
              disabled={publishStarted}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="include-todo" className="font-medium">
                Include lessons marked to-do
              </Label>
              <p className="text-sm text-muted-foreground">
                {includeTodoLessons
                  ? "Every lesson will publish — including lessons still marked to-do, which may be unreviewed. They are exported, mirrored to the team's Dropbox, and listed in course.json exactly like finished lessons."
                  : "Lessons still marked to-do are withheld from this publish: omitted from the current course.json and its immutable Dropbox bundle. Earlier bundles stay intact for rollback. Sections left with no remaining lessons disappear from the current manifest. Nothing is lost because every lesson stays saved in full in the Published Commit, and turning this back on and republishing restores it."}
              </p>
            </div>
          </div>
        </div>

        <PlaceholderFloorPanel
          band={floorBand}
          onBandChange={setFloorBand}
          disabled={publishStarted}
          statuses={lessonStatuses}
        />

        <PublishBlockers
          lists={blockerLists}
          candidates={autofill.candidates}
        />

        {/* One press: Commit and Publish fills in what the Autofill can
            first, Commits the Draft, then publishes that Commit. */}
        {action.kind !== "hidden" && (
          <div className="mb-8 space-y-2">
            <Button
              onClick={handlePublish}
              disabled={!action.enabled}
              className="w-full"
              size="lg"
            >
              {action.label}
            </Button>
            <p className="text-xs text-muted-foreground">
              Commits the Draft as {name}, then publishes that Commit.
            </p>
            {hasAutofillWork && (
              <p className="text-xs text-muted-foreground">
                It first fills in the missing SEO descriptions and chapters of{" "}
                {autofill.candidates.length}{" "}
                {autofill.candidates.length === 1 ? "video" : "videos"} in the
                Draft. It never overwrites what you wrote.
              </p>
            )}
            {autofill.skipped.length > 0 && (
              <AutofillSkipList skipped={autofill.skipped} />
            )}
          </div>
        )}

        <HeadCommitPanel
          head={head}
          includeTodoLessons={includeTodoLessons}
          publishInProgress={inProgressPublish !== null}
          autofillRunning={hasActiveAutofill}
          publishRunning={publishRunning}
          onPublish={handlePublishHead}
        />

        <RevertPanel
          target={revertTarget}
          draftHasChanges={draftHasChanges}
          publishInProgress={inProgressPublish !== null}
          publishRunning={publishRunning}
        />

        <CommitPanel
          description={description}
          publishRunning={publishRunning}
        />

        <CommitHistoryPanel commits={commitHistory} />
      </div>
    </div>
  );
}
