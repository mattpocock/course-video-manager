import { landOnMain, onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ActingUser } from "./acting-user.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { COPY_PATHS } from "./version-copy-manifest.js";
import { makeDuplicateCourse } from "./db-course-duplicate.server.js";
import { createBranchOperations } from "./db-branch-operations.server.js";
import { eq } from "drizzle-orm";
import {
  columnNamesBelow,
  generateTreeBelow,
  type Overrides,
  ROWS_PER_TABLE,
  signaturesBelow,
} from "../test-utils/copy-round-trip.js";

/**
 * Commit's round-trip invariant. A fixture GENERATED from the Drizzle schema
 * puts two rows with non-default values in every column of every table below
 * the Draft; Commit copies it; then every table's rows in the Commit
 * must equal the source's, column for column, with each id and foreign key
 * replaced by the content of the row it points at. That catches a dropped
 * column (#1834), a missing table (#1839) and a wrong remap — a link pointing
 * back into the source Version — alike.
 *
 * A new table or column is covered with no edit here. A column type the
 * generator cannot fill fails loudly, and so does a column Commit drops that
 * is not in NOT_CARRIED with its reason.
 */

const ROOT = COPY_PATHS.commit.root;

/** Columns a copy deliberately does not carry, as `table.key`, with why. */
const NOT_CARRIED: Record<string, string> = {
  "section.previousCommitSectionId":
    "points at the parent Commit's row (commit-draft.test.ts)",
  "lesson.previousCommitLessonId":
    "points at the parent Commit's row (commit-draft.test.ts)",
  "section.createdAt": "a copy is a new row",
  "learning_goal.createdAt": "a copy is a new row",
  "learning_goal.sectionId":
    "retired: a goal's Section is its Lesson's (ADR 0063, mattpocock/personal-wiki#1044), so no copy writes it",
  "learning_goal_dependency.createdAt": "a copy is a new row",
  "lesson.createdAt": "a copy is a new row",
  "lesson.dependencies":
    "re-pointed by Lineage at the copy's Lessons (lesson-dependency-copy.test.ts)",
  "video.createdAt": "a copy is a new row",
  "video.updatedAt": "a copy is a new row",
  "chapter.createdAt": "a copy is a new row",
  "clip_mockup.createdAt": "a copy is a new row",
  "clip_mockup.chapterId":
    "unread since ADR 0066 (mattpocock/personal-wiki#1048) (a Clip Mockup's Chapter is the one above it); copies leave it NULL until #2846 drops it",
  "thumbnail.createdAt": "a copy is a new row",
  "thumbnail.diagramSources":
    "records the original as a source (db-thumbnail-diagram-copy.test.ts)",
  "section.rev": "a copy is a new row: its Rev starts at 0",
  "lesson.rev": "a copy is a new row: its Rev starts at 0",
  "video.rev": "a copy is a new row: its Rev starts at 0",
  "chapter.rev": "a copy is a new row: its Rev starts at 0",
  "clip_mockup.rev": "a copy is a new row: its Rev starts at 0",
};

/**
 * Values the generator must not choose itself: CHECK constraints, and foreign
 * keys that leave the Version tree. Called per row; `i` is the row's index.
 */
