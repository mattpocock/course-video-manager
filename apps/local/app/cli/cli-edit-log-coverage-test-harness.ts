import { eq } from "drizzle-orm";
import { type Context, Effect } from "effect";
import * as schema from "@/db/schema";
import { AgentSessionOperationsService } from "@/services/db-agent-session-operations.server";
import { ClipMockupCommentOperationsService } from "@/services/db-clip-mockup-comment-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CourseWriteService } from "@/services/course-write-service";
import { DiagramOperationsService } from "@/services/db-diagram-operations.server";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { OverlayOperationsService } from "@/services/db-overlay-operations.server";
import { PitchOperationsService } from "@/services/db-pitch-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { PostingQueueOperationsService } from "@/services/db-posting-queue-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { CourseMemberOperationsService } from "@cvm/core/services/db-course-member-operations.server";
import { EditLogService } from "@cvm/core/services/edit-log.server";
import type { TestDb } from "@/test-utils/test-db";
import type { RemoteServices } from "./rpc-layer";
import { CliBranch } from "./branch-flag";
import { seedWrite, type WriteSeed } from "./cli-write-test-harness";

export interface World extends WriteSeed {
  draftId: string;
  clipId: string;
  chapterId: string;
  mockupId: string;
  commentId: string;
  overlayId: string;
  goalId: string;
  otherGoalId: string;
  diagramId: string;
  snapshotId: string;
  snapshotHash: string;
  shortId: string;
}

const scene = (x: number) => ({
  store: { "shape:a": { id: "a", x } },
  schema: { schemaVersion: 2 },
});

const first = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("fixture row missing");
  return row;
};

export const buildWorld = (db: TestDb) =>
  Effect.gen(function* () {
    const s = yield* Effect.promise(() => seedWrite(db));
    const draft = yield* Effect.promise(() =>
      first(
        db
          .select()
          .from(schema.commits)
          .where(eq(schema.commits.repoId, s.courseId))
      )
    );
    const mockup = yield* Effect.promise(() =>
      first(
        db
          .insert(schema.clipMockups)
          .values({
            videoId: s.lessonVideoId,
            line: "Say this",
            imagePath: "mock.png",
            order: "a0",
          })
          .returning()
      )
    );
    const clips = yield* ClipOperationsService;
    yield* clips.createClip({
      videoId: s.lessonVideoId,
      videoFilename: "take.mp4",
      sourceStartTime: 0,
      sourceEndTime: 10,
      text: "hello there world",
      transcriptWords: [],
      beforeItemId: null,
    });
    yield* clips.createChapterAtItem(s.lessonVideoId, "Part one", null);
    const clip = yield* Effect.promise(() =>
      first(db.select().from(schema.clips))
    );
    const chapter = yield* Effect.promise(() =>
      first(db.select().from(schema.chapters))
    );
    yield* Effect.promise(() =>
      db.update(schema.clips).set({ scene: "Camera" })
    );
    const comment =
      yield* (yield* ClipMockupCommentOperationsService).createClipMockupComment(
        { type: "clip-mockup", id: mockup.id },
        "Tighter"
      );
    const overlay = yield* (yield* OverlayOperationsService).createOverlay({
      clipId: clip.id,
      at: 0,
      durationInSeconds: 1,
      title: "Overlay",
      description: "An overlay",
    });
    const goals = yield* LearningGoalOperationsService;
    const goal = yield* goals.createLearningGoal(draft.id, s.lessonId);
    const otherGoal = yield* goals.createLearningGoal(draft.id, s.lessonId);
    const { diagram } =
      yield* (yield* DiagramOperationsService).createDiagramFromSnapshots({
        scenes: [scene(1)],
      });
    const snapshot = yield* Effect.promise(() =>
      first(
        db
          .select()
          .from(schema.diagramSnapshots)
          .where(eq(schema.diagramSnapshots.diagramId, diagram.id))
      )
    );
    const short = yield* Effect.promise(() =>
      first(
        db
          .insert(schema.videos)
          .values({
            title: "A short worth posting",
            description: "Why it matters",
            originalFootagePath: "",
            format: "short",
          })
          .returning()
      )
    );
    return {
      ...s,
      draftId: draft.id,
      clipId: clip.id,
      chapterId: chapter.id,
      mockupId: mockup.id,
      commentId: comment.id,
      overlayId: overlay.id,
      goalId: goal.id,
      otherGoalId: otherGoal.id,
      diagramId: diagram.id,
      snapshotId: snapshot.id,
      snapshotHash: snapshot.contentHash,
      shortId: short.id,
    } satisfies World;
  });

