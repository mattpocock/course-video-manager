import { Command } from "@effect/cli";
import { Effect } from "effect";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { detail, emitObject, notFound } from "@/cli/helpers";
import { draftOnlyIdArg } from "../entity-id";

export const CLEAR_ANIMATIC_HELP = `Clear Animatic: archive every active Clip Mockup of a Video, once it is filmed.

It is not a Purge. Nothing is deleted: the Clip Mockups are archived, leave the
Animatic and no longer block a Publish. The Video's Chapters and Clips are left
exactly as they are. There is no restore verb.

A Course can't be Published while a Video that would ship in full still has
active Clip Mockups ('cvm course readiness' lists them under
activeClipMockupVideos). This is the verb that clears one.

DRAFT ONLY. A Commit's Video id is refused (VersionNotDraftError), never
redirected to its Draft copy: pass the Draft's id or the stable lineageId. An
unknown id is a not-found (exit 2).

Not local-only: it writes rows and touches no frame or WAV on disk.

Output (one pretty JSON object):
  videoId    the Draft Video cleared
  archived   how many Clip Mockups were archived (0 when none were active)

Examples:
  cvm video clear-animatic vid_123
  cvm course readiness course_123 | jq -r '.activeClipMockupVideos[].id' |
    xargs -n1 cvm video clear-animatic`;

export const clearAnimaticCommand = Command.make(
  "clear-animatic",
  { id: draftOnlyIdArg("video") },
  ({ id: ref }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const svc = yield* ClipMockupOperationsService;
      const result = yield* svc
        .clearAnimatic(id)
        .pipe(Effect.catchTag("NotFoundError", () => notFound("video", id)));
      yield* emitObject(result);
    })
).pipe(Command.withDescription(detail(CLEAR_ANIMATIC_HELP)));
