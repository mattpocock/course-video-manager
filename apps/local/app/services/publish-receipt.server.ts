import { Config, Effect, Option } from "effect";
import { download } from "./dropbox-http-client";
import { getValidDropboxAccessToken } from "./dropbox-auth-service";

export type PublishReceipt =
  | { readonly state: "names"; readonly commitId: string }
  | { readonly state: "absent" }
  | { readonly state: "unreadable" };

const UNREADABLE: PublishReceipt = { state: "unreadable" };
const ABSENT: PublishReceipt = { state: "absent" };

export const readPublishReceipt = Effect.fn("readPublishReceipt")(
  function* (input: { courseName: string }) {
    const dropboxRemotePath = yield* Config.option(
      Config.string("DROPBOX_REMOTE_PATH")
    );
    if (Option.isNone(dropboxRemotePath)) return UNREADABLE;
    const courseJsonPath = `${dropboxRemotePath.value}/${input.courseName}/course.json`;

    const accessToken = yield* getValidDropboxAccessToken.pipe(
      Effect.catchAll(() => Effect.succeed<string | null>(null))
    );
    if (!accessToken) return UNREADABLE;

    return yield* download({ accessToken, path: courseJsonPath }).pipe(
      Effect.map((buffer): PublishReceipt => {
        try {
          const doc: unknown = JSON.parse(buffer.toString("utf-8"));
          return typeof doc === "object" &&
            doc !== null &&
            "courseVersionId" in doc &&
            typeof doc.courseVersionId === "string"
            ? { state: "names", commitId: doc.courseVersionId }
            : ABSENT;
        } catch {
          return UNREADABLE;
        }
      }),
      Effect.catchTag("DropboxApiError", (error) =>
        Effect.succeed<PublishReceipt>(
          error.status === 409 ? ABSENT : UNREADABLE
        )
      )
    );
  }
);
