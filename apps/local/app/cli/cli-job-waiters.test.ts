import { ActingUser } from "@cvm/core/services/acting-user";
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { Effect, Layer } from "effect";
import { and, eq } from "drizzle-orm";
import nodeFs from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import { createTestDb, type TestDb } from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import { DrizzleService } from "@/services/drizzle-service.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { FootageProbe } from "@/services/footage-probe";
import { installLocationRepoRoot } from "@/packages/env";
import { delay, now } from "@/packages/clock";
import { LOCAL_MACHINE_ENV_KEY } from "./env";
import {
  buildWriteLayer,
  makeRun,
  one,
  type RunResult,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let dir: string;
let roots: [string, string];

const fakeProbe = Layer.succeed(FootageProbe, {
  probe: () =>
    Effect.succeed({
      video: { width: 1920, height: 1080, sampleAspectRatio: "1:1" },
      durationSeconds: 3,
    }),
});

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  const jobsLayer = JobOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb))),
    Layer.merge(ActingUser.test)
  );
  run = makeRun(Layer.mergeAll(buildWriteLayer(testDb), jobsLayer, fakeProbe));
  vi.stubEnv(LOCAL_MACHINE_ENV_KEY, "true");
});

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  dir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "cvm-waiters-"));
  roots = [nodePath.join(dir, "d"), nodePath.join(dir, "e")];
  for (const root of roots) nodeFs.mkdirSync(root);
  vi.stubEnv("STORAGE_ROOTS", roots.join(","));
});

type Ending =
  | {
      readonly status: "succeeded" | "failed" | "interrupted" | "cancelled";
      readonly error?: unknown;
      readonly events?: readonly { type: string; data: unknown }[];
    }
  | "deleted";

const enqueued = async (kind: string, subjectId: string) => {
  for (let i = 0; i < 1_000; i++) {
    const [job] = await testDb
      .select()
      .from(schema.jobs)
      .where(
        and(eq(schema.jobs.kind, kind), eq(schema.jobs.subjectId, subjectId))
      );
    if (job) return job;
    await delay(10);
  }
  throw new Error(`no ${kind} Job for ${subjectId}`);
};

const end = async (jobId: string, ending: Ending) => {
  if (ending === "deleted") {
    await testDb.delete(schema.jobs).where(eq(schema.jobs.id, jobId));
    return;
  }
  for (const event of ending.events ?? []) {
    await testDb.insert(schema.jobEvents).values({ jobId, ...event });
  }
  await testDb
    .update(schema.jobs)
    .set({
      status: ending.status,
      error: ending.error ?? null,
      finishedAt: now(),
    })
    .where(eq(schema.jobs.id, jobId));
};

const runEnding = async (
  argv: readonly string[],
  job: { readonly kind: string; readonly subjectId: string },
  ending: Ending
) => {
  const settle = (async () => {
    const row = await enqueued(job.kind, job.subjectId);
    await delay(300);
    await end(row.id, ending);
    return row.id;
  })();
  const [result, jobId] = await Promise.all([run(argv), settle]);
  return { ...result, jobId, lines: stderrLines(result.stderr) };
};

const stderrLines = (stderr: string): unknown[] =>
  stderr
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line): unknown => JSON.parse(line));

const failed = (tag: string | null, message: string) => ({
  status: "failed" as const,
  error: { tag, message, cause: `${tag}: ${message}` },
});

const logOf = (jobId: string) =>
  nodePath.join(
    installLocationRepoRoot() ?? nodePath.resolve(),
    ".data",
    "logs",
    "jobs",
    `${jobId}.jsonl`
  );

