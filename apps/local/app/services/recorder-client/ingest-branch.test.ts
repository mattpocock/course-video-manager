import { landOnMain, onFixtureBranch } from "@/test-utils/fixture-branch";
import { afterAll, describe, expect, it } from "vitest";
import nodeFs from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import { and, eq } from "drizzle-orm";
import { Effect, Either, Layer } from "effect";
import {
  clips,
  commits,
  lessons,
  recordingSessions,
  sections,
  videos,
} from "@/db/schema";
import { edits } from "@cvm/core/db/schema-edit";
import { ActingUser } from "@cvm/core/services/acting-user";
import { CommitOperationsService } from "@cvm/core/services/db-commit-operations.server";
import { createBranchOperations } from "@cvm/core/services/db-branch-operations.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { assertUnder } from "@/services/assert-under";
import { seedDraft } from "@/test-utils/autofill-service-test-setup";
import type { RecordingSessionEvent } from "recorder-service/protocol";
import { setupClipServiceTests, testDb } from "../clip-service-test-setup";
import { requireRecordableVideo } from "./record-guard.server";
import { ingestAndReport, ingestRecorderEvent } from "./ingest.server";
import type { SequencedEvent } from "./sequencer";

setupClipServiceTests();

const SESSION = "22222222-3333-4444-5555-666666666666";
const footageDir = nodeFs.mkdtempSync(
  nodePath.join(os.tmpdir(), "ingest-branch-")
);
afterAll(() =>
  nodeFs.rmSync(assertUnder(os.tmpdir(), footageDir), {
    recursive: true,
    force: true,
  })
);
const FILES = {
  camera: nodePath.join(footageDir, "camera.mkv"),
  screen: nodePath.join(footageDir, "screen.mkv"),
  mic: nodePath.join(footageDir, "mic.mkv"),
};

const db = () => DrizzleService.make(testDb);

const layer = () =>
  Layer.mergeAll(
    ActingUser.test,
    JobOperationsService.Default,
    ClipOperationsService.Default,
    CommitOperationsService.Default
  ).pipe(Layer.provide(Layer.succeed(DrizzleService, db())));

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | ActingUser
    | JobOperationsService
    | ClipOperationsService
    | CommitOperationsService
  >
) => Effect.runPromise(effect.pipe(Effect.provide(layer())));

const branchOps = () => createBranchOperations(db());

const required = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`expected ${what}`);
  return value;
};

const started = (videoId: string): SequencedEvent => ({
  type: "recording-started",
  seq: 1,
  recordingSessionId: SESSION,
  videoId,
  t0Ms: 1_760_000_000_000,
  silenceLength: "short",
  files: FILES,
});

const take = (seq: number, from: number, to: number): SequencedEvent => ({
  type: "speech-ended",
  seq,
  recordingSessionId: SESSION,
  fileTime: to,
  startFileTime: from,
});

const stopped = (seq: number): SequencedEvent =>
  ({
    type: "recording-stopped",
    seq,
    recordingSessionId: SESSION,
    reason: "requested",
    fileTime: 30,
    files: FILES,
    exitCodes: { screen: 0, camera: 0 },
    framesLost: { camera: 0, screen: 0 },
    errors: [],
  }) satisfies RecordingSessionEvent;

const ingest = async (...events: SequencedEvent[]) => {
  const results = [];
  for (const event of events)
    results.push(await run(ingestAndReport(db(), event, async () => null)));
  return results;
};

const seedBranch = async () => {
  const { courseId, videoIds } = await seedDraft(testDb, [
    { path: "01-intro", videos: [{ title: "Explainer", clips: [] }] },
  ]);
  const mainDraftVideo = required(videoIds["01-intro/Explainer"], "a Video");
  const { commit: v1 } = await run(
    onFixtureBranch(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.commitDraft({ courseId, name: "v1", description: "" })
      )
    )
  );
  await landOnMain(testDb, courseId, v1.id);
  const rework = await run(branchOps().createBranch(courseId, "rework"));
  const { lineageId } = required(
    await testDb.query.videos.findFirst({
      where: eq(videos.id, mainDraftVideo),
    }),
    "main's Draft Video"
  );
  const videoOf = async (where: ReturnType<typeof and>) =>
    required(
      (
        await testDb
          .select({ id: videos.id })
          .from(videos)
          .innerJoin(lessons, eq(lessons.id, videos.lessonId))
          .innerJoin(sections, eq(sections.id, lessons.sectionId))
          .innerJoin(commits, eq(commits.id, sections.commitId))
          .where(and(eq(videos.lineageId, lineageId), where))
      )[0],
      "a Video of the Lineage"
    ).id;
  return {
    courseId,
    mainDraftVideo,
    headVideo: await videoOf(eq(commits.id, v1.id)),
    reworkVideo: await videoOf(
      and(eq(commits.branchId, rework.id), eq(commits.commitState, "draft"))
    ),
  };
};

