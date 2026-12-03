import { useCallback, useEffect, useMemo, useState } from "react";
import { useFetchers } from "react-router";
import { toast } from "@/components/ui/toast";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import type { LoaderData } from "./course-view-types";
import { onCourseEditorRefusal } from "./course-editor-failure";
import { toastStaleWrite } from "@/lib/stale-write-toast";
import {
  applyOptimisticEvent,
  applyOptimisticDeleteVideo,
} from "./optimistic-applier";
import { after } from "@/packages/clock";

function parseCourseEditorEvent(
  fetcher: ReturnType<typeof useFetchers>[number]
): CourseEditorEvent | null {
  if (fetcher.json != null && typeof fetcher.json === "object") {
    return fetcher.json as CourseEditorEvent;
  }
  return null;
}

export function useOptimisticCourse(loaderData: LoaderData): LoaderData {
  const fetchers = useFetchers();

  return useMemo(() => {
    let result = loaderData;
    for (const fetcher of fetchers) {
      if (fetcher.state === "idle") continue;

      if (fetcher.formAction === "/api/course-editor") {
        const event = parseCourseEditorEvent(fetcher);
        if (!event) continue;
        result = applyOptimisticEvent(result, event);
      } else if (fetcher.formAction === "/api/videos/delete") {
        const videoId = fetcher.formData?.get("videoId");
        if (typeof videoId !== "string") continue;
        result = applyOptimisticDeleteVideo(result, videoId);
      }
    }
    return result;
  }, [loaderData, fetchers]);
}

export function useCourseEditorFailureToast() {
  const [divergenceReport, setDivergenceReport] = useState<string | null>(null);

  useEffect(
    () =>
      onCourseEditorRefusal((conflict) => {
        if (conflict.kind === "version-not-draft") {
          toast.error(conflict.message);
          after(1500, () => window.location.reload());
        } else if (conflict.kind === "stale-write") {
          toastStaleWrite(conflict.message);
        } else {
          setDivergenceReport(conflict.message);
        }
      }),
    []
  );

  const clearDivergenceReport = useCallback(
    () => setDivergenceReport(null),
    []
  );

  return { divergenceReport, clearDivergenceReport };
}
