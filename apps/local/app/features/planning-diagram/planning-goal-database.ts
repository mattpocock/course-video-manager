import { Either, Option, Schema } from "effect";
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

function courseEditorEvent(
  write: SectionWrite,
  draft: PlanningDraft
): CourseEditorEvent {
  switch (write.type) {
    case "add-section":
      return {
        type: "create-section",
        repoVersionId: draft.id,
        title: write.section.title,
        maxOrder: draft.maxSectionOrder,
        ...(write.adjacentSectionId === undefined
          ? {}
          : {
              adjacentSectionId: write.adjacentSectionId,
              position: write.position ?? "after",
            }),
      };
    case "reorder-sections":
      return { type: "reorder-sections", sectionIds: write.sectionIds };
  }
}

export function planningGoalDatabase(
  courseId: string,
  draft: () => PlanningDraft | null
): GoalDatabase {
  const course = `/api/courses/${encodeURIComponent(courseId)}`;
  const url = `${course}/planning-goals`;
  return {
    async writeDependency(write): Promise<DependencyWriteAnswer> {
      const response = await httpRequest(`${course}/planning-dependencies`, {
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
      const response = await httpRequest(url, {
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
      const response = await httpRequest("/api/course-editor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(courseEditorEvent(write, current)),
      });
      if (response.status === 404) {
        return { ok: false, refused: staleWriteMessage("Section") };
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
      const created = Schema.decodeUnknownOption(CreatedSection)(body);
      return Option.isSome(created)
        ? { ok: true, sectionId: created.value.sectionId }
        : { ok: true };
    },
  };
}
