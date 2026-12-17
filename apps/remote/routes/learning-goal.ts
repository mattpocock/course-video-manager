import { LearningGoalDependencyOperationsService } from "@cvm/core/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@cvm/core/services/db-learning-goal-operations.server";
import { Hono } from "hono";
import { forward, reads } from "../rpc.js";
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
 * `pitch`'s single-route update.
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
        "listLearningGoalsByVersionId",
        reads(["version", 0])
      )
    )
    .post(
      "/listLearningGoalsBySectionId",
      forward(
        runtime,
        LearningGoalOperationsService,
        "listLearningGoalsBySectionId",
        reads(["section", 0])
      )
    )
    .post(
      "/getLearningGoalById",
      forward(
        runtime,
        LearningGoalOperationsService,
        "getLearningGoalById",
        reads(["learning-goal", 0])
      )
    )
    .post(
      "/createLearningGoal",
      forward(
        runtime,
        LearningGoalOperationsService,
        "createLearningGoal",
        "draft.edit"
      )
    )
    .post(
      "/updateLearningGoal",
      forward(
        runtime,
        LearningGoalOperationsService,
        "updateLearningGoal",
        "draft.edit"
      )
    )
    .post(
      "/setLearningGoalLesson",
      forward(
        runtime,
        LearningGoalOperationsService,
        "setLearningGoalLesson",
        "draft.edit"
      )
    )
    .post(
      "/moveLearningGoal",
      forward(
        runtime,
        LearningGoalOperationsService,
        "moveLearningGoal",
        "draft.edit"
      )
    )
    .post(
      "/deleteLearningGoal",
      forward(
        runtime,
        LearningGoalOperationsService,
        "deleteLearningGoal",
        "draft.edit"
      )
    )
    .post(
      "/listDependencies",
      forward(
        runtime,
        LearningGoalDependencyOperationsService,
        "listDependencies",
        reads(["learning-goal", 0])
      )
    )
    .post(
      "/addDependency",
      forward(
        runtime,
        LearningGoalDependencyOperationsService,
        "addDependency",
        "draft.edit"
      )
    )
    .post(
      "/removeDependency",
      forward(
        runtime,
        LearningGoalDependencyOperationsService,
        "removeDependency",
        "draft.edit"
      )
    );
