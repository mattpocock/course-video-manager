import { Effect } from "effect";
import { authorize, readableCourseIds } from "./authorize.server.js";
import type { Database } from "./drizzle-service.server.js";
import type { EntityRefResolution } from "./db-entity-ref.server.js";
import type { SearchHit } from "./db-search-operations.server.js";
import { courseOfEntity } from "./edit-log.server.js";

export type ReadKind =
  | "course"
  | "version"
  | "section"
  | "lesson"
  | "video"
  | "clip"
  | "chapter"
  | "clip-mockup"
  | "learning-goal";

export interface ReadTarget {
  readonly kind: ReadKind;
  readonly id: unknown;
}

const courseOfTarget = (db: Database, { kind, id }: ReadTarget) => {
  if (typeof id !== "string") return Effect.succeed(null);
  if (kind === "course") return Effect.succeed(id);
  return courseOfEntity(db, { kind: kind === "version" ? "commit" : kind, id });
};

export const authorizeRead = Effect.fn("authorizeRead")(function* (
  db: Database,
  targets: ReadonlyArray<ReadTarget>
) {
  if (targets.length === 0) return;
  const readable = yield* readableCourseIds(db);
  if (readable === "all") return;
  for (const target of targets) {
    const courseId = yield* courseOfTarget(db, target);
    if (courseId === undefined) continue;
    if (courseId !== null && readable.has(courseId)) continue;
    yield* authorize(db, "course.read", courseId);
  }
});

export const keepReadable = Effect.fn("keepReadable")(function* <A>(
  db: Database,
  items: ReadonlyArray<A>,
  courseOf: (item: A) => string | null | undefined
) {
  const readable = yield* readableCourseIds(db);
  return items.filter((item) => {
    if (readable === "all") return true;
    const courseId = courseOf(item);
    return typeof courseId === "string" && readable.has(courseId);
  });
});

export const keepReadableCourses = <C extends { readonly id: string }>(
  db: Database,
  courses: ReadonlyArray<C>
) => keepReadable(db, courses, (course) => course.id);

export const keepReadableHits = (
  db: Database,
  hits: ReadonlyArray<SearchHit>
) =>
  keepReadable(db, hits, (hit) =>
    "courseId" in hit ? hit.courseId : undefined
  );

const REF_KINDS: ReadonlyArray<ReadKind> = ["section", "lesson", "video"];

export const authorizeResolvedRef = Effect.fn("authorizeResolvedRef")(
  function* (db: Database, resolution: EntityRefResolution, entity: unknown) {
    const kind = REF_KINDS.find((known) => known === entity);
    const targets: ReadonlyArray<ReadTarget> =
      kind === undefined
        ? [{ kind: "course", id: null }]
        : resolution.kind === "draft"
          ? [{ kind, id: resolution.id }]
          : resolution.kind === "noDraftCopy"
            ? [{ kind: "version", id: resolution.latest.versionId }]
            : [];
    yield* authorizeRead(db, targets);
    return resolution;
  }
);
