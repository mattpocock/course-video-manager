import { Effect } from "effect";
import { and, eq, inArray, sql } from "drizzle-orm";
import { commits, learningGoals, planningDiagrams } from "../db/schema.js";
import type { Database } from "./drizzle-service.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import {
  goalBoxGoalIds,
  repointGoalBoxes,
} from "../lib/planning-goal-boxes.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const repointPlanningDiagramGoalBoxes = (
  transaction: Database,
  input: {
    readonly draftId: string;
    readonly goalIdByLineage: ReadonlyMap<string, string>;
  }
) =>
  Effect.gen(function* () {
    const [diagram] = yield* makeDbCall(() =>
      transaction
        .select({
          id: planningDiagrams.id,
          document: planningDiagrams.document,
        })
        .from(planningDiagrams)
        .innerJoin(commits, eq(commits.repoId, planningDiagrams.courseId))
        .where(eq(commits.id, input.draftId))
        .for("update", { of: planningDiagrams })
    );
    if (!diagram) return;
    const boxGoalIds = [...new Set(goalBoxGoalIds(diagram.document))];
    if (boxGoalIds.length === 0) return;
    const boxGoals = yield* makeDbCall(() =>
      transaction
        .select({ id: learningGoals.id, lineageId: learningGoals.lineageId })
        .from(learningGoals)
        .where(
          and(
            inArray(learningGoals.id, boxGoalIds),
            eq(learningGoals.commitId, input.draftId)
          )
        )
    );
    const moves = new Map(
      boxGoals.flatMap((goal) => {
        const to = input.goalIdByLineage.get(goal.lineageId);
        return to === undefined ? [] : [[goal.id, to] as const];
      })
    );
    const { document, moved } = repointGoalBoxes(diagram.document, moves);
    if (moved === 0) return;
    yield* makeDbCall(() =>
      transaction
        .update(planningDiagrams)
        .set({
          document,
          rev: sql`${planningDiagrams.rev} + 1`,
          updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(planningDiagrams.id, diagram.id))
    );
  });
