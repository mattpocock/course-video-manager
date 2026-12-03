import { useState } from "react";
import { useRevalidator } from "react-router";
import { toastSaveFailed } from "@/lib/stale-write-toast";
import { savePitchField } from "./save-pitch-field";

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
    savePitchField(pitch.id, pitch.rev, field, String(value))
      .then(() => revalidate())
      .catch(toastSaveFailed("Couldn't save the Pitch"))
      .finally(() => setPicked(({ [field]: _settled, ...rest }) => rest));
  };

  return {
    priority: picked.priority ?? pitch.priority,
    effort: picked.effort ?? pitch.effort,
    pickPriority: (value: number) => pick("priority", value),
    pickEffort: (value: number) => pick("effort", value),
  };
}
