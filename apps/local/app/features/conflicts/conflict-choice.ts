import type { ConflictChoice } from "@cvm/core/services/conflict-operations.server";

export interface ConflictRow {
  readonly id: string;
  readonly rule: string;
  readonly kind: string;
  readonly label: string;
  readonly field: string;
  readonly base: unknown;
  readonly ours: unknown;
  readonly theirs: unknown;
  readonly resolution: string | null;
  readonly resolvedValue: unknown;
}

const VALUE_RULES: ReadonlySet<string> = new Set([
  "field",
  "text",
  "move",
  "neighbour",
  "gap",
]);

export const takesValue = (conflict: ConflictRow): boolean =>
  VALUE_RULES.has(conflict.rule) && conflict.field !== "archived";

export const shownValue = (value: unknown): string => {
  if (value === null || value === undefined) return "(absent)";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
};

export const draftValue = (value: unknown): string =>
  JSON.stringify(value ?? null);

export type ParsedChoice =
  | { readonly ok: true; readonly choice: ConflictChoice }
  | { readonly ok: false; readonly refused: string };

export const choiceOfForm = (form: Record<string, unknown>): ParsedChoice => {
  const take = form.take;
  if (take === "ours" || take === "theirs")
    return { ok: true, choice: { take } };
  const value = form.value;
  if (typeof value !== "string") {
    return { ok: false, refused: "Choose ours, theirs or a value." };
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return { ok: true, choice: { value: parsed } };
  } catch {
    return {
      ok: false,
      refused: `That value is not JSON: quote text, as "New title".`,
    };
  }
};
