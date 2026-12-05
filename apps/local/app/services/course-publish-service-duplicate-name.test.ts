import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { CoursePublishService } from "@/services/course-publish-service";
import {
  setupPublishServiceTests,
  setupPublishableCourse as setup,
} from "./course-publish-service-test-setup";
import { ANNOUNCE_NOTHING } from "@/packages/course-json";

setupPublishServiceTests();

/**
 * Two Publishes of one name, both enqueued before either ran (`cvm course
 * publish` then again with `--wait`; a retry after a `--wait` poll error; two
 * tabs; a tab and the CLI). Both pass the CLI's pre-enqueue name check, since
 * the name is only written at the Commit. The lane then runs them one after
 * the other: the second must be refused at the Commit, not released under the
 * same name.
 */
describe("CoursePublishService — a publish name is checked at the Commit", () => {
  it("refuses the second of two queued Publishes of one name, as a validation error", async () => {
    const { course, version, run } = await setup();
    const publishV1 = Effect.gen(function* () {
      const svc = yield* CoursePublishService;
      return yield* svc.publish({
        courseId: course.id,
        versionName: "v1.0.0",
        versionDescription: "d",
        includeTodoLessons: true,
        placeholderFloor: ANNOUNCE_NOTHING,
      });
    });

    const result = await run(
      Effect.gen(function* () {
        yield* publishV1;
        const second = yield* publishV1.pipe(Effect.flip);
        const versionOps = yield* VersionOperationsService;
        return {
          second,
          versions: yield* versionOps.getCourseVersions(course.id),
        };
      })
    );

    expect(result.second).toMatchObject({
      _tag: "PublishValidationError",
      versionNameTaken: "v1.0.0",
    });
    // One release of v1.0.0, and the Draft is still the Draft.
    const draft = result.versions.find((v) => v.id === version.id);
    const release = result.versions.find((v) => v.id !== version.id);
    expect(draft?.commitState).toBe("draft");
    expect(release).toMatchObject({ name: "v1.0.0", commitState: "published" });
    expect(result.versions).toHaveLength(2);
  });
});
