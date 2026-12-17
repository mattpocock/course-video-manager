import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { CliBranch } from "./branch-flag";
import type { Write } from "./cli-edit-log-coverage-test-harness";

const lessons = LessonSectionOperationsService;

export const BRANCH_WRITES: Record<string, Write> = {
  "/rpc/branch/updateFromMain": {
    setup: (w) =>
      Effect.gen(function* () {
        const commits = yield* CommitOperationsService;
        yield* commits.commitDraft({
          courseId: w.courseId,
          name: "v1",
          description: "",
        });
        yield* Effect.flatMap(BranchOperationsService, (b) =>
          b.createBranch(w.courseId, "work")
        );
        yield* Effect.flatMap(lessons, (l) =>
          l.updateSectionTitle(w.draftSectionId, "01-renamed", "unchecked")
        );
        yield* commits.commitDraft({
          courseId: w.courseId,
          name: "v2",
          description: "",
        });
      }),
    write: (w) =>
      Effect.flatMap(BranchOperationsService, (b) =>
        b.updateFromMain(w.courseId)
      ).pipe(Effect.locally(CliBranch, { name: "work", echoes: [] })),
  },
  "/rpc/branch/resolveConflict": {
    setup: (w) =>
      Effect.gen(function* () {
        const commits = yield* CommitOperationsService;
        const branches = yield* BranchOperationsService;
        const work = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(Effect.locally(CliBranch, { name: "work", echoes: [] }));
        const rename = (title: string) =>
          Effect.flatMap(lessons, (l) =>
            l.updateSectionTitle(w.draftSectionId, title, "unchecked")
          );
        yield* commits.commitDraft({
          courseId: w.courseId,
          name: "v1",
          description: "",
        });
        yield* branches.createBranch(w.courseId, "work");
        yield* work(rename("01-ours"));
        yield* work(
          commits.commitDraft({
            courseId: w.courseId,
            name: "ours",
            description: "",
          })
        );
        yield* rename("01-theirs");
        yield* commits.commitDraft({
          courseId: w.courseId,
          name: "v2",
          description: "",
        });
        yield* work(branches.updateFromMain(w.courseId));
      }),
    write: (w) =>
      Effect.gen(function* () {
        const branches = yield* BranchOperationsService;
        const [conflict] = yield* branches.listConflicts(w.courseId);
        if (conflict === undefined) {
          return yield* Effect.die(new Error("no Conflict to resolve"));
        }
        return yield* branches.resolveConflict(w.courseId, conflict.id, {
          take: "theirs",
        });
      }).pipe(Effect.locally(CliBranch, { name: "work", echoes: [] })),
  },
};
