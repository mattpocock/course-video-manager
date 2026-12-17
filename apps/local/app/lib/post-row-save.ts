import { httpRequest } from "@/packages/http";
import { parse409Message } from "@/services/version-not-draft-message";
import { isStaleWriteMessage } from "@/services/stale-write-message";
import { rowSaves, type RowKey } from "./row-saves";
import { announceBranchWrite } from "@/features/branch-bar/branch-writes";

export class RowSaveFailed extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export class StaleWriteRefused extends RowSaveFailed {}

type RowSave = {
  key: RowKey;
  baseRev: number;
  action: string;
  keepalive?: boolean;
} & (
  | { fields: Record<string, string | readonly string[]>; json?: never }
  | { json: Record<string, unknown>; fields?: never }
);

const requestBody = (save: RowSave, expectedRev: number): BodyInit => {
  if (save.json !== undefined) {
    return JSON.stringify({ ...save.json, expectedRev });
  }
  const form = new FormData();
  for (const [name, value] of Object.entries(save.fields)) {
    for (const each of typeof value === "string" ? [value] : value) {
      form.append(name, each);
    }
  }
  form.append("expectedRev", String(expectedRev));
  return form;
};

export type RowSaveAnswer = Record<string, unknown> & { rev: number };

const withRev = (answer: unknown): RowSaveAnswer => {
  if (
    typeof answer === "object" &&
    answer !== null &&
    "rev" in answer &&
    typeof answer.rev === "number"
  ) {
    return { ...answer, rev: answer.rev };
  }
  throw new Error("Save failed: the action did not answer a Rev");
};

export function postRowSave(save: RowSave): Promise<RowSaveAnswer> {
  return rowSaves.save(save.key, save.baseRev, async (expectedRev) => {
    const response = await httpRequest(save.action, {
      method: "POST",
      body: requestBody(save, expectedRev),
      keepalive: save.keepalive,
      ...(save.json !== undefined && {
        headers: { "Content-Type": "application/json" },
      }),
    });
    if (!response.ok) {
      const message = parse409Message(await response.text());
      if (response.status === 409 && isStaleWriteMessage(message)) {
        throw new StaleWriteRefused(message, response.status);
      }
      throw new RowSaveFailed(message || "Save failed", response.status);
    }
    const answer = withRev(await response.json());
    announceBranchWrite();
    return answer;
  });
}
