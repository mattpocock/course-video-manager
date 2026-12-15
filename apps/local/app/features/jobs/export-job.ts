import { Schema } from "effect";

export const EXPORT_JOB_KIND = "export";

export const EXPORT_EVENTS = {
  exported: "exported",
} as const;

export const ExportedEvent = Schema.Struct({ path: Schema.String });
