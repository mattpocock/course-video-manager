import { Effect } from "effect";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import {
  PERSON,
  type Write,
  type World,
} from "./cli-edit-log-coverage-test-harness";

const work = (w: World) =>
  Effect.flatMap(BranchOperationsService, (b) =>
    b.createBranch(w.courseId, "work")
  );

const addEditor = (w: World) =>
  Effect.flatMap(BranchOperationsService, (b) =>
    b.addBranchEditor(w.courseId, "work", PERSON.name)
  );

export const BRANCH_WRITES: Record<string, Write> = {
  "/rpc/branch/createBranch": { write: work },
  "/rpc/branch/deleteBranch": {
    setup: work,
    write: (w) =>
      Effect.flatMap(BranchOperationsService, (b) =>
        b.deleteBranch(w.courseId, "work")
      ),
  },
  "/rpc/branch/addBranchEditor": { setup: work, write: addEditor },
  "/rpc/branch/removeBranchEditor": {
    setup: (w) => Effect.zipRight(work(w), addEditor(w)),
    write: (w) =>
      Effect.flatMap(BranchOperationsService, (b) =>
        b.removeBranchEditor(w.courseId, "work", PERSON.name)
      ),
  },
};