describe("short render, as it waits on its Job", () => {
  let videoId: string;
  beforeEach(async () => {
    const [v] = await testDb
      .insert(schema.videos)
      .values({ title: "s.mp4", originalFootagePath: "f.mp4", format: "short" })
      .returning();
    if (!v) throw new Error("no Video inserted");
    videoId = v.id;
  });
  const render = (ending: Ending) =>
    runEnding(
      ["short", "render", videoId],
      { kind: "render-vertical", subjectId: videoId },
      ending
    );
  const waiting = {
    event: "waiting",
    message:
      "the sidecar is not running: the render starts when it does (`pnpm dev` or `pnpm start` runs it)",
  };

  it("prints the file the Job rendered", async () => {
    const r = await render({
      status: "succeeded",
      events: [{ type: "rendered", data: { path: "/finished/s.mp4" } }],
    });
    expect(r.exitCode).toBe(0);
    expect(one(r.stdout)).toEqual({ videoId, path: "/finished/s.mp4" });
    expect(r.lines).toEqual([waiting]);
  });

  it("ends with the render's own error, exit 4", async () => {
    const r = await render(failed("RenderVerticalError", "overlay broke"));
    expect(r.exitCode).toBe(4);
    expect(r.stdout).toBe("");
    expect(r.lines).toEqual([
      waiting,
      { _tag: "RenderVerticalError", message: "overlay broke" },
    ]);
  });

  it("names a failure with no tag ShortRenderFailedError, exit 4", async () => {
    const r = await render({ status: "failed", error: null });
    expect(r.exitCode).toBe(4);
    expect(r.lines).toEqual([
      waiting,
      { _tag: "ShortRenderFailedError", message: "the vertical render failed" },
    ]);
  });

  it("names a failure with a tag it has no error for ShortRenderFailedError, keeping the tag, exit 4", async () => {
    const r = await render(failed("SystemError", "EACCES"));
    expect(r.exitCode).toBe(4);
    expect(r.lines.at(-1)).toEqual({
      _tag: "ShortRenderFailedError",
      failedWith: "SystemError",
      message: "EACCES",
    });
  });

  it("ends a Video deleted under the Job as not found, exit 2", async () => {
    const r = await render(failed("NotFoundError", "no video v1"));
    expect(r.exitCode).toBe(2);
    expect(r.lines.at(-1)).toMatchObject({
      _tag: "NotFoundError",
      message: "no video v1",
    });
  });

  it("ends a cut-off or cancelled Job ShortRenderInterruptedError, exit 4", async () => {
    for (const status of ["interrupted", "cancelled"] as const) {
      const r = await render({ status });
      expect(r.exitCode).toBe(4);
      expect(r.lines).toEqual([
        waiting,
        {
          _tag: "ShortRenderInterruptedError",
          jobId: r.jobId,
          message: `the render Job ${r.jobId} was cut off (its Sidecar stopped). Run 'cvm short render' again.`,
        },
      ]);
      await testDb.delete(schema.jobs);
    }
  });

  it("ends a Job that left no file, or vanished, ShortRenderLostError, exit 4", async () => {
    const noFile = await render({ status: "succeeded" });
    expect(noFile.exitCode).toBe(4);
    expect(noFile.lines.at(-1)).toEqual({
      _tag: "ShortRenderLostError",
      jobId: noFile.jobId,
      message: `the render Job ${noFile.jobId} succeeded but did not record its file: look in finished-videos/`,
    });
    await testDb.delete(schema.jobs);

    const gone = await render("deleted");
    expect(gone.exitCode).toBe(4);
    expect(gone.lines.at(-1)).toEqual({
      _tag: "ShortRenderLostError",
      jobId: gone.jobId,
      message: `no Job ${gone.jobId}: it was never enqueued, or was deleted`,
    });
  });

  it("--no-wait gives the Job's log as an absolute path", async () => {
    const r = await run(["short", "render", "--no-wait", videoId]);
    const queued = one<{ jobId: string; log: string }>(r.stdout);
    expect(queued.log).toBe(logOf(queued.jobId));
  });
});

