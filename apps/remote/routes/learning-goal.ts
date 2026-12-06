import { LearningGoalDependencyOperationsService } from "@cvm/core/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@cvm/core/services/db-learning-goal-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `learning-goal` verb group: `cvm learning-goal list | get | create |
 * update | move | delete`. A goal belongs to a Course's Draft and to at most
 * one Lesson, so it is listed by Draft or by Lesson; a Section's goals (for
 * `cvm section lint`) are its Lessons' goals. `setLearningGoalLesson` puts a
 * goal in a Lesson or takes it out.
 *
 * `update` is one route because it is one service method — the CLI collects
 * whichever of --title / --description / --priority it was given into a
 * single patch, and the API is its transport, not a patch endpoint. Mirrors
 * `pitch`'s single-route update, not `beat`'s three.
 *
 * `unlinkBeat` backs `cvm learning-goal update --unlink-beat` — a single-link
 * removal from the Learning Goal side, the deliberate exception to `beatIds`
 * otherwise being read-only here (see db-learning-goal-operations.server.ts).
 *
 * `listDependencies` / `addDependency` / `removeDependency` back `cvm
 * learning-goal deps | depend | undepend`: the Learning Goal Dependencies
 * around one goal.
 */
export const learningGoalRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/listLearningGoalsByVersionId",
      forward(
        runtime,
        LearningGoalOperationsService,
        "listLearningGoalsByVersionId"
      )
    )
    .post(
      "/listLearningGoalsByLessonId",
      forward(
        runtime,
        LearningGoalOperationsService,
        "listLearningGoalsByLessonId"
      )
    )
    .post(
      "/listLearningGoalsBySectionId",
      forward(
        runtime,
        LearningGoalOperationsService,
        "listLearningGoalsBySectionId"
      )
    )
    .post(
      "/getLearningGoalById",
      forward(runtime, LearningGoalOperationsService, "getLearningGoalById")
    )
    .post(
      "/createLearningGoal",
      forward(runtime, LearningGoalOperationsService, "createLearningGoal")
    )
    .post(
      "/updateLearningGoal",
      forward(runtime, LearningGoalOperationsService, "updateLearningGoal")
    )
    .post(
      "/setLearningGoalLesson",
      forward(runtime, LearningGoalOperationsService, "setLearningGoalLesson")
    )
    .post(
      "/moveLearningGoal",
      forward(runtime, LearningGoalOperationsService, "moveLearningGoal")
    )
    .post(
      "/unlinkBeat",
      forward(runtime, LearningGoalOperationsService, "unlinkBeat")
    )
    .post(
      "/deleteLearningGoal",
      forward(runtime, LearningGoalOperationsService, "deleteLearningGoal")
    )
    .post(
      "/listDependencies",
      forward(
        runtime,
        LearningGoalDependencyOperationsService,
        "listDependencies"
      )
    )
    .post(
      "/addDependency",
      forward(runtime, LearningGoalDependencyOperationsService, "addDependency")
    )
    .post(
      "/removeDependency",
      forward(
        runtime,
        LearningGoalDependencyOperationsService,
        "removeDependency"
      )
    );
