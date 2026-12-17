import { CourseWriteService } from "@cvm/core/services/course-write-service";
import { LessonSectionOperationsService } from "@cvm/core/services/db-lesson-section-operations.server";
import { Hono } from "hono";
import { forward, reads } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `lesson` verb group: `cvm lesson list | get | tree | create | update |
 * move | archive | unarchive`.
 *
 * `moveToSection` is the one route here backed by CourseWriteService rather
 * than the operations service: re-sectioning a Lesson renumbers both
 * Sections, and that logic lives with the writes. A within-Section `move` is
 * plain `batchUpdateLessonOrders`.
 */
export const lessonRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getLessonsBySectionId",
      forward(
        runtime,
        LessonSectionOperationsService,
        "getLessonsBySectionId",
        reads(["section", 0])
      )
    )
    .post(
      "/getLessonById",
      forward(
        runtime,
        LessonSectionOperationsService,
        "getLessonById",
        reads(["lesson", 0])
      )
    )
    .post(
      "/getLessonWithHierarchyById",
      forward(
        runtime,
        LessonSectionOperationsService,
        "getLessonWithHierarchyById",
        reads(["lesson", 0])
      )
    )
    .post(
      "/createLesson",
      forward(
        runtime,
        LessonSectionOperationsService,
        "createLesson",
        "draft.edit"
      )
    )
    .post(
      "/updateLesson",
      forward(
        runtime,
        LessonSectionOperationsService,
        "updateLesson",
        "draft.edit"
      )
    )
    .post(
      "/batchUpdateLessonOrders",
      forward(
        runtime,
        LessonSectionOperationsService,
        "batchUpdateLessonOrders",
        "draft.edit"
      )
    )
    .post(
      "/deleteLesson",
      forward(
        runtime,
        LessonSectionOperationsService,
        "deleteLesson",
        "draft.edit"
      )
    )
    .post(
      "/getArchivedLessonsBySectionId",
      forward(
        runtime,
        LessonSectionOperationsService,
        "getArchivedLessonsBySectionId",
        reads(["section", 0])
      )
    )
    .post(
      "/unarchiveLesson",
      forward(
        runtime,
        LessonSectionOperationsService,
        "unarchiveLesson",
        "draft.edit"
      )
    )
    .post(
      "/moveToSection",
      forward(runtime, CourseWriteService, "moveToSection", "draft.edit")
    );