describe("video export, as it waits on its Job", () => {
  let videoId: string;
  beforeEach(async () => {
    const [v] = await testDb
      .insert(schema.videos)
      .values({ title: "e.mp4", originalFootagePath: "f.mp4" })
      .returning();
    if (!v) throw new Error("no Video inserted");
    videoId = v.id;
  });
  const exportOf = (ending: Ending) =>
    runEnding(
      ["video", "export", videoId],
      { kind: "export", subjectId: videoId },
      ending
    );
  const waitingFor = (jobId: string) => ({
    event: "waiting",
    jobId,
    message:
      "the sidecar is not running: the Export starts when it does (`pnpm dev` or `pnpm start` runs it)",
  });

  it("prints the file the Job exported", async () => {
    const r = await exportOf({
      status: "succeeded",
      events: [{ type: "exported", data: { path: "/finished/e.mp4" } }],
    });
    expect(r.exitCode).toBe(0);
    expect(one(r.stdout)).toEqual({
      videoId,
      jobId: r.jobId,
      status: "succeeded",
      path: "/finished/e.mp4",
    });
    expect(r.lines).toEqual([waitingFor(r.jobId)]);
  });

  it("rebuilds an ExportError and names any other failure ExportJobFailedError, exit 4", async () => {
    const own = await exportOf(failed("ExportError", "ffmpeg exited 1"));
    expect(own.exitCode).toBe(4);
    expect(own.lines).toEqual([
      waitingFor(own.jobId),
      { _tag: "ExportError", message: "ffmpeg exited 1" },
    ]);
    await testDb.delete(schema.jobs);

    const other = await exportOf(failed("FfmpegCrashedError", "crashed"));
    expect(other.exitCode).toBe(4);
    expect(other.lines.at(-1)).toEqual({
      _tag: "ExportJobFailedError",
      jobId: other.jobId,
      message: "crashed",
      failedWith: "FfmpegCrashedError",
    });
    await testDb.delete(schema.jobs);

    const unreadable = await exportOf({ status: "failed", error: "boom" });
    expect(unreadable.exitCode).toBe(4);
    expect(unreadable.lines.at(-1)).toEqual({
      _tag: "ExportJobFailedError",
      jobId: unreadable.jobId,
      message: "the Export failed",
      failedWith: null,
    });
  });

  it("gives a cut-off Job and a cancelled one each their own error, exit 4", async () => {
    const cut = await exportOf({ status: "interrupted" });
    expect(cut.exitCode).toBe(4);
    expect(cut.lines.at(-1)).toEqual({
      _tag: "ExportInterruptedError",
      jobId: cut.jobId,
      message: `the Export Job ${cut.jobId} was cut off (its Sidecar stopped). Run 'cvm video export' again.`,
    });
    await testDb.delete(schema.jobs);

    const cancelled = await exportOf({ status: "cancelled" });
    expect(cancelled.exitCode).toBe(4);
    expect(cancelled.lines.at(-1)).toEqual({
      _tag: "ExportCancelledError",
      jobId: cancelled.jobId,
      message: `the Export was cancelled (Job ${cancelled.jobId}). Run 'cvm video export' again to start a new one.`,
    });
  });

  it("ends a Job that left no file, or vanished, ExportLostError, exit 4", async () => {
    const noFile = await exportOf({
      status: "succeeded",
      events: [{ type: "exported", data: { notAPath: 1 } }],
    });
    expect(noFile.exitCode).toBe(4);
    expect(noFile.lines.at(-1)).toEqual({
      _tag: "ExportLostError",
      jobId: noFile.jobId,
      message: `the Export Job ${noFile.jobId} succeeded but did not record its file: look in finished-videos/`,
    });
    await testDb.delete(schema.jobs);

    const gone = await exportOf("deleted");
    expect(gone.exitCode).toBe(4);
    expect(gone.lines.at(-1)).toEqual({
      _tag: "ExportLostError",
      jobId: gone.jobId,
      message: `no Job ${gone.jobId}: it was never enqueued, or was deleted`,
    });
  });

  it("--no-wait gives the Job's log as an absolute path", async () => {
    const r = await run(["video", "export", "--no-wait", videoId]);
    const queued = one<{ jobId: string; log: string }>(r.stdout);
    expect(queued.log).toBe(logOf(queued.jobId));
  });
});

