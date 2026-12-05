import { Either, Schema } from "effect";
import { httpRequest } from "@/packages/http";
import type {
  GoalDatabase,
  GoalWriteAnswer,
} from "@/packages/planning-diagram/database-store";

const Answer = Schema.Union(
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct({ ok: Schema.Literal(false), refused: Schema.String })
);

export function planningGoalDatabase(courseId: string): GoalDatabase {
  const url = `/api/courses/${encodeURIComponent(courseId)}/planning-goals`;
  return {
    async write(write): Promise<GoalWriteAnswer> {
      const response = await httpRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(write),
      });
      const body: unknown = await response.json().catch(() => null);
      const answer = Schema.decodeUnknownEither(Answer)(body);
      if (Either.isRight(answer) && (response.ok || response.status === 409)) {
        return answer.right;
      }
      throw new Error(`Saving the learning goal failed (${response.status})`);
    },
  };
}
