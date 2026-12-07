import { describe, expect, it } from "vitest";
import {
  CommitCopyIncompleteError,
  CommitNameTakenError,
  CourseNameTakenError,
  NotDraftError,
  NotFoundError,
  PublishInProgressError,
  PublishNotInProgressError,
  UnknownDBServiceError,
} from "../services/db-service-errors.js";
import { VERSION_NOT_DRAFT_MESSAGE } from "../services/version-not-draft-message.js";
import { decodeRpcError, encodeRpcError } from "./wire.js";

describe("the error round trip", () => {
  it("rebuilds a domain NotFoundError as the same tagged error", () => {
    const original = new NotFoundError({
      type: "video",
      params: { id: "vid_1" },
    });

    const rebuilt = decodeRpcError(encodeRpcError(original));

    expect(rebuilt).toBeInstanceOf(NotFoundError);
    expect(rebuilt._tag).toBe("NotFoundError");
    expect((rebuilt as NotFoundError).type).toBe("video");
    expect((rebuilt as NotFoundError).params).toEqual({ id: "vid_1" });
  });

  it("preserves VersionNotDraftError's own message across the wire", () => {
    const original = new NotDraftError({
      versionId: "ver_1",
      commitState: "published",
    });
    expect(original.message).toBe(VERSION_NOT_DRAFT_MESSAGE);

    const rebuilt = decodeRpcError(encodeRpcError(original));

    expect(rebuilt).toBeInstanceOf(NotDraftError);
    expect((rebuilt as NotDraftError).message).toBe(VERSION_NOT_DRAFT_MESSAGE);
    expect((rebuilt as NotDraftError).versionId).toBe("ver_1");
  });

  it("carries a declared message across the wire", () => {
    // `message` is a non-enumerable own property on anything extending Error,
    // so it only survives if it is asked for by name.
    const original = new CourseNameTakenError({
      name: "Alpha",
      slug: "alpha",
      message: "a course called Alpha already exists",
    });

    const payload = encodeRpcError(original);
    expect(payload.message).toBe("a course called Alpha already exists");
    expect((decodeRpcError(payload) as CourseNameTakenError).message).toBe(
      "a course called Alpha already exists"
    );
  });

  it("never puts a raw cause on the wire", () => {
    // UnknownDBServiceError wraps whatever the driver threw — a Postgres error
    // carrying the failing SQL, sometimes with values in it. That is exactly
    // what must not leave the deployed app.
    const payload = encodeRpcError(
      new UnknownDBServiceError({
        cause: new Error("select * from secrets where token = 'hunter2'"),
      })
    );

    expect(payload._tag).toBe("UnknownDBServiceError");
    expect(JSON.stringify(payload)).not.toContain("hunter2");
  });

  it("keeps the tag of an error it has never heard of", () => {
    const rebuilt = decodeRpcError({
      _tag: "SomethingInventedLater",
      detail: "whatever",
    });

    expect(rebuilt._tag).toBe("SomethingInventedLater");
    expect((rebuilt as unknown as { detail: string }).detail).toBe("whatever");
  });

  it("encodes a non-tagged throwable as an UnknownDBServiceError", () => {
    expect(encodeRpcError(new Error("boom"))._tag).toBe(
      "UnknownDBServiceError"
    );
    expect(encodeRpcError("boom")._tag).toBe("UnknownDBServiceError");
  });
});

describe("the Commit-language errors round-trip", () => {
  const errors = [
    {
      error: new NotDraftError({
        versionId: "ver_1",
        commitState: "published",
      }),
      fields: { versionId: "ver_1" },
    },
    {
      error: new CommitNameTakenError({
        repoId: "course_1",
        name: "v1.0.0",
        existingVersionId: "ver_1",
      }),
      fields: { name: "v1.0.0" },
    },
    {
      error: new CommitCopyIncompleteError({
        table: "lessons",
        sourceCount: 3,
        copyCount: 2,
        sourceVersionId: "ver_1",
      }),
      fields: { table: "lessons" },
    },
  ] as const;

  for (const { error, fields } of errors) {
    it(error._tag, () => {
      const back = decodeRpcError(encodeRpcError(error));

      expect(back).toBeInstanceOf(error.constructor);
      expect(back._tag).toBe(error._tag);
      expect(back).toMatchObject({ ...fields, message: error.message });
    });
  }

  it.each([
    "VersionNotDraftError",
    "VersionNameTakenError",
    "VersionCopyIncompleteError",
    "PendingVersionExistsError",
  ])("no longer rebuilds the retired tag %s as a class", (tag) => {
    const back = decodeRpcError({ _tag: tag, message: "old" });

    expect(back._tag).toBe(tag);
    expect(back).not.toBeInstanceOf(NotDraftError);
    expect(back).not.toBeInstanceOf(PublishInProgressError);
  });
});

describe("the Publish Status errors (#2825)", () => {
  it("PublishInProgressError round-trips with its message", () => {
    const refused = new PublishInProgressError({
      courseId: "course_1",
      commitId: "commit_1",
    });
    const back = decodeRpcError(encodeRpcError(refused));
    expect(back).toBeInstanceOf(PublishInProgressError);
    expect(back).toMatchObject({
      courseId: "course_1",
      commitId: "commit_1",
      message: refused.message,
    });
    expect(refused.message).toContain("cvm course publish reconcile course_1");
  });

  it("PublishNotInProgressError round-trips with its Publish Status", () => {
    const refused = new PublishNotInProgressError({
      commitId: "commit_1",
      publishStatus: "landed",
    });
    const back = decodeRpcError(encodeRpcError(refused));
    expect(back).toBeInstanceOf(PublishNotInProgressError);
    expect(back).toMatchObject({
      publishStatus: "landed",
      message:
        "commit_1 has no Publish in progress (its Publish Status is landed)",
    });
  });
});
