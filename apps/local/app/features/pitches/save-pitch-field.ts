import { postRowSave } from "@/lib/post-row-save";

export const savePitchField = (
  pitchId: string,
  baseRev: number,
  field: string,
  value: string
) =>
  postRowSave({
    key: `pitch:${pitchId}`,
    baseRev,
    action: `/api/pitches/${pitchId}/update`,
    fields: { field, value },
    keepalive: true,
  });
