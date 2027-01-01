import { shortCommitId } from "@cvm/core/services/commit-short-id";
import {
  commitMessageBody,
  commitMessageSummary,
} from "@cvm/core/services/commit-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useFocusRevalidate } from "@/hooks/use-focus-revalidate";
import { UploadContext } from "@/features/upload-manager/upload-context";
import { isFinishedJob } from "@/features/jobs/jobs-reducer";
import { latestJobFor } from "@/features/jobs/jobs-selectors";
import {
  HeadCommitPanel,
  type HeadCommit,
} from "@/features/publish/head-commit-panel";
import { PublishBlockers } from "@/features/publish/publish-blockers";
import { PublishReconcileBanner } from "@/features/publish/publish-reconcile-banner";
import { PlaceholderFloorPanel } from "@/features/publish/placeholder-floor-panel";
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
import { CoursePublishReadService } from "@/services/course-publish-reads";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import {
  readInProgressPublish,
  reconcilePublish,
} from "@/services/publish-reconcile.server";
import {
  isCommit,
  publishStatusOf,
  type Commit,
} from "@cvm/core/services/commit";
import { previewRelease } from "@/services/publish-preview.server";
import { CommitHistoryPanel } from "@/features/publish/commit-history-panel";
import {
  mainHeadCommitOf,
  toCommitHistory,
} from "@/features/publish/commit-history";
import { mainHeadOf } from "@/services/main-head.server";
import { revertFromCommitList } from "@/services/publish-page-revert.server";
import { makeAction, makeLoader } from "@/services/route-action.server";
import { Effect } from "effect";
import { ArrowLeft } from "lucide-react";
import { useContext, useEffect } from "react";
import { data, Link } from "react-router";
import type { Route } from "./+types/_app.courses.$courseId.publish";

const readMainHead = Effect.fn("readMainHead")(function* (
  headCommit: Commit | null
) {
  if (headCommit === null) {
    return { headTree: null, readiness: null, head: null };
  }
  const commitOps = yield* CommitOperationsService;
  const publishService = yield* CoursePublishReadService;
  const headTree = yield* commitOps.getVersionWithSections(headCommit.id);
  const readiness =
    yield* publishService.validatePublishabilityOfTree(headTree);
  const head = {
    id: headCommit.id,
    shortId: shortCommitId(headCommit.id),
    name: commitMessageSummary(headCommit.message),
    description: commitMessageBody(headCommit.message),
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
  return { headTree, readiness, head };
});

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const commitOps = yield* CommitOperationsService;

      const courseId = params.courseId ?? "";
      const [course, allVersions, mainHead] = yield* Effect.all(
        [
          courseOps.getCourseById(courseId),
          commitOps.getDraftAndCommits(courseId),
          mainHeadOf(courseId),
        ],
        { concurrency: "unbounded" }
      );

      const commits = allVersions.filter(isCommit);
      const { headTree, readiness, head } = yield* readMainHead(
        mainHeadCommitOf(commits, mainHead)
      );

      const lessonStatusesByBand = (includeTodoLessons: boolean) =>
        Object.fromEntries(
          PLACEHOLDER_FLOOR_BANDS.map((band) => [
            band,
            collectLessonPublishStatuses(headTree?.sections ?? [], {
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
        position: NonNullable<typeof readiness>["withTodo"] | null,
        includeTodoLessons: boolean
      ) => ({
        courseViewLints: position?.courseViewLints ?? [],
        activeClipMockupVideos: position?.activeClipMockupVideos ?? [],
        invalidLessonCombos: position?.invalidLessonCombos ?? [],
        incompleteVideos: position?.incompleteVideos ?? [],
        lessonStatusesByBand: lessonStatusesByBand(includeTodoLessons),
      });

      return {
        course,
        inProgressPublish,
        head:
          head === null
            ? null
            : {
                ...head,
                preview:
                  preview?.headCommitId === head.id
                    ? {
                        liveName:
                          preview.live === null
                            ? null
                            : `${preview.live.name} (${shortCommitId(preview.live.id)})`,
                        changelog: preview.changelog,
                      }
                    : null,
              },
        commitHistory: toCommitHistory(commits, mainHead),
        withTodo: pagePosition(readiness?.withTodo ?? null, true),
        withoutTodo: pagePosition(readiness?.withoutTodo ?? null, false),
      };
    }),
});

/**
 * A Revert from the Commit list, and the reconcile of a Publish left in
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
      const { intent, commitId, confirmed } = payload as {
        intent?: unknown;
        commitId?: unknown;
        confirmed?: unknown;
      };
      const courseId = params.courseId ?? "";
      if (intent === "revert") {
        return yield* revertFromCommitList({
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
    head,
    commitHistory,
    withTodo,
    withoutTodo,
  } = props.loaderData;
  const { jobs } = useContext(UploadContext);
  const { state, dispatch } = usePublishPageReducer();
  const { includeTodoLessons, publishStarted } = state;

  const [floorBand, setFloorBand] = useLocalStorageOneOf<PlaceholderFloorBand>(
    placeholderFloorStorageKey(course.id),
    PLACEHOLDER_FLOOR_BANDS,
    ANNOUNCE_NOTHING_BAND
  );

  const publishJob = latestJobFor(jobs, "publish", course.id);
  const hasActivePublish = !!publishJob && !isFinishedJob(publishJob);
  const autofillJob = latestJobFor(jobs, "autofill", course.id);
  const hasActiveAutofill = !!autofillJob && !isFinishedJob(autofillJob);
  const publishRunning = hasActivePublish || publishStarted;

  useFocusRevalidate({ enabled: !publishStarted });

  useEffect(() => {
    dispatch({ type: "publish-job-observed", running: hasActivePublish });
  }, [hasActivePublish, dispatch]);

  const effective = includeTodoLessons ? withTodo : withoutTodo;
  const lessonStatuses = effective.lessonStatusesByBand[floorBand];
  const blockerLists = {
    courseViewLints: effective.courseViewLints,
    activeClipMockupVideos: effective.activeClipMockupVideos,
    incompleteVideos: effective.incompleteVideos,
    invalidLessonCombos: effective.invalidLessonCombos,
  };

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

        {!hasActivePublish && (
          <PublishReconcileBanner inProgress={inProgressPublish} />
        )}

        <p className="text-sm text-muted-foreground mb-6">
          {head === null
            ? "main is empty: nothing to Publish until a Change Request merges."
            : `Publishes main's head Commit, ${head.name}, as it stands. Changes reach main by merging a Change Request.`}
        </p>

        {head !== null && (
          <>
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

            <PublishBlockers lists={blockerLists} candidates={[]} />
          </>
        )}

        <HeadCommitPanel
          head={head}
          includeTodoLessons={includeTodoLessons}
          publishInProgress={inProgressPublish !== null}
          autofillRunning={hasActiveAutofill}
          publishRunning={publishRunning}
          onPublish={handlePublishHead}
        />

        <CommitHistoryPanel courseId={course.id} commits={commitHistory} />
      </div>
    </div>
  );
}
