import { SystemError } from "@effect/platform/Error";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { offlineRootMessage } from "@/packages/storage";
import { makeTestCliOutput } from "./output";
import { renderToExitCode } from "./render";
import {
  CommitCopyIncompleteError,
  CommitNameTakenError,
  NotDraftError,
  VersionCopyIncompleteError,
  VersionNameTakenError,
  VersionNotDraftError,
} from "@/services/db-service-errors";
import { readEnv } from "@/packages/env";

// Two made-up roots: nothing here touches the disk.
const ROOTS = "/tmp/cvm-render-test-d,/tmp/cvm-render-test-e";
const previous = readEnv("STORAGE_ROOTS");

beforeEach(() => {
  process.env.STORAGE_ROOTS = ROOTS;
});

afterEach(() => {
  if (previous === undefined) delete process.env.STORAGE_ROOTS;
  else process.env.STORAGE_ROOTS = previous;
});

describe("renderToExitCode, on an Offline Storage Root", () => {
  it("renders any command's raw ENODEV as the Offline message, naming the root", async () => {
    // What `fs.exists` failed with on 2026-10-27, from `cvm file add`.
    const path = "/tmp/cvm-render-test-e/video-files/lineage/writer-notes.md";
    const enodev = new SystemError({
      reason: "Unknown",
      module: "FileSystem",
      method: "access",
      pathOrDescriptor: path,
      cause: Object.assign(
        new Error(`ENODEV: no such device, access '${path}'`),
        { code: "ENODEV" }
      ),
    });
    const out = makeTestCliOutput();

    const exitCode = await Effect.runPromise(
      renderToExitCode(Effect.fail(enodev)).pipe(Effect.provide(out.layer))
    );

    expect(exitCode).toBe(4);
    expect(JSON.parse(out.stderr())).toEqual({
      _tag: "StorageRootOfflineError",
      root: "/tmp/cvm-render-test-e",
      message: offlineRootMessage("/tmp/cvm-render-test-e"),
    });
    expect(out.stderr()).not.toContain("ENODEV");
  });
});

describe("renderToExitCode, on a renamed error", () => {
  const exitCodeOf = async (error: { readonly _tag: string }) => {
    const out = makeTestCliOutput();
    const exitCode = await Effect.runPromise(
      renderToExitCode(Effect.fail(error)).pipe(Effect.provide(out.layer))
    );
    const rendered: unknown = JSON.parse(out.stderr());
    return { exitCode, rendered };
  };

  const notDraft = { versionId: "ver_1", commitState: "published" };
  const nameTaken = { repoId: "c", name: "v1.0.0", existingVersionId: "ver_1" };
  const copyShort = {
    table: "lessons",
    sourceCount: 3,
    copyCount: 2,
    sourceVersionId: "ver_1",
  };

  it.each([
    [new VersionNotDraftError(notDraft), new NotDraftError(notDraft), 3],
    [
      new VersionNameTakenError(nameTaken),
      new CommitNameTakenError(nameTaken),
      4,
    ],
    [
      new VersionCopyIncompleteError(copyShort),
      new CommitCopyIncompleteError(copyShort),
      4,
    ],
  ])(
    "%s and its renamed twin both exit %i",
    async (oldError, newError, code) => {
      const oldTag = oldError._tag;
      const newTag = newError._tag;
      const old = await exitCodeOf(oldError);
      const renamed = await exitCodeOf(newError);

      expect(old).toMatchObject({ exitCode: code, rendered: { _tag: oldTag } });
      expect(renamed).toMatchObject({
        exitCode: code,
        rendered: { _tag: newTag },
      });
    }
  );
});
