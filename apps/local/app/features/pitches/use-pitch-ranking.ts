import { useState } from "react";
import { useRevalidator } from "react-router";
import { toast } from "@/components/ui/toast";
import { postRowSave, StaleWriteRefused } from "@/lib/post-row-save";
import { toastStaleWrite } from "@/lib/stale-write-toast";

type Ranking = "priority" | "effort";

export function usePitchRanking(pitch: {
  id: string;
  rev: number;
  priority: number;
  effort: number;
}) {
  const { revalidate } = useRevalidator();
  const [picked, setPicked] = useState<Partial<Record<Ranking, number>>>({});

  const pick = (field: Ranking, value: number) => {
    setPicked((current) => ({ ...current, [field]: value }));
    postRowSave({
      key: `pitch:${pitch.id}`,
      baseRev: pitch.rev,
      action: `/api/pitches/${pitch.id}/update`,
      fields: { field, value: String(value) },
    })
      .then(() => revalidate())
      .catch((error: unknown) => {
        if (error instanceof StaleWriteRefused) toastStaleWrite(error.message);
        else toast.error("Couldn't save the Pitch");
      })
      .finally(() => setPicked(({ [field]: _settled, ...rest }) => rest));
  };

  return {
    priority: picked.priority ?? pitch.priority,
    effort: picked.effort ?? pitch.effort,
    pickPriority: (value: number) => pick("priority", value),
    pickEffort: (value: number) => pick("effort", value),
  };
}
