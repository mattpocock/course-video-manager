import { PlanningDiagramPage } from "@/features/planning-diagram/planning-diagram-page";
import { loadPlanningSeed } from "@/features/planning-diagram/planning-seed.server";
import { makeLoader } from "@/services/route-action.server";
import type { Route } from "./+types/_app.courses.$courseId.planning";

export const handle = { fullscreen: true };

export const meta: Route.MetaFunction = ({ loaderData }) => [
  { title: `CVM - Planning - ${loaderData?.course.name ?? "Course"}` },
];

export const loader = makeLoader({
  effect: ({ params }) => loadPlanningSeed(params.courseId ?? ""),
});

export default function Component({ loaderData }: Route.ComponentProps) {
  return (
    <PlanningDiagramPage
      courseId={loaderData.course.id}
      courseName={loaderData.course.name}
      seed={loaderData.seed}
    />
  );
}
