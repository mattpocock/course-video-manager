import { LearningGoalDependencyOperationsService } from "@cvm/core/services/db-learning-goal-dependency-operations.server";
import { CourseOperationsService } from "@cvm/core/services/db-course-operations.server";
import { PlanningDiagramOperationsService } from "@cvm/core/services/db-planning-diagram-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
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
      forward(runtime, CourseOperationsService, "getCourses", "admin")
    )
    .post(
      "/getArchivedCourses",
      forward(runtime, CourseOperationsService, "getArchivedCourses", "admin")
    )
    .post(
      "/getVersionGraph",
      forward(
        runtime,
        LearningGoalDependencyOperationsService,
        "getVersionGraph",
        "admin"
      )
    )
    .post(
      "/getCourseById",
      forward(runtime, CourseOperationsService, "getCourseById", "admin")
    )
    .post(
      "/getCourseWithSlimClipsById",
      forward(
        runtime,
        CourseOperationsService,
        "getCourseWithSlimClipsById",
        "admin"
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
      forward(runtime, CourseOperationsService, "getVideoTranscripts", "admin")
    );
