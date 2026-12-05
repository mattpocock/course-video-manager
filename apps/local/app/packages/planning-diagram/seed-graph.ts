import { Either, Schema } from "effect";
import type { LearningGoalDependency } from "./lib/types";

const DependencyGraph = Schema.parseJson(
  Schema.Struct({
    edges: Schema.Record({
      key: Schema.String,
      value: Schema.Array(Schema.String),
    }),
  })
);

/**
 * Reads a dependency graph file, `{ edges: { [goalId]: [prerequisiteGoalId] } }`
 * (other keys ignored), as Learning Goal Dependencies. Anything else gives
 * none: a seed is a convenience, never a reason for the page to fail.
 */
export function parseDependencyGraph(json: string): LearningGoalDependency[] {
  const decoded = Schema.decodeUnknownEither(DependencyGraph)(json);
  if (Either.isLeft(decoded)) return [];
  return Object.entries(decoded.right.edges).flatMap(
    ([dependentId, prerequisites]) =>
      prerequisites.map((prerequisiteId) => ({ prerequisiteId, dependentId }))
  );
}