const overrides = (ctx: {
  snapshotId: string;
  agentSessionId: string;
}): Overrides => ({
  // CHECK video_format_valid; "short" is the non-default value.
  "video.format": () => "short",
  // A course Video never has a Pitch (moving one into a Lesson clears it).
  "video.pitchId": () => null,
  // CHECK clip_transcription_status_valid; one non-default value per row, so
  // a copy that drops the status (back to "done") fails.
  "clip.transcriptionStatus": (i) => (i % 2 === 0 ? "failed" : "queued"),
  // Row 1 is an archived Clip: Commit carries it, still archived, with its
  // Transcript Words, Web Links and Overlays (KEEPS_ARCHIVED_CLIPS).
  "clip.archived": (i) => i % 2 === 1,
  // CHECK clip_mockup_voice_status_valid. A READY voice is carried as it is,
  // WAV and all (and a ready one has no error); a failed one stays failed and
  // a pending one stays pending (`copiedVoice`).
  "clip_mockup.voiceStatus": () => "ready",
  "clip_mockup.voiceError": () => null,
  // CHECK video_recorder_valid; "cvm" is the non-default value.
  "video.recorder": () => "cvm",
  // CHECK clip_scene_override_valid.
  "clip.sceneOverride": () => "Code",
  // CHECK posting_queue_entry_state_valid; an ended state, so a Short's two
  // rows don't break its one-live-entry index. Never copied.
  "posting_queue_entry.state": () => "posted",
  // CHECKs on a Layer's kind and session file.
  "clip_layer.kind": () => "footage",
  "clip_layer.sessionFile": () => "screen",
  // CHECK clip_origin_valid; the non-default value, so a copy that drops
  // it (back to "video-editor") fails.
  "clip.origin": () => "cli",
  // CHECKs on a Recording Session and its scene events, which every copy
  // shares rather than copies.
  "recording_session.status": () => "stopped",
  "recording_session.silenceLength": () => "long",
  "recording_session.format": () => "short",
  "recording_session_scene_event.scene": () => "Code",
  // An AV Calibration is never copied, as a Recording Session is not.
  "recording_session.avCalibrationId": () => null,
  "active_time_span.activity": () => "editing",
  "active_time_span.courseId": () => null,
  "active_time_span.branchId": () => null,
  "active_time_span.userId": () => null,
  // Diagram Snapshots are shared per Diagram, not owned by a Version.
  "clip.diagramSnapshotId": () => ctx.snapshotId,
  // An Agent Session is shared by every copy of the Clips its entries are
  // on, as a Recording Session is. CHECKs on the entry's kind and via.
  "agent_session_entry.agentSessionId": () => ctx.agentSessionId,
  "agent_session_entry.kind": () => "skillCall",
  "agent_session_entry.via": () => "slashCommand",
  // CHECK clip_mockup_comment_one_parent: even rows on a Clip Mockup, odd
  // rows on a Chapter.
  "clip_mockup_comment.clipMockupId": (i) => (i % 2 === 0 ? undefined : null),
  "clip_mockup_comment.chapterId": (i) => (i % 2 === 1 ? undefined : null),
});

let testDb: TestDb;
let testLayer: Layer.Layer<CommitOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = CommitOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

async function generateVersionTree() {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Course" })
    .returning();
  const [version] = await testDb
    .insert(schema.commits)
    .values({ repoId: course!.id, name: "v1" })
    .returning();
  const [diagram] = await testDb
    .insert(schema.diagrams)
    .values({ name: "Diagram" })
    .returning();
  const [snapshot] = await testDb
    .insert(schema.diagramSnapshots)
    .values({ diagramId: diagram!.id, scene: {}, contentHash: "h" })
    .returning();
  const [agentSession] = await testDb
    .insert(schema.agentSessions)
    .values({ sourceSessionId: "claude-session" })
    .returning();
  await generateTreeBelow(
    testDb,
    ROOT,
    version!.id,
    overrides({ snapshotId: snapshot!.id, agentSessionId: agentSession!.id })
  );
  return { course: course!, version: version! };
}

describe("Commit round trip — the Commit is the Draft, row for row", () => {
  it("names only real columns in NOT_CARRIED and the overrides", () => {
    const real = columnNamesBelow(ROOT);
    for (const name of [
      ...Object.keys(NOT_CARRIED),
      ...Object.keys(overrides({ snapshotId: "", agentSessionId: "" })),
    ]) {
      expect(real.has(name), `stale entry "${name}"`).toBe(true);
    }
  });

  it("carries every column of every copied table, with ids remapped", async () => {
    const { course, version } = await generateVersionTree();

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        return yield* onFixtureBranch(
          versionOps.commitDraft({
            courseId: course.id,
            name: "v1",
            description: "",
          })
        );
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    const of = await signaturesBelow(
      testDb,
      ROOT,
      NOT_CARRIED,
      COPY_PATHS.commit.tables
    );
    const source = of(version.id);
    const copy = of(result.commit.id);
    for (const [name, decision] of Object.entries(COPY_PATHS.commit.tables)) {
      expect(source.get(name)!.length, `the fixture left "${name}" empty`).toBe(
        ROWS_PER_TABLE
      );
      if (decision === "copied") {
        expect(copy.get(name), `"${name}" did not round-trip`).toEqual(
          source.get(name)
        );
      } else {
        expect(copy.get(name), `"${name}" is notCopied`).toEqual([]);
      }
    }
  });
});

