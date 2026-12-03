import { useState, type FormEvent } from "react";
import { after } from "@/packages/clock";
import { useRevalidator } from "react-router";
import { postRowSave } from "@/lib/post-row-save";
import { toastSaveFailed } from "@/lib/stale-write-toast";

type DeliverableRow = { id: string; rev: number };

export const saveDeliverable = (
  d: DeliverableRow,
  fields: Record<string, string | readonly string[]>
) =>
  postRowSave({
    key: `deliverable:${d.id}`,
    baseRev: d.rev,
    action: `/api/deliverables/${d.id}/update`,
    fields,
  });

export const saveDeliverableStatus = (
  d: DeliverableRow,
  status: "planned" | "done" | "cancelled"
) =>
  postRowSave({
    key: `deliverable:${d.id}`,
    baseRev: d.rev,
    action: `/api/deliverables/${d.id}/update-status`,
    fields: { status },
  });

export function useSaveDeliverableEdit(
  d: DeliverableRow | undefined,
  onSaved: () => void,
  creating: boolean
) {
  const { revalidate } = useRevalidator();
  const [saving, setSaving] = useState(false);

  const saveEdit = (form: HTMLFormElement) => {
    if (!d) return;
    const sent = new FormData(form);
    const text = (name: string) => String(sent.get(name) ?? "");
    const all = (name: string) => sent.getAll(name).map(String);
    setSaving(true);
    saveDeliverable(d, {
      title: text("title"),
      date: text("date"),
      notes: text("notes"),
      status: text("status"),
      courseIds: all("courseIds"),
      pitchIds: all("pitchIds"),
    })
      .then(() => {
        onSaved();
        return revalidate();
      })
      .catch(toastSaveFailed("Failed to save the deliverable"))
      .finally(() => setSaving(false));
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (!d) {
      after(0, onSaved);
      return;
    }
    e.preventDefault();
    saveEdit(e.currentTarget);
  };

  return { submitting: saving || creating, onSubmit };
}
