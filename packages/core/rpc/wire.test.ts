import { describe, expect, it } from "vitest";
import {
  CommitCopyIncompleteError,
  CommitNameTakenError,
  CourseNameTakenError,
  NotDraftError,
  NotFoundError,
  PendingVersionExistsError,
  PublishInProgressError,
  PublishNotInProgressError,
  UnknownDBServiceError,
  VersionCopyIncompleteError,
  VersionNameTakenError,
  VersionNotDraftError,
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
    const original = new VersionNotDraftError({
      versionId: "ver_1",
      commitState: "published",
    });
    expect(original.message).toBe(VERSION_NOT_DRAFT_MESSAGE);

    const rebuilt = decodeRpcError(encodeRpcError(original));

    expect(rebuilt).toBeInstanceOf(VersionNotDraftError);
    expect((rebuilt as VersionNotDraftError).message).toBe(
      VERSION_NOT_DRAFT_MESSAGE
    );
    expect((rebuilt as VersionNotDraftError).versionId).toBe("ver_1");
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

describe("a renamed error round-trips under both tags", () => {
  const renamed = [
    {
      oldError: new VersionNotDraftError({
        versionId: "ver_1",
        commitState: "published",
      }),
      newError: new NotDraftError({
        versionId: "ver_1",
        commitState: "published",
      }),
      fields: { versionId: "ver_1" },
    },
    {
      oldError: new VersionNameTakenError({
        repoId: "course_1",
        name: "v1.0.0",
        existingVersionId: "ver_1",
      }),
      newError: new CommitNameTakenError({
        repoId: "course_1",
        name: "v1.0.0",
        existingVersionId: "ver_1",
      }),
      fields: { name: "v1.0.0" },
    },
    {
      oldError: new VersionCopyIncompleteError({
        table: "lessons",
        sourceCount: 3,
        copyCount: 2,
        sourceVersionId: "ver_1",
      }),
      newError: new CommitCopyIncompleteError({
        table: "lessons",
        sourceCount: 3,
        copyCount: 2,
        sourceVersionId: "ver_1",
      }),
      fields: { table: "lessons" },
    },
  ] as const;

  for (const { oldError, newError, fields } of renamed) {
    it(`${oldError._tag} and ${newError._tag}`, () => {
      const oldBack = decodeRpcError(encodeRpcError(oldError));
      const newBack = decodeRpcError(encodeRpcError(newError));

      expect(oldBack).toBeInstanceOf(oldError.constructor);
      expect(newBack).toBeInstanceOf(newError.constructor);
      expect(oldBack._tag).toBe(oldError._tag);
      expect(newBack._tag).toBe(newError._tag);
      expect(oldBack).toMatchObject({ ...fields, message: oldError.message });
      expect(newBack).toMatchObject({ ...fields, message: oldError.message });
    });
  }
});

describe("the Publish Status errors (#2825)", () => {
  it("PublishInProgressError round-trips with its message, and its old tag still decodes", () => {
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

    const old = decodeRpcError(
      encodeRpcError(
        new PendingVersionExistsError({
          repoId: "course_1",
          pendingVersionId: "commit_1",
        })
      )
    );
    expect(old).toBeInstanceOf(PendingVersionExistsError);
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
