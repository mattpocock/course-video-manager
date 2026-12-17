import { Either, Option, Schema } from "effect";
import { withBranch } from "@/features/branch-bar/branch-param";
import { announceBranchWrite } from "@/features/branch-bar/branch-writes";
import { httpRequest } from "@/packages/http";
import type {
  DependencyWriteAnswer,
  GoalDatabase,
  GoalWriteAnswer,
  SectionWrite,
  SectionWriteAnswer,
} from "@/packages/planning-diagram/database-store";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import { staleWriteMessage } from "@/services/stale-write-message";
import { VERSION_NOT_DRAFT_MESSAGE } from "@/services/version-not-draft-message";

export interface PlanningDraft {
  id: string;
  maxSectionOrder: number;
  sectionRevs: Readonly<Record<string, number>>;
  lessonRevs: Readonly<Record<string, number>>;
}

const Answer = Schema.Union(
  Schema.Struct({
    ok: Schema.Literal(true),
    refusedLoops: Schema.optional(Schema.Array(Schema.Array(Schema.String))),
  }),
  Schema.Struct({ ok: Schema.Literal(false), refused: Schema.String })
);

const DependencyAnswer = Schema.Union(
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct({ ok: Schema.Literal(false), refused: Schema.String }),
  Schema.Struct({
    ok: Schema.Literal(false),
    loop: Schema.Array(Schema.String),
  })
);

const Refusal = Schema.Struct({ refused: Schema.String });
const CreatedSection = Schema.Struct({ sectionId: Schema.String });
const CreatedLesson = Schema.Struct({ lessonId: Schema.String });
const Renamed = Schema.Struct({ rev: Schema.Number });

function courseEditorEvent(
  write: SectionWrite,
  draft: PlanningDraft,
  rev: (write: RevCheckedWrite) => number
): CourseEditorEvent {
  switch (write.type) {
    case "add-section":
      return {
        type: "create-section",
        commitId: draft.id,
        title: write.section.title,
        maxOrder: draft.maxSectionOrder,
        ...(write.adjacentSectionId === undefined
          ? {}
          : {
              adjacentSectionId: write.adjacentSectionId,
              position: write.position ?? "after",
            }),
      };
    case "add-lesson":
      return {
        type: "add-lesson",
        sectionId: write.lesson.sectionId,
        title: write.lesson.title,
      };
    case "reorder-sections":
      return { type: "reorder-sections", sectionIds: write.sectionIds };
    case "reorder-lessons":
      return {
        type: "reorder-lessons",
        sectionId: write.sectionId,
        lessonIds: write.lessonIds,
      };
    case "move-lesson-to-section":
      return {
        type: "move-lesson-to-section",
        lessonId: write.lessonId,
        targetSectionId: write.targetSectionId,
        beforeLessonId: null,
      };
    case "rename-section":
      return {
        type: "update-section-name",
        sectionId: write.sectionId,
        title: write.title,
        expectedRev: rev(write),
      };
    case "rename-lesson":
      return {
        type: "update-lesson-title",
        lessonId: write.lessonId,
        title: write.title,
        expectedRev: rev(write),
      };
    case "delete-lesson":
      return {
        type: "delete-lesson",
        lessonId: write.lessonId,
        refuseIfHasVideos: true,
      };
    case "set-lesson-priority":
      return {
        type: "update-lesson-priority",
        lessonId: write.lessonId,
        priority: write.priority,
        expectedRev: rev(write),
      };
    case "set-lesson-dependencies":
      return {
        type: "update-lesson-dependencies",
        lessonId: write.lessonId,
        dependencies: [...write.dependencies],
        expectedRev: rev(write),
      };
  }
}

type RevCheckedWrite = Extract<
  SectionWrite,
  {
    type:
      | "rename-section"
      | "rename-lesson"
      | "set-lesson-priority"
      | "set-lesson-dependencies";
  }
>;

