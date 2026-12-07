import { handleCourseEditorEvent } from "@/services/course-editor-service-handler";
import { CourseEditorEventSchema } from "@/services/course-editor-service.schemas";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import { makeAction } from "@/services/route-action.server";
import { Effect, Option, Schema } from "effect";
import { data } from "react-router";
import {
  reportCourseEditorResult,
  type CourseEditorRefusal,
} from "@/features/course-view/course-editor-failure";
import type { Route } from "./+types/api.course-editor";
import { oneAtATime } from "@/lib/one-at-a-time";

const refuse = (error: { message: string }) =>
  Effect.succeed(
    data<CourseEditorRefusal>({ refused: error.message }, { status: 409 })
  );

export const action = makeAction({
  input: "json",
  errors: {
    NotFoundError: 404,
  },
  effect: ({ payload }) =>
    Effect.gen(function* () {
      const event = yield* Schema.decodeUnknown(CourseEditorEventSchema)(
        payload
      );

      const result = yield* handleCourseEditorEvent(event as CourseEditorEvent);

      return result ?? null;
    }).pipe(
      Effect.catchTags({
        SectionPathTakenError: refuse,
        VersionNotDraftError: refuse,
        StaleWriteError: refuse,
        LessonHasVideosError: refuse,
      })
    ),
});

const oneSaveAtATime = oneAtATime();

export async function clientAction({
  request,
  serverAction,
}: Route.ClientActionArgs) {
  const sent: unknown = await request
    .clone()
    .json()
    .catch(() => null);
  const event = Option.getOrNull(
    Schema.decodeUnknownOption(CourseEditorEventSchema)(sent)
  );
  const result = await oneSaveAtATime(serverAction);
  reportCourseEditorResult(result, event);
  return result;
}