const takesOn = async (videoId: string) =>
  testDb.query.clips.findMany({
    where: and(
      eq(clips.videoId, videoId),
      eq(clips.recordingSessionId, SESSION)
    ),
  });

const readSession = () =>
  testDb.query.recordingSessions.findFirst({
    where: eq(recordingSessions.id, SESSION),
  });

const deleteRework = (courseId: string) =>
  Effect.runPromise(
    Effect.either(branchOps().deleteBranch(courseId, "rework")).pipe(
      Effect.provide(ActingUser.test)
    )
  );

const setSessionStatus = (status: "recording" | "stopped") =>
  testDb
    .update(recordingSessions)
    .set({ status })
    .where(eq(recordingSessions.id, SESSION));

describe("filming on a Branch", () => {
  it("lands a take on the Branch's own Video only, and its Edit names the Branch", async () => {
    const seed = await seedBranch();

    await ingest(started(seed.reworkVideo), take(2, 2, 5), stopped(3));

    expect(await takesOn(seed.reworkVideo)).toHaveLength(1);
    expect(await takesOn(seed.mainDraftVideo)).toEqual([]);
    expect(await takesOn(seed.headVideo)).toEqual([]);
    const clipEdits = await testDb
      .select({ branch: edits.branch })
      .from(edits)
      .where(and(eq(edits.entityKind, "clip"), eq(edits.action, "create")));
    expect(clipEdits.map((e) => e.branch)).toEqual(["rework"]);
  });

  it("refuses Record on main's head Commit, and saves nothing of a Recording Session there", async () => {
    const seed = await seedBranch();

    const record = await Effect.runPromise(
      Effect.either(requireRecordableVideo(db(), seed.headVideo)).pipe(
        Effect.provide(ActingUser.test)
      )
    );
    expect(Either.isLeft(record) && record.left._tag).toBe("NotDraftError");

    const [result] = await ingest(started(seed.headVideo));
    expect(result).toMatchObject({ refused: true });
    expect(await readSession()).toBeUndefined();
  });

  it("refuses to delete the Branch while one of its Videos is recording", async () => {
    const seed = await seedBranch();
    await ingest(started(seed.reworkVideo));

    const deleted = await deleteRework(seed.courseId);

    expect(Either.isLeft(deleted) && deleted.left).toMatchObject({
      _tag: "BranchRefusedError",
      reason: "recording",
    });
  });

  it("refuses a take that lands after its Branch closed with a typed error, told to every editor, keeping the Recording Session and its Footage", async () => {
    const seed = await seedBranch();
    nodeFs.writeFileSync(assertUnder(footageDir, FILES.mic), "mic footage");
    await ingest(started(seed.reworkVideo), stopped(4));
    expect(Either.isRight(await deleteRework(seed.courseId))).toBe(true);

    const late = take(2, 2, 5);
    const failure = await run(
      Effect.either(ingestRecorderEvent(db(), late, async () => null))
    );
    expect(Either.isLeft(failure) && failure.left).toMatchObject({
      _tag: "TakeVideoGoneError",
      recordingSessionId: SESSION,
    });

    const [reported] = await ingest(late);
    expect(reported).toMatchObject({ videoId: null, everyEditor: true });
    expect(reported?.messages).toHaveLength(1);
    expect(reported?.messages[0]).toMatchObject({
      type: "recorder-failed",
      toast: true,
    });
    expect(
      reported?.messages[0]?.type === "recorder-failed" &&
        reported.messages[0].message
    ).toContain("Its Footage is kept on disk");
    expect(await readSession()).toMatchObject({
      id: SESSION,
      videoId: null,
      status: "stopped",
    });
    expect(nodeFs.existsSync(FILES.mic)).toBe(true);
  });

  it("still stores a stop that arrives after the Video is gone", async () => {
    const seed = await seedBranch();
    await ingest(started(seed.reworkVideo));
    await setSessionStatus("stopped");
    expect(Either.isRight(await deleteRework(seed.courseId))).toBe(true);
    await setSessionStatus("recording");

    const [result] = await ingest(stopped(3));

    expect(result).toEqual({ videoId: null, messages: [] });
    expect((await readSession())?.status).toBe("stopped");
  });
});