describe("footage transcribe, as it waits on its Job", () => {
  let file: string;
  beforeEach(() => {
    file = nodePath.join(dir, "talk.mp4");
    nodeFs.writeFileSync(file, "bytes");
  });
  const transcribe = (ending: Ending) =>
    runEnding(
      ["footage", "transcribe", file],
      { kind: "transcribe-footage", subjectId: file },
      ending
    );
  const waiting = {
    event: "waiting",
    message:
      "the sidecar is not running: the transcription starts when it does (`pnpm dev` or `pnpm start` runs it)",
  };
  const summary = () => ({
    path: file,
    sidecar: `${file}.transcript.json`,
    sourceHash: "abc",
    transcribedAt: "2026-01-01T00:00:00.000Z",
    words: 3,
    segments: 1,
  });

  it("prints the summary the Job recorded", async () => {
    const r = await transcribe({
      status: "succeeded",
      events: [{ type: "footage-transcribed", data: summary() }],
    });
    expect(r.exitCode).toBe(0);
    expect(one(r.stdout)).toEqual(summary());
    expect(r.lines).toEqual([waiting]);
  });

  it("ends with Whisper's own error, exit 4, and a vanished file as invalid input, exit 3", async () => {
    const whisper = await transcribe(
      failed("CouldNotTranscribeError", "Whisper failed")
    );
    expect(whisper.exitCode).toBe(4);
    expect(whisper.lines).toEqual([
      waiting,
      { _tag: "CouldNotTranscribeError", message: "Whisper failed" },
    ]);
    await testDb.delete(schema.jobs);

    const missing = await transcribe(
      failed("FootageFileMissingError", `no such footage file: ${file}`)
    );
    expect(missing.exitCode).toBe(3);
    expect(missing.lines.at(-1)).toEqual({
      _tag: "ParseError",
      entity: "footage",
      message: `no such footage file: ${file}`,
    });
    await testDb.delete(schema.jobs);

    const untagged = await transcribe({ status: "failed", error: null });
    expect(untagged.exitCode).toBe(4);
    expect(untagged.lines.at(-1)).toEqual({
      _tag: "FootageTranscriptionFailedError",
      message: "the footage transcription failed",
    });
  });

  it("names a failure with a tag it has no error for FootageTranscriptionFailedError, keeping the tag, exit 4", async () => {
    const r = await transcribe(failed("SystemError", "EACCES"));
    expect(r.exitCode).toBe(4);
    expect(r.lines.at(-1)).toEqual({
      _tag: "FootageTranscriptionFailedError",
      failedWith: "SystemError",
      message: "EACCES",
    });
  });

  it("ends a cut-off or cancelled Job FootageTranscriptionInterruptedError, exit 4", async () => {
    for (const status of ["interrupted", "cancelled"] as const) {
      const r = await transcribe({ status });
      expect(r.exitCode).toBe(4);
      expect(r.lines.at(-1)).toEqual({
        _tag: "FootageTranscriptionInterruptedError",
        jobId: r.jobId,
        message: `the transcription of ${file} was cut off (its Sidecar stopped). Run 'cvm footage transcribe' again: the chunks Whisper already answered are cached and are not sent again.`,
      });
      await testDb.delete(schema.jobs);
    }
  });

  it("ends a Job that left no transcript, or vanished, FootageTranscriptionLostError, exit 4", async () => {
    const noTranscript = await transcribe({ status: "succeeded" });
    expect(noTranscript.exitCode).toBe(4);
    expect(noTranscript.lines.at(-1)).toEqual({
      _tag: "FootageTranscriptionLostError",
      jobId: noTranscript.jobId,
      message: `the transcription Job ${noTranscript.jobId} succeeded, but no transcript is beside ${file}: run 'cvm footage transcribe' again`,
    });
    await testDb.delete(schema.jobs);

    const gone = await transcribe("deleted");
    expect(gone.exitCode).toBe(4);
    expect(gone.lines.at(-1)).toEqual({
      _tag: "FootageTranscriptionLostError",
      jobId: gone.jobId,
      message: `no Job ${gone.jobId}: it was never enqueued, or was deleted`,
    });
  });

  it("--no-wait gives the Job's log as an absolute path", async () => {
    const r = await run(["footage", "transcribe", "--no-wait", file]);
    const queued = one<{ jobId: string; log: string }>(r.stdout);
    expect(queued.log).toBe(logOf(queued.jobId));
  });
});

describe("footage import, as it waits on its import Job", () => {
  let source: string;
  let destination: string;
  beforeEach(() => {
    source = nodePath.join(dir, "interview.mp4");
    nodeFs.writeFileSync(source, "bytes");
    destination = nodePath.join(
      roots[0],
      "raw-footage",
      "imported",
      "interview.mp4"
    );
  });
  const importOf = (ending: Ending) =>
    runEnding(
      ["footage", "import", source],
      { kind: "import-footage", subjectId: destination },
      ending
    );

  it("ends with the import's own message, FootageImportError, exit 4, and no waiting line", async () => {
    const r = await importOf(failed("FootageImportError", "disk full"));
    expect(r.exitCode).toBe(4);
    expect(r.stdout).toBe("");
    expect(r.lines).toEqual([
      { _tag: "FootageImportError", message: "disk full" },
    ]);
    await testDb.delete(schema.jobs);

    const unreadable = await importOf({ status: "failed", error: null });
    expect(unreadable.lines).toEqual([
      {
        _tag: "FootageImportError",
        message: `the import Job ${unreadable.jobId} failed`,
      },
    ]);
  });

  it("ends a cut-off or cancelled import FootageImportInterruptedError, exit 4", async () => {
    for (const status of ["interrupted", "cancelled"] as const) {
      const r = await importOf({ status });
      expect(r.exitCode).toBe(4);
      expect(r.lines).toEqual([
        {
          _tag: "FootageImportInterruptedError",
          jobId: r.jobId,
          message:
            "the import was cut off (its Sidecar stopped) and no file was placed: run 'cvm footage import' again",
        },
      ]);
      await testDb.delete(schema.jobs);
    }
  });

  it("ends a vanished import Job FootageImportError, exit 4", async () => {
    const r = await importOf("deleted");
    expect(r.exitCode).toBe(4);
    expect(r.lines).toEqual([
      {
        _tag: "FootageImportError",
        message: `the import Job ${r.jobId} is gone`,
      },
    ]);
  });
});
