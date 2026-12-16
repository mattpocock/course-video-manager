import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { VideoOperationsService } from "./db-video-operations.server.js";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { CourseWriteService } from "./course-write-service.js";
import type { ExpectedRev } from "./stale-write-guard.server.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let layer: Layer.Layer<
  | LessonSectionOperationsService
  | VideoOperationsService
  | CourseWriteService
  | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  layer = Layer.mergeAll(
    ActingUser.test,
    LessonSectionOperationsService.Default,
    VideoOperationsService.Default.pipe(
      Layer.provide(CourseOperationsService.Default)
    ),
    CourseWriteService.Default
  ).pipe(Layer.provide(drizzle));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("insert returned no row");
  return row;
};

const seed = () =>
  Effect.promise(async () => {
    const course = only(
      await testDb.insert(schema.courses).values({ name: "Course" }).returning()
    );
    const version = only(
      await testDb
        .insert(schema.commits)
        .values({ repoId: course.id, name: "" })
        .returning()
    );
    const section = only(
      await testDb
        .insert(schema.sections)
        .values({ commitId: version.id, title: "Section", order: 1 })
        .returning()
    );
    const otherSection = only(
      await testDb
        .insert(schema.sections)
        .values({ commitId: version.id, title: "Other", order: 2 })
        .returning()
    );
    const lesson = only(
      await testDb
        .insert(schema.lessons)
        .values({ sectionId: section.id, order: 1, title: "lesson" })
        .returning()
    );
    const otherLesson = only(
      await testDb
        .insert(schema.lessons)
        .values({ sectionId: section.id, order: 2, title: "other" })
        .returning()
    );
    const video = only(
      await testDb
        .insert(schema.videos)
        .values({
          lessonId: lesson.id,
          title: "Video",
          originalFootagePath: "footage.mp4",
        })
        .returning()
    );
    return {
      section: section.id,
      otherSection: otherSection.id,
      lesson: lesson.id,
      otherLesson: otherLesson.id,
      video: video.id,
    };
  });

const ops = LessonSectionOperationsService;

const sectionRow = (id: string) =>
  Effect.flatMap(ops, (svc) => svc.getSectionWithHierarchyById(id));
const lessonRow = (id: string) =>
  Effect.flatMap(ops, (svc) => svc.getLessonWithHierarchyById(id));
const videoRow = (id: string) =>
  Effect.flatMap(VideoOperationsService, (svc) => svc.getVideoRowById(id));

