import { PlanningDiagramPage } from "@/features/planning-diagram/planning-diagram-page";
import { loadPlanningSeed } from "@/features/planning-diagram/planning-seed.server";
import { useEffect } from "react";
import { useRevalidator } from "react-router";
import { toast } from "@/components/ui/toast";
import { makeLoader } from "@/services/route-action.server";
import type { Route } from "./+types/_app.courses.$courseId.planning";

export const handle = { fullscreen: true };

export const meta: Route.MetaFunction = ({ loaderData }) => [
  { title: `CVM - Planning - ${loaderData?.course.name ?? "Course"}` },
];

export const loader = makeLoader({
  effect: ({ params }) => loadPlanningSeed(params.courseId ?? ""),
});

function useRevalidateOnFocus(revalidate: () => Promise<void>) {
  useEffect(() => {
    const controller = new AbortController();
    const read = () => {
      if (document.visibilityState !== "visible") return;
      revalidate().catch(() => toast.error("Couldn't read the latest goals"));
    };
    window.addEventListener("focus", read, { signal: controller.signal });
    document.addEventListener("visibilitychange", read, {
      signal: controller.signal,
    });
    return () => controller.abort();
  }, [revalidate]);
}

export default function Component({ loaderData }: Route.ComponentProps) {
  const { revalidate } = useRevalidator();
  useRevalidateOnFocus(revalidate);
  return (
    <PlanningDiagramPage
      key={loaderData.course.id}
      revalidate={() => void revalidate()}
      courseId={loaderData.course.id}
      courseName={loaderData.course.name}
      seed={loaderData.seed}
      videos={loaderData.videos}
      draft={loaderData.draft}
      diagram={loaderData.diagram}
      placements={loaderData.placements}
    />
  );
}