describe("Branch create round trip — the Branch's Draft is main's head Commit, row for row", () => {
  it("carries every column of every copied table, Lineage kept, with ids remapped", async () => {
    const { course } = await generateVersionTree();

    const { commit, draftId } = await Effect.runPromise(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        const { commit } = yield* onFixtureBranch(
          versionOps.commitDraft({
            courseId: course.id,
            name: "v1",
            description: "",
          })
        );
        yield* Effect.promise(() => landOnMain(testDb, course.id, commit.id));
        const branch = yield* createBranchOperations(
          DrizzleService.make(testDb)
        ).createBranch(course.id, "work");
        expect(branch.head?.id).toBe(commit.id);
        expect(branch.mergeBase).toBe(commit.id);
        const [draft] = yield* Effect.promise(() =>
          testDb
            .select({
              id: schema.commits.id,
              state: schema.commits.commitState,
            })
            .from(schema.commits)
            .where(eq(schema.commits.branchId, branch.id))
        );
        if (draft === undefined) throw new Error("the Branch has no Draft");
        expect(draft.state).toBe("draft");
        return { commit, draftId: draft.id };
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    const of = await signaturesBelow(
      testDb,
      ROOT,
      NOT_CARRIED,
      COPY_PATHS.branchCreate.tables
    );
    const head = of(commit.id);
    const branchDraft = of(draftId);
    for (const [name, decision] of Object.entries(
      COPY_PATHS.branchCreate.tables
    )) {
      if (decision === "copied") {
        expect(
          head.get(name)?.length ?? 0,
          `the head Commit has no "${name}"`
        ).toBeGreaterThan(0);
        expect(branchDraft.get(name), `"${name}" did not round-trip`).toEqual(
          head.get(name)
        );
      } else {
        expect(branchDraft.get(name), `"${name}" is notCopied`).toEqual([]);
      }
    }
  });
});

const DUPLICATE_NOT_CARRIED: Record<string, string> = {
  ...NOT_CARRIED,
  "section.lineageId": "a duplicated Course is new work, with new lineages",
  "lesson.lineageId": "a duplicated Course is new work, with new lineages",
  "learning_goal.lineageId":
    "a duplicated Course is new work, with new lineages",
  "video.lineageId":
    "a duplicated Video is a new Video (db-duplicate-course.test.ts)",
  "clip.lineageId": "a duplicated Course is new work, with new lineages",
  "chapter.lineageId": "a duplicated Course is new work, with new lineages",
  "clip_mockup.lineageId": "a duplicated Course is new work, with new lineages",
  "thumbnail.lineageId": "a duplicated Course is new work, with new lineages",
  "video.youtubeDraftTitle":
    "a YouTube Draft is for posting the source's Video, not its copy",
  "video.youtubeDraftDescription":
    "a YouTube Draft is for posting the source's Video, not its copy",
  "clip.origin":
    "a duplicated Course is a user-made copy, stamped `copy` (db-duplicate-course-drift.test.ts)",
  "thumbnail.filePath":
    "rebased onto the copy's lineage (db-duplicate-course.thumbnails.test.ts)",
};

describe("Duplicate Course round trip — the copy's Draft is the source's, row for row", () => {
  it("names only real columns in DUPLICATE_NOT_CARRIED", () => {
    const real = columnNamesBelow(ROOT);
    for (const name of Object.keys(DUPLICATE_NOT_CARRIED)) {
      expect(real.has(name), `stale entry "${name}"`).toBe(true);
    }
  });

  it("carries every column of every copied table, with ids remapped", async () => {
    const { course, version } = await generateVersionTree();

    const result = await Effect.runPromise(
      onFixtureBranch(
        makeDuplicateCourse(DrizzleService.make(testDb))({
          sourceCourseId: course.id,
          name: "Copy",
        })
      ).pipe(Effect.provide(ActingUser.test))
    );

    const of = await signaturesBelow(
      testDb,
      ROOT,
      DUPLICATE_NOT_CARRIED,
      COPY_PATHS.duplicateCourse.tables
    );
    const source = of(version.id);
    const copy = of(result.version.id);
    for (const [name, decision] of Object.entries(
      COPY_PATHS.duplicateCourse.tables
    )) {
      if (decision === "copied") {
        expect(copy.get(name), `"${name}" did not round-trip`).toEqual(
          source.get(name)
        );
      } else {
        expect(copy.get(name), `"${name}" is notCopied`).toEqual([]);
      }
    }
  });
});
