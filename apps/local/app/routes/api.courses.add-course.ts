import { Effect, Schema } from "effect";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { makeAction } from "@/services/route-action.server";
import { redirect } from "react-router";

const addCourseSchema = Schema.Struct({
  name: Schema.String,
});

export const action = makeAction({
  input: "formData",
  errors: { CourseNameTakenError: 409 },
  effect: ({ payload }) =>
    Effect.gen(function* () {
      const result = yield* Schema.decodeUnknown(addCourseSchema)(payload);

      const courseOps = yield* CourseOperationsService;
      const versionOps = yield* CommitOperationsService;

      const course = yield* courseOps.createCourse({
        name: result.name,
      });

      yield* versionOps.createDraft({
        repoId: course.id,
        name: "v1.0",
      });

      return redirect(`/courses/${course.id}`);
    }),
});
