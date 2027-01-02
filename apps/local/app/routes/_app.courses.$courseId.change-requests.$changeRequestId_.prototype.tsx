import { BranchesPageService } from "@cvm/core/services/branches-page.server";
import { Effect } from "effect";
import { ChangeRequestPrototypeView } from "@/features/change-requests/prototype/prototype-view";
import { makeLoader } from "@/services/route-action.server";
import type { Route } from "./+types/_app.courses.$courseId.change-requests.$changeRequestId_.prototype";

export const meta: Route.MetaFunction = () => [
  { title: "CVM - Change Request layouts (prototype)" },
];

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.flatMap(BranchesPageService, (pages) =>
      pages.ofChangeRequestPrototype(params.changeRequestId ?? "")
    ),
});

export default function ChangeRequestPrototype(props: Route.ComponentProps) {
  return <ChangeRequestPrototypeView page={props.loaderData} />;
}
