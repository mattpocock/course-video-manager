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
      forward(runtime, CourseOperationsService, "getCourses")
    )
    .post(
      "/getArchivedCourses",
      forward(runtime, CourseOperationsService, "getArchivedCourses")
    )
    .post(
      "/getVersionGraph",
      forward(
        runtime,
        LearningGoalDependencyOperationsService,
        "getVersionGraph"
      )
    )
    .post(
      "/getCourseById",
      forward(runtime, CourseOperationsService, "getCourseById")
    )
    .post(
      "/getCourseWithSlimClipsById",
      forward(runtime, CourseOperationsService, "getCourseWithSlimClipsById")
    )
    .post(
      "/getPlanningDiagram",
      forward(runtime, PlanningDiagramOperationsService, "getPlanningDiagram")
    )
    .post(
      "/listPlacements",
      forward(runtime, PlanningDiagramOperationsService, "listPlacements")
    )
    .post(
      "/getPlacement",
      forward(runtime, PlanningDiagramOperationsService, "getPlacement")
    )
    .post(
      "/setPlacement",
      forward(runtime, PlanningDiagramOperationsService, "setPlacement")
    )
    .post(
      "/setSectionColour",
      forward(runtime, PlanningDiagramOperationsService, "setSectionColour")
    )
    .post(
      "/updateCourseRole",
      forward(runtime, CourseOperationsService, "updateCourseRole")
    )
    .post(
      "/getFootageByRole",
      forward(runtime, CourseOperationsService, "getFootageByRole")
    )
    .post(
      "/getActiveTimeByActivity",
      forward(runtime, CourseOperationsService, "getActiveTimeByActivity")
    )
    .post(
      "/getVideoTranscripts",
      forward(runtime, CourseOperationsService, "getVideoTranscripts")
    );