describe("Section saves", () => {
  it.effect("a title save against the current Rev lands and bumps it", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* ops;

      expect(yield* svc.updateSectionTitle(ids.section, "Renamed", 0)).toEqual({
        rev: 1,
      });
      expect(yield* sectionRow(ids.section)).toMatchObject({
        title: "Renamed",
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("a stale title save is refused and writes nothing", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* ops;
      yield* svc.updateSectionTitle(ids.section, "First", 0);

      const error = yield* Effect.flip(
        svc.updateSectionTitle(ids.section, "Second", 0)
      );

      expect(error).toMatchObject({
        _tag: "StaleWriteError",
        noun: "section",
        expectedRev: 0,
        currentRev: 1,
      });
      expect(yield* sectionRow(ids.section)).toMatchObject({
        title: "First",
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("a stale description save is refused and writes nothing", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* ops;
      expect(
        yield* svc.updateSectionDescription(ids.section, "first", 0)
      ).toEqual({ rev: 1 });

      const error = yield* Effect.flip(
        svc.updateSectionDescription(ids.section, "second", 0)
      );

      expect(error._tag).toBe("StaleWriteError");
      expect(yield* sectionRow(ids.section)).toMatchObject({
        description: "first",
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("an unchecked save bumps whatever the Rev", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* ops;
      yield* svc.updateSectionTitle(ids.section, "First", 0);

      expect(
        yield* svc.updateSectionTitle(ids.section, "Second", "unchecked")
      ).toEqual({ rev: 2 });
    }).pipe(Effect.provide(layer))
  );

  it.effect("renameSection checks the Rev it is given", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const write = yield* CourseWriteService;
      yield* write.renameSection(ids.section, "First", 0);

      const error = yield* Effect.flip(
        write.renameSection(ids.section, "Second", 0)
      );

      expect(error._tag).toBe("StaleWriteError");
      expect(yield* sectionRow(ids.section)).toMatchObject({ title: "First" });
    }).pipe(Effect.provide(layer))
  );

  it.effect("a reorder or archive neither checks nor bumps", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* ops;

      yield* svc.batchUpdateSectionOrders([
        { id: ids.otherSection, order: 0 },
        { id: ids.section, order: 1 },
      ]);
      yield* svc.archiveSection(ids.section);

      expect(yield* sectionRow(ids.section)).toMatchObject({ rev: 0 });
    }).pipe(Effect.provide(layer))
  );
});

describe("Lesson saves", () => {
  it.effect("a field save against the current Rev lands and bumps it", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* ops;

      expect(
        yield* svc.updateLesson(ids.lesson, { description: "desc" }, 0)
      ).toEqual({ rev: 1 });
      expect(yield* lessonRow(ids.lesson)).toMatchObject({
        description: "desc",
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("a stale field save is refused and writes nothing", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* ops;
      yield* svc.updateLesson(ids.lesson, { title: "first" }, 0);

      const error = yield* Effect.flip(
        svc.updateLesson(ids.lesson, { title: "second", priority: 1 }, 0)
      );

      expect(error).toMatchObject({
        _tag: "StaleWriteError",
        noun: "lesson",
        currentRev: 1,
      });
      expect(yield* lessonRow(ids.lesson)).toMatchObject({
        title: "first",
        priority: 2,
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("an unchecked save bumps whatever the Rev", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* ops;
      yield* svc.updateLesson(ids.lesson, { optional: true }, 0);

      expect(
        yield* svc.updateLesson(ids.lesson, { icon: "code" }, "unchecked")
      ).toEqual({ rev: 2 });
    }).pipe(Effect.provide(layer))
  );

  it.effect(
    "a reorder, a move to another Section and an archive neither check nor bump",
    () =>
      Effect.gen(function* () {
        const ids = yield* seed();
        const svc = yield* ops;
        const write = yield* CourseWriteService;

        yield* svc.batchUpdateLessonOrders([
          { id: ids.otherLesson, order: 1 },
          { id: ids.lesson, order: 2 },
        ]);
        yield* write.moveToSection(ids.lesson, ids.otherSection);
        yield* svc.deleteLesson(ids.lesson);
        yield* svc.unarchiveLesson(ids.lesson);

        expect(yield* lessonRow(ids.lesson)).toMatchObject({
          sectionId: ids.otherSection,
          rev: 0,
        });
      }).pipe(Effect.provide(layer))
  );

  it.effect("a Lesson added through the course view starts at Rev 0", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const write = yield* CourseWriteService;

      const { lessonId } = yield* write.addLesson(ids.section, "new");

      expect(yield* lessonRow(lessonId)).toMatchObject({
        authoringStatus: "todo",
        rev: 0,
      });
    }).pipe(Effect.provide(layer))
  );
});

interface VideoSave {
  readonly name: string;
  readonly save: (
    videoId: string,
    expectedRev: ExpectedRev,
    n: number
  ) => Effect.Effect<
    { rev: number | null },
    unknown,
    VideoOperationsService | ActingUser
  >;
  readonly field: (n: number) => Record<string, unknown>;
}

const VIDEO_SAVES: readonly VideoSave[] = [
  {
    name: "title",
    save: (videoId: string, expectedRev: ExpectedRev, n: number) =>
      Effect.flatMap(VideoOperationsService, (svc) =>
        svc.updateVideoTitle({ videoId, title: `title ${n}`, expectedRev })
      ),
    field: (n: number) => ({ title: `title ${n}` }),
  },
  {
    name: "body",
    save: (videoId: string, expectedRev: ExpectedRev, n: number) =>
      Effect.flatMap(VideoOperationsService, (svc) =>
        svc.updateVideoBody({ videoId, body: `body ${n}`, expectedRev })
      ),
    field: (n: number) => ({ body: `body ${n}` }),
  },
  {
    name: "Setup Instructions",
    save: (videoId: string, expectedRev: ExpectedRev, n: number) =>
      Effect.flatMap(VideoOperationsService, (svc) =>
        svc.updateVideoSetupInstructions({
          videoId,
          setupInstructions: `setup ${n}`,
          expectedRev,
        })
      ),
    field: (n: number) => ({ setupInstructions: `setup ${n}` }),
  },
  {
    name: "description",
    save: (videoId: string, expectedRev: ExpectedRev, n: number) =>
      Effect.flatMap(VideoOperationsService, (svc) =>
        svc.updateVideoDescription({
          videoId,
          description: `desc ${n}`,
          expectedRev,
        })
      ),
    field: (n: number) => ({ description: `desc ${n}` }),
  },
  {
    name: "YouTube Draft",
    save: (videoId: string, expectedRev: ExpectedRev, n: number) =>
      Effect.flatMap(VideoOperationsService, (svc) =>
        svc.updateYoutubeDraft({
          videoId,
          title: `yt ${n}`,
          description: `yt desc ${n}`,
          expectedRev,
        })
      ),
    field: (n: number) => ({
      youtubeDraftTitle: `yt ${n}`,
      youtubeDraftDescription: `yt desc ${n}`,
    }),
  },
  {
    name: "Video Format",
    save: (videoId: string, expectedRev: ExpectedRev, n: number) =>
      Effect.flatMap(VideoOperationsService, (svc) =>
        svc.updateVideoFormat({
          videoId,
          format: n === 1 ? "short" : "landscape",
          expectedRev,
        })
      ),
    field: (n: number) => ({ format: n === 1 ? "short" : "landscape" }),
  },
];

describe.each(VIDEO_SAVES)("Video $name saves", ({ save, field }) => {
  it.effect("a save against the current Rev lands and returns the next", () =>
    Effect.gen(function* () {
      const ids = yield* seed();

      expect(yield* save(ids.video, 0, 1)).toMatchObject({ rev: 1 });
      expect(yield* videoRow(ids.video)).toMatchObject({
        ...field(1),
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("a stale save is refused and writes nothing", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      yield* save(ids.video, 0, 1);

      const error = yield* Effect.flip(save(ids.video, 0, 2));

      expect(error).toMatchObject({
        _tag: "StaleWriteError",
        noun: "video",
        expectedRev: 0,
        currentRev: 1,
      });
      expect(yield* videoRow(ids.video)).toMatchObject({
        ...field(1),
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("an unchecked save bumps whatever the Rev", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      yield* save(ids.video, 0, 1);

      expect(yield* save(ids.video, "unchecked", 2)).toMatchObject({
        rev: 2,
      });
    }).pipe(Effect.provide(layer))
  );
});

describe("Video moves", () => {
  it.effect(
    "moving to another Lesson and archiving neither check nor bump",
    () =>
      Effect.gen(function* () {
        const ids = yield* seed();
        const svc = yield* VideoOperationsService;

        yield* svc.moveVideoToLesson({
          videoId: ids.video,
          lessonId: ids.otherLesson,
        });
        yield* svc.deleteVideo(ids.video);
        yield* svc.unarchiveVideo(ids.video);

        expect(yield* videoRow(ids.video)).toMatchObject({
          lessonId: ids.otherLesson,
          rev: 0,
        });
      }).pipe(Effect.provide(layer))
  );
});

describe("updateVideoFields", () => {
  it.effect("checks the Rev once and lands every field together", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* VideoOperationsService;

      const updated = yield* svc.updateVideoFields({
        videoId: ids.video,
        fields: { title: "Renamed", body: "body", setupInstructions: "setup" },
        expectedRev: 0,
      });

      expect(updated).toMatchObject({
        title: "Renamed",
        body: "body",
        setupInstructions: "setup",
        rev: 3,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("a stale Rev writes none of the fields", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      const svc = yield* VideoOperationsService;
      yield* svc.updateVideoSetupInstructions({
        videoId: ids.video,
        setupInstructions: "theirs",
        expectedRev: 0,
      });

      const error = yield* Effect.flip(
        svc.updateVideoFields({
          videoId: ids.video,
          fields: { body: "mine", setupInstructions: "mine" },
          expectedRev: 0,
        })
      );

      expect(error._tag).toBe("StaleWriteError");
      expect(yield* videoRow(ids.video)).toMatchObject({
        body: null,
        setupInstructions: "theirs",
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("a field refused part way rolls back the fields before it", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      yield* Effect.promise(() =>
        testDb.insert(schema.videos).values({
          lessonId: ids.lesson,
          title: "Taken",
          originalFootagePath: "other.mp4",
        })
      );
      const svc = yield* VideoOperationsService;

      const error = yield* Effect.flip(
        svc.updateVideoFields({
          videoId: ids.video,
          fields: { body: "mine", title: "Taken" },
          expectedRev: 0,
        })
      );

      expect(error._tag).toBe("VideoTitleTakenError");
      expect(yield* videoRow(ids.video)).toMatchObject({
        title: "Video",
        body: null,
        rev: 0,
      });
    }).pipe(Effect.provide(layer))
  );
});
