import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { CliBranch } from "./branch-flag";
import {
  commitOnMain,
  type Write,
  type World,
} from "./cli-edit-log-coverage-test-harness";

const onWork = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.locally(CliBranch, { name: "work", echoes: [] }));

const commitOn = (w: World, name: string) =>
  Effect.flatMap(CommitOperationsService, (c) =>
    c.commitDraft({ courseId: w.courseId, name, description: "" })
  );

const openOne = (w: World) =>
  Effect.gen(function* () {
    const branches = yield* BranchOperationsService;
    yield* commitOnMain(w, "v1");
    yield* branches.createBranch(w.courseId, "work");
    yield* onWork(
      Effect.flatMap(LessonSectionOperationsService, (l) =>
        l.updateSectionTitle(w.draftSectionId, "01-reworked", "unchecked")
      )
    );
    yield* onWork(commitOn(w, "rework"));
  });

const open = (w: World) =>
  Effect.flatMap(BranchOperationsService, (b) =>
    onWork(b.openChangeRequest(w.courseId, "Rework", ""))
  );

const theOpenOne = (w: World) =>
  Effect.flatMap(BranchOperationsService, (b) =>
    b.listChangeRequests(w.courseId, "open")
  ).pipe(
    Effect.flatMap(([cr]) =>
      cr === undefined
        ? Effect.die(new Error("no open Change Request"))
        : Effect.succeed(cr.id)
    )
  );

export const CHANGE_REQUEST_WRITES: Record<string, Write> = {
  "/rpc/branch/openChangeRequest": { setup: openOne, write: open },
  "/rpc/branch/closeChangeRequest": {
    setup: (w) => Effect.zipRight(openOne(w), open(w)),
    write: (w) =>
      Effect.flatMap(theOpenOne(w), (id) =>
        Effect.flatMap(BranchOperationsService, (b) => b.closeChangeRequest(id))
      ),
  },
  "/rpc/branch/mergeChangeRequest": {
    setup: (w) => Effect.zipRight(openOne(w), open(w)),
    write: (w) =>
      Effect.flatMap(theOpenOne(w), (id) =>
        Effect.flatMap(BranchOperationsService, (b) => b.mergeChangeRequest(id))
      ),
  },
};
