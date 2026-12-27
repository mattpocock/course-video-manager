export const JOB_KIND_ORIGIN = {
  noop: "automatic",
  export: "author",
  "render-vertical": "author",
  "batch-export": "author",
  autofill: "author",
  "transcribe-clips": "automatic",
  "transcribe-footage": "author",
  "measure-preview-loudness": "automatic",
  "import-footage": "author",
  "import-youtube-footage": "author",
  "upload-images": "author",
  "remove-local-images": "automatic",
  "duplicate-course": "author",
  "clip-mockup-voice": "automatic",
  "storage-move": "author",
  "storage-delete": "author",
  publish: "author",
  youtube: "author",
  "youtube-shorts": "author",
  buffer: "author",
  "ai-hero": "author",
  "skills-changelog": "author",
} as const satisfies Record<string, "author" | "automatic">;

const AUTOMATIC_JOB_KINDS: ReadonlySet<string> = new Set(
  Object.entries(JOB_KIND_ORIGIN)
    .filter(([, origin]) => origin === "automatic")
    .map(([kind]) => kind)
);

export const isAutomaticJobKind = (kind: string): boolean =>
  AUTOMATIC_JOB_KINDS.has(kind);