const isRevChecked = (write: SectionWrite): write is RevCheckedWrite =>
  write.type === "rename-section" ||
  write.type === "rename-lesson" ||
  write.type === "set-lesson-priority" ||
  write.type === "set-lesson-dependencies";

const rowKey = (write: RevCheckedWrite) =>
  write.type === "rename-section"
    ? `section:${write.sectionId}`
    : `lesson:${write.lessonId}`;

const LESSON_WRITES: ReadonlySet<SectionWrite["type"]> = new Set([
  "rename-lesson",
  "set-lesson-priority",
  "delete-lesson",
  "set-lesson-dependencies",
  "reorder-lessons",
  "move-lesson-to-section",
]);

const refusedRowNoun = (write: SectionWrite) =>
  LESSON_WRITES.has(write.type) ? "Lesson" : "Section";

export function planningGoalDatabase(
  courseId: string,
  draft: () => PlanningDraft | null,
  branchParam: string | null = null
): GoalDatabase {
  const course = `/api/courses/${encodeURIComponent(courseId)}`;
  const onBranch = (path: string) => withBranch(path, branchParam);
  const url = onBranch(`${course}/planning-goals`);
  const send = async (to: string, init: RequestInit) => {
    const response = await httpRequest(to, init);
    if (response.ok) announceBranchWrite();
    return response;
  };
  const answeredRevs = new Map<string, number>();
  const readRev = (write: RevCheckedWrite) => {
    const current = draft();
    return write.type === "rename-section"
      ? current?.sectionRevs[write.sectionId]
      : current?.lessonRevs[write.lessonId];
  };
  const rev = (write: RevCheckedWrite) =>
    Math.max(readRev(write) ?? 0, answeredRevs.get(rowKey(write)) ?? 0);
  return {
    async writeDependency(write): Promise<DependencyWriteAnswer> {
      const response = await send(onBranch(`${course}/planning-dependencies`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(write),
      });
      const body: unknown = await response.json().catch(() => null);
      const answer = Schema.decodeUnknownEither(DependencyAnswer)(body);
      if (Either.isRight(answer) && (response.ok || response.status === 409)) {
        return answer.right;
      }
      throw new Error(`Saving the arrow failed (${response.status})`);
    },
    async write(write): Promise<GoalWriteAnswer> {
      const response = await send(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(write),
      });
      const body: unknown = await response.json().catch(() => null);
      const answer = Schema.decodeUnknownEither(Answer)(body);
      if (Either.isRight(answer) && (response.ok || response.status === 409)) {
        return answer.right;
      }
      throw new Error(`Saving the learning goal failed (${response.status})`);
    },
    async writeSection(write): Promise<SectionWriteAnswer> {
      const current = draft();
      if (!current) return { ok: false, refused: VERSION_NOT_DRAFT_MESSAGE };
      const response = await send(onBranch("/api/course-editor"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(courseEditorEvent(write, current, rev)),
      });
      if (response.status === 404) {
        return {
          ok: false,
          refused: staleWriteMessage(refusedRowNoun(write)),
        };
      }
      const body: unknown = await response.json().catch(() => null);
      if (response.status === 409) {
        const refusal = Schema.decodeUnknownOption(Refusal)(body);
        if (Option.isSome(refusal)) {
          return { ok: false, refused: refusal.value.refused };
        }
      }
      if (!response.ok) {
        throw new Error(`Saving the Section failed (${response.status})`);
      }
      const renamed = Schema.decodeUnknownOption(Renamed)(body);
      if (isRevChecked(write) && Option.isSome(renamed)) {
        answeredRevs.set(rowKey(write), renamed.value.rev);
      }
      if (write.type === "add-lesson") {
        const lesson = Schema.decodeUnknownOption(CreatedLesson)(body);
        return Option.isSome(lesson)
          ? { ok: true, lessonId: lesson.value.lessonId }
          : { ok: true };
      }
      const created = Schema.decodeUnknownOption(CreatedSection)(body);
      return Option.isSome(created)
        ? { ok: true, sectionId: created.value.sectionId }
        : { ok: true };
    },
  };
}
