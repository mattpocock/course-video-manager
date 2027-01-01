import { BranchesPageService } from "@cvm/core/services/branches-page.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { TargetBranch } from "@cvm/core/services/target-branch";
import { Effect, Schema } from "effect";
import {
  BranchesPage,
  type BranchesActionResult,
} from "@/features/branches-page/branches-page";
import { makeAction, makeLoader } from "@/services/route-action.server";
import type { Route } from "./+types/_app.courses.$courseId.branches";

export const meta: Route.MetaFunction = () => [{ title: "CVM - Branches" }];

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.flatMap(BranchesPageService, (pages) =>
      pages.ofCourse(params.courseId ?? "")
    ),
});

const Name = Schema.String.pipe(Schema.minLength(1));

const BranchForm = Schema.Union(
  Schema.Struct({
    intent: Schema.Literal("create", "delete", "update"),
    name: Name,
  }),
  Schema.Struct({
    intent: Schema.Literal("add-editor", "remove-editor"),
    name: Name,
    person: Name,
  }),
  Schema.Struct({
    intent: Schema.Literal("rename"),
    name: Name,
    newName: Name,
  }),
  Schema.Struct({
    intent: Schema.Literal("commit"),
    name: Name,
    message: Schema.String,
  }),
  Schema.Struct({
    intent: Schema.Literal("open-change-request"),
    name: Name,
    title: Schema.String,
    description: Schema.String,
  })
);

const failed = (e: { readonly message: string }) =>
  Effect.succeed<BranchesActionResult>({ error: e.message });

export const action = makeAction({
  input: "formData",
  effect: ({ payload, params }) =>
    Effect.gen(function* () {
      const branches = yield* BranchOperationsService;
      const courseId = params.courseId ?? "";
      const form = yield* Schema.decodeUnknown(BranchForm)(trimmed(payload));
      switch (form.intent) {
        case "create":
          yield* branches.createBranch(courseId, form.name);
          break;
        case "delete":
          yield* branches.deleteBranch(courseId, form.name);
          break;
        case "update":
          yield* Effect.provideService(
            branches.updateFromMain(courseId),
            TargetBranch,
            TargetBranch.named(form.name)
          );
          break;
        case "rename":
          yield* branches.renameBranch(courseId, form.name, form.newName);
          break;
        case "add-editor":
          yield* branches.addBranchEditor(courseId, form.name, form.person);
          break;
        case "remove-editor":
          yield* branches.removeBranchEditor(courseId, form.name, form.person);
          break;
        case "commit":
          if (form.message === "") {
            return { error: "Write a Commit Message first." };
          }
          yield* Effect.provideService(
            Effect.flatMap(CommitOperationsService, (commits) =>
              commits.commitDraft({ courseId, message: form.message })
            ),
            TargetBranch,
            TargetBranch.named(form.name)
          );
          break;
        case "open-change-request":
          yield* Effect.provideService(
            branches.openChangeRequest(courseId, form.title, form.description),
            TargetBranch,
            TargetBranch.named(form.name)
          );
          break;
      }
      const result: BranchesActionResult = { error: null };
      return result;
    }).pipe(
      Effect.catchTags({
        ParseError: () =>
          failed({ message: "Name the Branch (and the person) first." }),
        BranchRefusedError: failed,
        BranchUpdateRefusedError: failed,
        ChangeRequestRefusedError: failed,
        CommitNameTakenError: failed,
        UnresolvedConflictsError: failed,
        NotAllowedError: failed,
        NotFoundError: failed,
      })
    ),
});

const trimmed = (payload: unknown): unknown =>
  typeof payload === "object" && payload !== null
    ? Object.fromEntries(
        Object.entries(payload).map(([k, v]) => [
          k,
          typeof v === "string" ? v.trim() : v,
        ])
      )
    : payload;

export default function CourseBranches(props: Route.ComponentProps) {
  return <BranchesPage page={props.loaderData} />;
}
