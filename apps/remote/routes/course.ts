import { LearningGoalDependencyOperationsService } from "@cvm/core/services/db-learning-goal-dependency-operations.server";
import { CourseOperationsService } from "@cvm/core/services/db-course-operations.server";
import { PlanningDiagramOperationsService } from "@cvm/core/services/db-planning-diagram-operations.server";
import { keepReadableCourses } from "@cvm/core/services/course-read.server";
import { Hono } from "hono";
import { forward, reads, readsThenNarrows } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `course` verb group: `cvm course list | get | update | tree |
 * transcripts | graph | validate`, `cvm footage stats`, whose split is by
 * each Course's Course Role, and its sibling `cvm active-time stats`. `graph` reads the Draft's Learning Goal Dependencies, so
 * its route forwards to the dependency service. `validate` reads the Course's
 * Planning Diagram document for its Ambiguity Flags.
 *
 * One route per method the CLI calls, and nothing else — the API's surface is
 * exactly what `cvm` asks for, so nothing here can be reached that no command
 * uses.
 */
export const courseRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getCourses",
      forward(
        runtime,
        CourseOperationsService,
        "getCourses",
        readsThenNarrows(keepReadableCourses)
      )
    )
    .post(
      "/getArchivedCourses",
      forward(
        runtime,
        CourseOperationsService,
        "getArchivedCourses",
        readsThenNarrows(keepReadableCourses)
      )
    )
    .post(
      "/getVersionGraph",
      forward(
        runtime,
        LearningGoalDependencyOperationsService,
        "getVersionGraph",
        reads(["version", 0])
      )
    )
    .post(
      "/getCourseById",
      forward(
        runtime,
        CourseOperationsService,
        "getCourseById",
        reads(["course", 0])
      )
    )
    .post(
      "/getCourseWithSlimClipsById",
      forward(
        runtime,
        CourseOperationsService,
        "getCourseWithSlimClipsById",
        reads(["course", 0], ["version", 1])
      )
    )
    .post(
      "/getPlanningDiagram",
      forward(
        runtime,
        PlanningDiagramOperationsService,
        "getPlanningDiagram",
        "admin"
      )
    )
    .post(
      "/listPlacements",
      forward(
        runtime,
        PlanningDiagramOperationsService,
        "listPlacements",
        "admin"
      )
    )
    .post(
      "/getPlacement",
      forward(
        runtime,
        PlanningDiagramOperationsService,
        "getPlacement",
        "admin"
      )
    )
    .post(
      "/setPlacement",
      forward(
        runtime,
        PlanningDiagramOperationsService,
        "setPlacement",
        "admin"
      )
    )
    .post(
      "/setSectionColour",
      forward(
        runtime,
        PlanningDiagramOperationsService,
        "setSectionColour",
        "admin"
      )
    )
    .post(
      "/updateCourseRole",
      forward(runtime, CourseOperationsService, "updateCourseRole", "admin")
    )
    .post(
      "/setCourseSettings",
      forward(
        runtime,
        CourseOperationsService,
        "setCourseSettings",
        "course.settings.manage"
      )
    )
    .post(
      "/getFootageByRole",
      forward(runtime, CourseOperationsService, "getFootageByRole", "admin")
    )
    .post(
      "/getActiveTimeByActivity",
      forward(
        runtime,
        CourseOperationsService,
        "getActiveTimeByActivity",
        "admin"
      )
    )
    .post(
      "/getVideoTranscripts",
      forward(
        runtime,
        CourseOperationsService,
        "getVideoTranscripts",
        reads(["course", 0])
      )
    );
