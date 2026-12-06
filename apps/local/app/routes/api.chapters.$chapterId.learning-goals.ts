import { Effect, Schema } from "effect";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { makeAction } from "@/services/route-action.server";

const setSchema = Schema.Struct({
  learningGoalIds: Schema.Array(Schema.String),
});

export const action = makeAction({
  input: "json",
  errors: {
    NotFoundError: 404,
    ChapterLearningGoalCrossSectionError: 400,
    LearningGoalArchivedError: 400,
    VersionNotDraftError: 409,
  },
  effect: ({ payload, params }) =>
    Effect.gen(function* () {
      const { learningGoalIds } =
        yield* Schema.decodeUnknown(setSchema)(payload);
      const clipOps = yield* ClipOperationsService;
      const ids = yield* clipOps.setChapterLearningGoals(
        params.chapterId ?? "",
        learningGoalIds
      );
      return { learningGoalIds: ids };
    }),
});
