import { Effect } from "effect";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { toSlug } from "./lesson-path-service.js";
import { createMoveOps } from "./course-write-move-ops.js";
import { DrizzleService } from "./drizzle-service.server.js";
import type { ExpectedRev } from "./stale-write-guard.server.js";

export class CourseWriteService extends Effect.Service<CourseWriteService>()(
  "CourseWriteService",
  {
    effect: Effect.gen(function* () {
      const lessonSectionOps = yield* LessonSectionOperationsService;
      const database = yield* DrizzleService;

      const addSection = Effect.fn("addSection")(function* (
        draftOrCommitId: string,
        title: string,
        maxOrder: number = 0,
        opts?: { adjacentSectionId: string; position: "before" | "after" }
      ) {
        let sectionNumber = maxOrder + 1;

        if (opts) {
          const sections =
            yield* lessonSectionOps.getSectionsByDraftOrCommitId(
              draftOrCommitId
            );
          const adjIdx = sections.findIndex(
            (s) => s.id === opts.adjacentSectionId
          );
          if (adjIdx !== -1) {
            const idx = opts.position === "after" ? adjIdx + 1 : adjIdx;
            const shiftUpdates = sections
              .slice(idx)
              .map((s) => ({ id: s.id, order: s.order + 1 }));
            yield* lessonSectionOps.batchUpdateSectionOrders(shiftUpdates);
            sectionNumber = sections[idx]
              ? sections[idx]!.order
              : Math.max(...sections.map((s) => s.order)) + 1;
          }
        }

        const [newSection] = yield* lessonSectionOps.createSections({
          commitId: draftOrCommitId,
          sections: [
            {
              sectionPathWithNumber: title,
              sectionNumber,
            },
          ],
        });

        return { success: true, sectionId: newSection!.id };
      });

      const addLesson = Effect.fn("addLesson")(function* (
        sectionId: string,
        title: string,
        opts?: { adjacentLessonId?: string; position?: "before" | "after" }
      ) {
        const lessons =
          yield* lessonSectionOps.getLessonsBySectionId(sectionId);
        const maxOrder =
          lessons.length > 0 ? Math.max(...lessons.map((l) => l.order)) : 0;
        let insertOrder = maxOrder + 1;

        if (opts?.adjacentLessonId && opts?.position) {
          const adjIdx = lessons.findIndex(
            (l) => l.id === opts.adjacentLessonId
          );
          if (adjIdx !== -1) {
            const idx = opts.position === "after" ? adjIdx + 1 : adjIdx;
            const shiftUpdates = lessons
              .slice(idx)
              .map((l) => ({ id: l.id, order: l.order + 1 }));
            yield* lessonSectionOps.batchUpdateLessonOrders(shiftUpdates);
            insertOrder = lessons[idx] ? lessons[idx]!.order : maxOrder + 1;
          }
        }

        const [newLesson] = yield* lessonSectionOps.createLesson(sectionId, {
          title,
          order: insertOrder,
        });

        return { success: true, lessonId: newLesson!.id };
      });

      const createLesson = Effect.fn("createLesson")(function* (
        sectionId: string,
        title: string,
        opts?: { adjacentLessonId?: string; position?: "before" | "after" }
      ) {
        const result = yield* addLesson(sectionId, title, opts);
        return {
          success: true,
          lessonId: result.lessonId,
          path: toSlug(title) || "untitled",
        };
      });

      const { moveToSection, moveLessonsToSection } = createMoveOps(
        lessonSectionOps,
        database
      );

      const renameSection = Effect.fn("renameSection")(function* (
        sectionId: string,
        newTitle: string,
        expectedRev: ExpectedRev
      ) {
        yield* lessonSectionOps.getSectionWithHierarchyById(sectionId);
        const { rev } = yield* lessonSectionOps.updateSectionTitle(
          sectionId,
          newTitle,
          expectedRev
        );
        return { success: true, title: newTitle, rev };
      });

      return {
        createLesson,
        renameSection,
        addSection,
        addLesson,
        moveToSection,
        moveLessonsToSection,
      };
    }),
    dependencies: [LessonSectionOperationsService.Default],
  }
) {}
