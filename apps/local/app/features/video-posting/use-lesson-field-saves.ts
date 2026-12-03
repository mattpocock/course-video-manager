import { useCallback, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import { toast } from "@/components/ui/toast";
import { postRowSave, StaleWriteRefused } from "@/lib/post-row-save";
import { toastStaleWrite } from "@/lib/stale-write-toast";

type LessonField = "body" | "description";

const INTENT: Record<LessonField, string> = {
  body: "updateBody",
  description: "updateDescription",
};

const AUTOSAVE_FAILED: Record<LessonField, string> = {
  body: "Failed to save the body",
  description: "Failed to save the SEO description",
};

export function useLessonFieldSaves({
  videoId,
  body,
  description,
  rev,
}: {
  videoId: string;
  body: string | null;
  description: string | null;
  rev: number;
}) {
  const loadedRev = useRef(rev);
  const { revalidate } = useRevalidator();
  const [typed, setTyped] = useState<Partial<Record<LessonField, string>>>({});

  const save = useCallback(
    (field: LessonField, value: string) => {
      setTyped((current) => ({ ...current, [field]: value }));
      return postRowSave({
        key: `video:${videoId}`,
        baseRev: loadedRev.current,
        action: `/api/videos/${videoId}/lesson-writer`,
        fields: { intent: INTENT[field], [field]: value },
      }).catch((error: unknown) => {
        if (error instanceof StaleWriteRefused) toastStaleWrite(error.message);
        throw error;
      });
    },
    [videoId]
  );

  const persist = useCallback(
    (field: LessonField, value: string) => {
      save(field, value).catch((error: unknown) => {
        if (!(error instanceof StaleWriteRefused)) {
          toast.error(AUTOSAVE_FAILED[field]);
        }
      });
    },
    [save]
  );

  const apply = useCallback(
    async (field: LessonField, value: string) => {
      await save(field, value);
      void revalidate();
    },
    [save, revalidate]
  );

  return {
    body: typed.body ?? body ?? "",
    description: typed.description ?? description ?? "",
    persist,
    apply,
  };
}
