/**
 * CourseEditorService Handler
 *
 * Processes CourseEditorEvents by delegating to CourseWriteService (for the
 * writes with real logic: add/create and cross-Section moves) or straight to
 * LessonSectionOperationsService (for everything else, including archive,
 * delete, rename and reorder).
 * Also provides the direct transport factory for testing.
 */

import { Effect } from "effect";
import { CourseWriteService } from "@/services/course-write-service";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { BeatOperationsService } from "@/services/db-beat-operations.server";
import {
  createCourseEditorService,
  type CourseEditorEvent,
  type CourseEditorService,
} from "./course-editor-service";

// ============================================================================
// Handler
// ============================================================================

export const handleCourseEditorEvent = Effect.fn("handleCourseEditorEvent")(
  function* (event: CourseEditorEvent) {
    const service = yield* CourseWriteService;
    const lessonSectionOps = yield* LessonSectionOperationsService;
    const beatOps = yield* BeatOperationsService;

    switch (event.type) {
      // --- Section events ---
      case "create-section": {
        return yield* service.addSection(
          event.repoVersionId,
          event.title,
          event.maxOrder,
          event.adjacentSectionId && event.position
            ? {
                adjacentSectionId: event.adjacentSectionId,
                position: event.position,
              }
            : undefined
        );
      }

      case "update-section-name": {
        const newTitle = event.title.trim() || "untitled";
        return yield* service.renameSection(
          event.sectionId,
          newTitle,
          event.expectedRev
        );
      }

      case "update-section-description": {
        yield* lessonSectionOps.getSectionWithHierarchyById(event.sectionId);
        yield* lessonSectionOps.updateSectionDescription(
          event.sectionId,
          event.description.trim(),
          event.expectedRev
        );
        return { success: true };
      }

      case "archive-section": {
        yield* lessonSectionOps.archiveSection(event.sectionId);
        return { success: true };
      }

      case "reorder-sections": {
        yield* lessonSectionOps.batchUpdateSectionOrders(
          event.sectionIds.map((id, order) => ({ id, order }))
        );
        return { success: true };
      }

      // --- Lesson events ---
      case "add-lesson": {
        return yield* service.addLesson(event.sectionId, event.title, {
          adjacentLessonId: event.adjacentLessonId,
          position: event.position,
        });
      }

      case "create-real-lesson": {
        return yield* service.createLesson(event.sectionId, event.title, {
          adjacentLessonId: event.adjacentLessonId,
          position: event.position,
        });
      }

      case "update-lesson-name": {
        yield* lessonSectionOps.updateLesson(
          event.lessonId,
          {
            title: event.newSlug,
          },
          event.expectedRev
        );
        return { success: true, title: event.newSlug };
      }

      case "update-lesson-title": {
        yield* lessonSectionOps.getLessonWithHierarchyById(event.lessonId);
        const { rev } = yield* lessonSectionOps.updateLesson(
          event.lessonId,
          {
            title: event.title.trim(),
          },
          event.expectedRev
        );
        return { success: true, rev };
      }

      case "update-lesson-description": {
        yield* lessonSectionOps.getLessonWithHierarchyById(event.lessonId);
        yield* lessonSectionOps.updateLesson(
          event.lessonId,
          {
            description: event.description.trim(),
          },
          event.expectedRev
        );
        return { success: true };
      }

      case "update-lesson-icon": {
        yield* lessonSectionOps.getLessonWithHierarchyById(event.lessonId);
        yield* lessonSectionOps.updateLesson(
          event.lessonId,
          {
            icon: event.icon,
          },
          event.expectedRev
        );
        return { success: true };
      }

      case "update-lesson-priority": {
        yield* lessonSectionOps.getLessonWithHierarchyById(event.lessonId);
        const { rev } = yield* lessonSectionOps.updateLesson(
          event.lessonId,
          {
            priority: event.priority,
          },
          event.expectedRev
        );
        return { success: true, rev };
      }

      case "update-lesson-dependencies": {
        yield* lessonSectionOps.getLessonWithHierarchyById(event.lessonId);
        const { rev } = yield* lessonSectionOps.updateLesson(
          event.lessonId,
          {
            dependencies: event.dependencies,
          },
          event.expectedRev
        );
        return { success: true, rev };
      }

      case "delete-lesson": {
        yield* lessonSectionOps.deleteLesson(event.lessonId, {
          refuseIfHasVideos: event.refuseIfHasVideos,
        });
        return { success: true };
      }

      case "reorder-lessons": {
        yield* lessonSectionOps.batchUpdateLessonOrders(
          event.lessonIds.map((id, order) => ({ id, order }))
        );
        return { success: true };
      }

      case "move-lesson-to-section": {
        return yield* service.moveToSection(
          event.lessonId,
          event.targetSectionId,
          event.beforeLessonId ?? null
        );
      }

      case "move-lessons-to-section": {
        return yield* service.moveLessonsToSection(
          event.lessonIds,
          event.targetSectionId,
          event.beforeLessonId ?? null
        );
      }

      case "set-lesson-authoring-status": {
        yield* lessonSectionOps.getLessonWithHierarchyById(event.lessonId);
        yield* lessonSectionOps.updateLesson(
          event.lessonId,
          {
            authoringStatus: event.status,
          },
          event.expectedRev
        );
        return { success: true };
      }

      // --- Beat events ---
      case "create-beat": {
        const beat = yield* beatOps.createBeat(
          event.videoId,
          event.kind,
          event.beforeBeatId ?? null,
          event.title?.trim() ?? ""
        );
        return { success: true, beatId: beat.id };
      }

      case "rename-beat": {
        yield* beatOps.renameBeat(
          event.beatId,
          event.title.trim(),
          event.expectedRev
        );
        return { success: true };
      }

      case "update-beat-description": {
        yield* beatOps.setBeatDescription(
          event.beatId,
          event.description,
          event.expectedRev
        );
        return { success: true };
      }

      case "set-beat-kind": {
        yield* beatOps.setBeatKind(event.beatId, event.kind, event.expectedRev);
        return { success: true };
      }

      case "set-beat-learning-goals": {
        yield* beatOps.setBeatLearningGoals(
          event.beatId,
          event.learningGoalIds,
          event.expectedRev
        );
        return { success: true };
      }

      case "delete-beat": {
        yield* beatOps.deleteBeat(event.beatId);
        return { success: true };
      }

      case "move-beat": {
        yield* beatOps.moveBeat(
          event.beatId,
          event.targetVideoId,
          event.beforeBeatId ?? null
        );
        return { success: true };
      }

      default: {
        const _exhaustive: never = event;
        throw new Error(
          `Unknown event type: ${(_exhaustive as { type: string }).type}`
        );
      }
    }
  }
);

// ============================================================================
// Direct Transport Factory (for tests)
// ============================================================================

/** The effect `handleCourseEditorEvent` returns — services, errors and all. */
type CourseEditorEventEffect = ReturnType<typeof handleCourseEditorEvent>;

export function createDirectCourseEditorService(
  runtimePromise: (effect: CourseEditorEventEffect) => Promise<unknown>
): CourseEditorService {
  const send = (event: CourseEditorEvent): Promise<unknown> => {
    return runtimePromise(handleCourseEditorEvent(event));
  };

  return createCourseEditorService(send);
}