export type Write = {
  readonly setup?: (
    w: World
  ) => Effect.Effect<unknown, unknown, RemoteServices>;
  readonly write: (w: World) => Effect.Effect<unknown, unknown, RemoteServices>;
};

const clip = ClipOperationsService;
const lessons = LessonSectionOperationsService;
const videos = VideoOperationsService;
const goals = LearningGoalOperationsService;
const queue = PostingQueueOperationsService;
const members = CourseMemberOperationsService;
const mockups = ClipMockupOperationsService;
const comments = ClipMockupCommentOperationsService;
const now = 1_800_000_000_000;

const call =
  <I extends RemoteServices, S, A, E>(
    tag: Context.Tag<I, S>,
    f: (service: S, w: World) => Effect.Effect<A, E, RemoteServices>
  ) =>
  (w: World) =>
    Effect.flatMap(tag, (service) => f(service, w));

const addMember = call(members, (m, w) =>
  m.addMember({ courseId: w.courseId, person: "member" })
);

export const PERSON = {
  id: "user_member",
  name: "member",
  displayName: "A Member",
  kind: "person" as const,
};

export const WRITES: Record<string, Write> = {
  "/rpc/edit-log/recordVideoFileEdit": {
    write: call(EditLogService, (e, w) =>
      e.recordVideoFileEdit(w.lessonVideoId, "create")
    ),
  },
  "/rpc/course/setPlacement": {
    write: call(PlanningDiagramOperationsService, (p, w) =>
      p.setPlacement(w.courseId, "lesson", w.lessonId, { x: 1, y: 2 })
    ),
  },
  "/rpc/course/setSectionColour": {
    write: call(PlanningDiagramOperationsService, (p, w) =>
      p.setSectionColour(w.courseId, w.draftSectionId, "green")
    ),
  },
  "/rpc/course/updateCourseRole": {
    write: call(CourseOperationsService, (c, w) =>
      c.updateCourseRole({ repoId: w.courseId, role: "internal" })
    ),
  },
  "/rpc/course-member/addMember": { write: addMember },
  "/rpc/course-member/setMemberRights": {
    setup: addMember,
    write: call(members, (m, w) =>
      m.setMemberRights({
        courseId: w.courseId,
        person: "member",
        canMerge: true,
      })
    ),
  },
  "/rpc/course-member/removeMember": {
    setup: addMember,
    write: call(members, (m, w) =>
      m.removeMember({ courseId: w.courseId, person: "member" })
    ),
  },
  "/rpc/commit/commitDraft": {
    write: call(CommitOperationsService, (c, w) =>
      c.commitDraft({ courseId: w.courseId, name: "v1", description: "" })
    ),
  },
  "/rpc/branch/updateFromMain": {
    setup: (w) =>
      Effect.gen(function* () {
        const commits = yield* CommitOperationsService;
        yield* commits.commitDraft({
          courseId: w.courseId,
          name: "v1",
          description: "",
        });
        yield* Effect.flatMap(BranchOperationsService, (b) =>
          b.createBranch(w.courseId, "work")
        );
        yield* Effect.flatMap(lessons, (l) =>
          l.updateSectionTitle(w.draftSectionId, "01-renamed", "unchecked")
        );
        yield* commits.commitDraft({
          courseId: w.courseId,
          name: "v2",
          description: "",
        });
      }),
    write: (w) =>
      Effect.flatMap(BranchOperationsService, (b) =>
        b.updateFromMain(w.courseId)
      ).pipe(Effect.locally(CliBranch, { name: "work", echoes: [] })),
  },
  "/rpc/commit/revertHeadCommit": {
    setup: call(CommitOperationsService, (c, w) =>
      Effect.zipRight(
        c.commitDraft({ courseId: w.courseId, name: "v1", description: "" }),
        c.commitDraft({ courseId: w.courseId, name: "v2", description: "" })
      )
    ),
    write: call(CommitOperationsService, (c, w) =>
      c.revertHeadCommit({ courseId: w.courseId })
    ),
  },
  "/rpc/section/createSections": {
    write: call(lessons, (l, w) =>
      l.createSections({
        sections: [{ sectionPathWithNumber: "02-next", sectionNumber: 2 }],
        commitId: w.draftId,
      })
    ),
  },
  "/rpc/section/updateSectionTitle": {
    write: call(lessons, (l, w) =>
      l.updateSectionTitle(w.draftSectionId, "01-renamed", "unchecked")
    ),
  },
  "/rpc/section/archiveSection": {
    write: call(lessons, (l, w) => l.archiveSection(w.draftSectionId)),
  },
  "/rpc/section/batchUpdateSectionOrders": {
    write: call(lessons, (l, w) =>
      l.batchUpdateSectionOrders(
        [{ id: w.draftSectionId, order: 5 }],
        [w.draftSectionId]
      )
    ),
  },
  "/rpc/learning-goal/createLearningGoal": {
    write: call(goals, (g, w) => g.createLearningGoal(w.draftId)),
  },
  "/rpc/learning-goal/updateLearningGoal": {
    write: call(goals, (g, w) =>
      g.updateLearningGoal(w.goalId, { title: "Knows" })
    ),
  },
  "/rpc/learning-goal/setLearningGoalLesson": {
    write: call(goals, (g, w) => g.setLearningGoalLesson(w.goalId, null)),
  },
  "/rpc/learning-goal/moveLearningGoal": {
    write: call(goals, (g, w) => g.moveLearningGoal(w.otherGoalId, w.goalId)),
  },
  "/rpc/learning-goal/deleteLearningGoal": {
    write: call(goals, (g, w) => g.deleteLearningGoal(w.goalId)),
  },
  "/rpc/learning-goal/addDependency": {
    write: call(LearningGoalDependencyOperationsService, (d, w) =>
      d.addDependency(w.goalId, w.otherGoalId)
    ),
  },
  "/rpc/learning-goal/removeDependency": {
    setup: call(LearningGoalDependencyOperationsService, (d, w) =>
      d.addDependency(w.goalId, w.otherGoalId)
    ),
    write: call(LearningGoalDependencyOperationsService, (d, w) =>
      d.removeDependency(w.goalId, w.otherGoalId)
    ),
  },
  "/rpc/lesson/createLesson": {
    write: call(lessons, (l, w) =>
      l.createLesson(w.draftSectionId, { title: "Next", order: 2 })
    ),
  },
  "/rpc/lesson/updateLesson": {
    write: call(lessons, (l, w) =>
      l.updateLesson(w.lessonId, { title: "Renamed" }, "unchecked")
    ),
  },
  "/rpc/lesson/batchUpdateLessonOrders": {
    write: call(lessons, (l, w) =>
      l.batchUpdateLessonOrders([{ id: w.lessonId, order: 3 }], [w.lessonId])
    ),
  },
  "/rpc/lesson/deleteLesson": {
    write: call(lessons, (l, w) => l.deleteLesson(w.lessonId)),
  },
  "/rpc/lesson/unarchiveLesson": {
    setup: call(lessons, (l, w) => l.deleteLesson(w.lessonId)),
    write: call(lessons, (l, w) => l.unarchiveLesson(w.lessonId)),
  },
  "/rpc/lesson/moveToSection": {
    setup: call(lessons, (l, w) =>
      l.createSections({
        sections: [{ sectionPathWithNumber: "02-next", sectionNumber: 2 }],
        commitId: w.draftId,
      })
    ),
    write: (w) =>
      Effect.gen(function* () {
        const sections = yield* (yield* lessons).getSectionsByDraftOrCommitId(
          w.draftId
        );
        const target = sections.find((x) => x.id !== w.draftSectionId);
        return yield* (yield* CourseWriteService).moveToSection(
          w.lessonId,
          target?.id ?? ""
        );
      }),
  },
  "/rpc/video/createVideo": {
    write: call(videos, (v, w) =>
      v.createVideo(w.lessonId, { title: "second", originalFootagePath: "" })
    ),
  },
  "/rpc/video/createStandaloneVideo": {
    write: call(videos, (v) =>
      v.createStandaloneVideo({ title: "fresh", format: "landscape" })
    ),
  },
  "/rpc/video/createShortFromRanges": {
    write: call(videos, (v, w) =>
      v.createShortFromRanges({
        name: "A short",
        parts: [
          {
            kind: "copy",
            clipId: w.clipId,
            sourceStartTime: 0,
            sourceEndTime: 5,
          },
        ],
      })
    ),
  },
  "/rpc/video/linkVideoToPitch": {
    write: call(videos, (v, w) =>
      v.linkVideoToPitch({
        videoId: w.standaloneActiveId,
        pitchId: w.pitchActiveId,
      })
    ),
  },
  "/rpc/video/moveVideoToLesson": {
    write: call(videos, (v, w) =>
      v.moveVideoToLesson({
        videoId: w.standaloneActiveId,
        lessonId: w.lessonId,
      })
    ),
  },
  "/rpc/video/updateVideoTitle": {
    write: call(videos, (v, w) =>
      v.updateVideoTitle({
        videoId: w.lessonVideoId,
        title: "t",
        expectedRev: "unchecked",
      })
    ),
  },
  "/rpc/video/updateVideoBody": {
    write: call(videos, (v, w) =>
      v.updateVideoBody({
        videoId: w.lessonVideoId,
        body: "b",
        expectedRev: "unchecked",
      })
    ),
  },
  "/rpc/video/updateVideoDescription": {
    write: call(videos, (v, w) =>
      v.updateVideoDescription({
        videoId: w.lessonVideoId,
        description: "d",
        expectedRev: "unchecked",
      })
    ),
  },
  "/rpc/video/updateVideoSetupInstructions": {
    write: call(videos, (v, w) =>
      v.updateVideoSetupInstructions({
        videoId: w.lessonVideoId,
        setupInstructions: "s",
        expectedRev: "unchecked",
      })
    ),
  },
  "/rpc/video/updateVideoFields": {
    write: call(videos, (v, w) =>
      v.updateVideoFields({
        videoId: w.lessonVideoId,
        fields: { title: "f" },
        expectedRev: "unchecked",
      })
    ),
  },
  "/rpc/video/updateVideoFormat": {
    write: call(videos, (v, w) =>
      v.updateVideoFormat({
        videoId: w.lessonVideoId,
        format: "short",
        expectedRev: "unchecked",
      })
    ),
  },
  "/rpc/video/deleteVideo": {
    write: call(videos, (v, w) => v.deleteVideo(w.lessonVideoId)),
  },
  "/rpc/video/unarchiveVideo": {
    write: call(videos, (v, w) => v.unarchiveVideo(w.standaloneArchivedId)),
  },
  "/rpc/agent-session/setVideoAgentSessions": {
    write: call(AgentSessionOperationsService, (a, w) =>
      a.setVideoAgentSessions(w.lessonVideoId, [
        {
          sourceSessionId: "s",
          entries: [{ kind: "userPrompt", text: "go", wallClockMs: now }],
        },
      ])
    ),
  },
  "/rpc/agent-session/clearVideoAgentSessions": {
    write: call(AgentSessionOperationsService, (a, w) =>
      a.clearVideoAgentSessions(w.lessonVideoId)
    ),
  },
  "/rpc/clip/createClip": {
    write: call(clip, (c, w) =>
      c.createClip({
        videoId: w.lessonVideoId,
        videoFilename: "take.mp4",
        sourceStartTime: 10,
        sourceEndTime: 20,
        text: "more",
        transcriptWords: [],
        beforeItemId: null,
      })
    ),
  },
  "/rpc/clip/updateClip": {
    write: call(clip, (c, w) => c.updateClip(w.clipId, { text: "new text" })),
  },
  "/rpc/clip/retimeClip": {
    write: call(clip, (c, w) =>
      c.retimeClip(w.clipId, { sourceStartTime: 1, sourceEndTime: 9 })
    ),
  },
  "/rpc/clip/splitClip": {
    write: call(clip, (c, w) =>
      c.splitClip(w.clipId, { kind: "source", seconds: 5 })
    ),
  },
  "/rpc/clip/setClipZoom": {
    write: call(clip, (c, w) => c.setClipZoom(w.clipId, "subtle")),
  },
  "/rpc/clip/moveClipToPosition": {
    write: call(clip, (c, w) => c.moveClipToPosition(w.clipId, null)),
  },
  "/rpc/clip/moveClipToVideo": {
    setup: call(OverlayOperationsService, (o, w) =>
      o.deleteOverlay(w.overlayId)
    ),
    write: call(clip, (c, w) =>
      c.moveClipToVideo(w.clipId, w.standaloneActiveId, null)
    ),
  },
  "/rpc/clip/archiveClip": {
    write: call(clip, (c, w) => c.archiveClip(w.clipId)),
  },
  "/rpc/clip/restoreClip": {
    setup: call(clip, (c, w) => c.archiveClip(w.clipId)),
    write: call(clip, (c, w) => c.restoreClip(w.clipId)),
  },
  "/rpc/clip/replaceTranscriptWords": {
    write: call(clip, (c, w) =>
      c.replaceTranscriptWords(w.clipId, [{ start: 0, end: 1, text: "hello" }])
    ),
  },
  "/rpc/clip/setClipText": {
    write: call(clip, (c, w) => c.setClipText(w.clipId, "said")),
  },
  "/rpc/clip/setClipLayers": {
    write: call(clip, (c, w) =>
      c.setClipLayers([w.clipId], [{ kind: "scene", volume: 0.5 }])
    ),
  },
  "/rpc/chapter/createChapterAtItem": {
    write: call(clip, (c, w) =>
      c.createChapterAtItem(w.lessonVideoId, "Two", null)
    ),
  },
  "/rpc/chapter/updateChapter": {
    write: call(clip, (c, w) =>
      c.updateChapter(w.chapterId, { name: "One" }, "unchecked")
    ),
  },
  "/rpc/chapter/moveChapterToPosition": {
    write: call(clip, (c, w) => c.moveChapterToPosition(w.chapterId, null)),
  },
  "/rpc/chapter/archiveChapter": {
    write: call(clip, (c, w) => c.archiveChapter(w.chapterId)),
  },
  "/rpc/chapter/linkChapterLearningGoals": {
    write: call(clip, (c, w) =>
      c.linkChapterLearningGoals(w.chapterId, [w.goalId])
    ),
  },
  "/rpc/chapter/unlinkChapterLearningGoals": {
    setup: call(clip, (c, w) =>
      c.linkChapterLearningGoals(w.chapterId, [w.goalId])
    ),
    write: call(clip, (c, w) =>
      c.unlinkChapterLearningGoals(w.chapterId, [w.goalId])
    ),
  },
  "/rpc/overlay/createOverlay": {
    write: call(OverlayOperationsService, (o, w) =>
      o.createOverlay({
        clipId: w.clipId,
        at: 2,
        durationInSeconds: 1,
        title: "Another",
        description: "",
      })
    ),
  },
  "/rpc/overlay/updateOverlay": {
    write: call(OverlayOperationsService, (o, w) =>
      o.updateOverlay(w.overlayId, { title: "Renamed" })
    ),
  },
  "/rpc/overlay/deleteOverlay": {
    write: call(OverlayOperationsService, (o, w) =>
      o.deleteOverlay(w.overlayId)
    ),
  },
  "/rpc/clip-mockup/createClipMockups": {
    write: call(mockups, (m, w) =>
      m.createClipMockups(w.lessonVideoId, [{ type: "chapter", name: "Act" }], {
        type: "end",
      })
    ),
  },
  "/rpc/clip-mockup/updateClipMockups": {
    write: call(mockups, (m, w) =>
      m.updateClipMockups([
        { id: w.mockupId, say: { line: "Other" }, expectedRev: "unchecked" },
      ])
    ),
  },
  "/rpc/clip-mockup/moveClipMockup": {
    write: call(mockups, (m, w) =>
      m.moveClipMockup(w.mockupId, { type: "end" })
    ),
  },
  "/rpc/clip-mockup/archiveClipMockups": {
    write: call(mockups, (m, w) => m.archiveClipMockups([w.mockupId])),
  },
  "/rpc/clip-mockup/clearAnimatic": {
    write: call(mockups, (m, w) => m.clearAnimatic(w.lessonVideoId)),
  },
  "/rpc/clip-mockup-comment/createClipMockupComment": {
    write: call(comments, (c, w) =>
      c.createClipMockupComment({ type: "chapter", id: w.chapterId }, "Slower")
    ),
  },
  "/rpc/clip-mockup-comment/updateClipMockupComment": {
    write: call(comments, (c, w) =>
      c.updateClipMockupComment(w.commentId, { body: "Faster" })
    ),
  },
  "/rpc/clip-mockup-comment/deleteClipMockupComment": {
    write: call(comments, (c, w) => c.deleteClipMockupComment(w.commentId)),
  },
  "/rpc/pitch/createPitch": {
    write: call(PitchOperationsService, (p) =>
      p.createPitch({ title: "New idea" })
    ),
  },
  "/rpc/pitch/updatePitch": {
    write: call(PitchOperationsService, (p, w) =>
      p.updatePitch(w.pitchActiveId, { title: "Sharper idea" }, "unchecked")
    ),
  },
  "/rpc/short/postShorts": {
    write: call(queue, (q, w) =>
      q.postShorts({ videoIds: [w.shortId], dryRun: false, now })
    ),
  },
  "/rpc/short/moveShort": {
    setup: call(queue, (q, w) =>
      q.postShorts({ videoIds: [w.shortId], dryRun: false, now })
    ),
    write: call(queue, (q, w) =>
      q.moveShort({ videoId: w.shortId, to: { kind: "top" } })
    ),
  },
  "/rpc/short/unqueueShorts": {
    setup: call(queue, (q, w) =>
      q.postShorts({ videoIds: [w.shortId], dryRun: false, now })
    ),
    write: call(queue, (q, w) =>
      q.unqueueShorts({ videoIds: [w.shortId], now })
    ),
  },
  "/rpc/diagram/createDiagramFromSnapshots": {
    write: call(DiagramOperationsService, (d) =>
      d.createDiagramFromSnapshots({ scenes: [scene(2)] })
    ),
  },
  "/rpc/diagram/addSnapshotToHead": {
    write: call(DiagramOperationsService, (d, w) =>
      d.addSnapshotToHead(w.diagramId, scene(3))
    ),
  },
  "/rpc/diagram/updateSnapshot": {
    write: call(DiagramOperationsService, (d, w) =>
      d.updateSnapshot(w.snapshotId, scene(4), {
        expectedContentHash: w.snapshotHash,
      })
    ),
  },
  "/rpc/diagram/updateDiagram": {
    write: call(DiagramOperationsService, (d, w) =>
      d.updateDiagram(w.diagramId, { name: "Flow" })
    ),
  },
};
