import { Effect } from "effect";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { BranchBar } from "@/features/branch-bar/branch-bar";
import { branchParamOf, isMainParam } from "@/features/branch-bar/branch-param";
import { choiceOfForm } from "@/features/conflicts/conflict-choice";
import { ConflictsView } from "@/features/conflicts/conflicts-view";
import { makeAction, makeLoader } from "@/services/route-action.server";
import type { Route } from "./+types/_app.courses.$courseId.conflicts";

export const meta: Route.MetaFunction = () => [{ title: "CVM - Conflicts" }];

export const loader = makeLoader({
  effect: ({ params, request }) => {
    const courseId = params.courseId ?? "";
    const param = branchParamOf(request.url);
    const onMain = param === null || isMainParam(param);
    const base = { courseId, param, branch: param ?? "main", onMain };
    if (onMain) return Effect.succeed({ ...base, conflicts: [] });
    return Effect.flatMap(BranchOperationsService, (branches) =>
      branches.listConflicts(courseId)
    ).pipe(Effect.map((conflicts) => ({ ...base, conflicts })));
  },
});

export const action = makeAction({
  input: "formData",
  effect: ({ params, payload }) => {
    const field = (name: string): unknown =>
      payload !== null && typeof payload === "object"
        ? Reflect.get(payload, name)
        : undefined;
    const form = { take: field("take"), value: field("value") };
    const parsed = choiceOfForm(form);
    if (!parsed.ok) return Effect.succeed(parsed);
    const id = field("conflictId");
    const conflictId = typeof id === "string" ? id : "";
    return Effect.flatMap(BranchOperationsService, (branches) =>
      branches.resolveConflict(params.courseId ?? "", conflictId, parsed.choice)
    ).pipe(
      Effect.as({ ok: true as const }),
      Effect.catchTag("ConflictRefusedError", (error) =>
        Effect.succeed({ ok: false as const, refused: error.message })
      )
    );
  },
});

export default function Component({ loaderData }: Route.ComponentProps) {
  return (
    <div className="flex h-full flex-col">
      <BranchBar
        address={{
          kind: "course",
          courseId: loaderData.courseId,
          param: loaderData.param,
        }}
      />
      <div className="mx-auto w-full max-w-5xl overflow-auto p-6">
        <h1 className="mb-1 text-lg font-semibold">Conflicts</h1>
        <p className="mb-4 text-sm text-muted-foreground">
          What the last Update from main could not merge on {loaderData.branch}.
          The Draft keeps ours until each is resolved; the next Commit is the
          Merge Commit.
        </p>
        <ConflictsView
          branch={loaderData.branch}
          onMain={loaderData.onMain}
          conflicts={loaderData.conflicts}
        />
      </div>
    </div>
  );
}
