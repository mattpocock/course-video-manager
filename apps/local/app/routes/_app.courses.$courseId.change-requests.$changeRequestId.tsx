import { BranchesPageService } from "@cvm/core/services/branches-page.server";
import type { ChangeRequestActionResult } from "@cvm/core/services/change-request-page";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { Effect, Schema } from "effect";
import { ChangeRequestView } from "@/features/change-requests/change-request-view";
import { makeAction, makeLoader } from "@/services/route-action.server";
import type { Route } from "./+types/_app.courses.$courseId.change-requests.$changeRequestId";

export const meta: Route.MetaFunction = () => [
  { title: "CVM - Change Request" },
];

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.flatMap(BranchesPageService, (pages) =>
      pages.ofChangeRequest(params.changeRequestId ?? "")
    ),
});

const ChangeRequestForm = Schema.Struct({
  intent: Schema.Literal("merge", "close"),
});

const failed = (e: { readonly message: string }) =>
  Effect.succeed<ChangeRequestActionResult>({ error: e.message });

export const action = makeAction({
  input: "formData",
  effect: ({ payload, params }) =>
    Effect.gen(function* () {
      const branches = yield* BranchOperationsService;
      const id = params.changeRequestId ?? "";
      const form = yield* Schema.decodeUnknown(ChangeRequestForm)(payload);
      if (form.intent === "merge") {
        yield* branches.mergeChangeRequest(id);
      } else {
        yield* branches.closeChangeRequest(id);
      }
      const result: ChangeRequestActionResult = { error: null };
      return result;
    }).pipe(
      Effect.catchTags({
        ParseError: () => failed({ message: "Merge or close, nothing else." }),
        ChangeRequestRefusedError: failed,
        BranchRefusedError: failed,
        NotAllowedError: failed,
        NotFoundError: failed,
      })
    ),
});

export default function CourseChangeRequest(props: Route.ComponentProps) {
  return <ChangeRequestView page={props.loaderData} />;
}
