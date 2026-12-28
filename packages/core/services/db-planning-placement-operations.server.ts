import { and, desc, eq, or, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { Database } from "./drizzle-service.server.js";
import { recordEdit } from "./edit-log.server.js";
import {
  commits,
  learningGoals,
  lessons,
  planningPlacements,
  sections,
} from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import {
  DEFAULT_BOX_SIZE,
  isSectionColourName,
  STRAIGHT_ARROW,
  isStraightArrow,
  type ArrowLook,
  type BoxGeometry,
  type BoxKind,
  type LineageKind,
  type Placement,
  type SectionColourName,
} from "../lib/planning-placements.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

type PlacementRow = typeof planningPlacements.$inferSelect;

const toPlacement = (row: PlacementRow): Placement => {
  if (row.kind === "bend") {
    return {
      kind: "bend",
      lineageId: row.lineageId,
      dependentLineageId: row.dependentLineageId,
      look: row.look ?? STRAIGHT_ARROW,
      updatedAt: row.updatedAt,
    };
  }
  if (row.kind === "section") {
    return {
      kind: "section",
      lineageId: row.lineageId,
      colour: isSectionColourName(row.colour) ? row.colour : null,
      updatedAt: row.updatedAt,
    };
  }
  return {
    kind: row.kind,
    lineageId: row.lineageId,
    x: row.x ?? 0,
    y: row.y ?? 0,
    w: row.w ?? DEFAULT_BOX_SIZE[row.kind].w,
    h: row.h ?? DEFAULT_BOX_SIZE[row.kind].h,
    updatedAt: row.updatedAt,
  };
};

const NOUN: Record<LineageKind, string> = {
  goal: "learningGoal",
  lesson: "lesson",
  section: "section",
};

export const createPlanningPlacementOperations = (db: Database) => {
  const placementLineage = Effect.fn("placementLineage")(function* (
    courseId: string,
    kind: LineageKind,
    ref: string
  ) {
    const byIdFirst = <T extends { id: unknown }>(table: T) =>
      desc(sql`${table.id} = ${ref}`);
    const rows = yield* makeDbCall(() => {
      switch (kind) {
        case "goal":
          return db
            .select({ lineageId: learningGoals.lineageId })
            .from(learningGoals)
            .innerJoin(commits, eq(commits.id, learningGoals.commitId))
            .where(
              and(
                eq(commits.repoId, courseId),
                or(eq(learningGoals.id, ref), eq(learningGoals.lineageId, ref))
              )
            )
            .orderBy(byIdFirst(learningGoals))
            .limit(1);
        case "lesson":
          return db
            .select({ lineageId: lessons.lineageId })
            .from(lessons)
            .innerJoin(sections, eq(sections.id, lessons.sectionId))
            .innerJoin(commits, eq(commits.id, sections.commitId))
            .where(
              and(
                eq(commits.repoId, courseId),
                or(eq(lessons.id, ref), eq(lessons.lineageId, ref))
              )
            )
            .orderBy(byIdFirst(lessons))
            .limit(1);
        case "section":
          return db
            .select({ lineageId: sections.lineageId })
            .from(sections)
            .innerJoin(commits, eq(commits.id, sections.commitId))
            .where(
              and(
                eq(commits.repoId, courseId),
                or(eq(sections.id, ref), eq(sections.lineageId, ref))
              )
            )
            .orderBy(byIdFirst(sections))
            .limit(1);
      }
    });
    const [row] = rows;
    if (!row) {
      return yield* new NotFoundError({
        type: NOUN[kind],
        params: { id: ref, courseId },
        message: `No ${kind === "goal" ? "learning goal" : kind} ${ref} in Course ${courseId}`,
      });
    }
    return row.lineageId;
  });

  const readPlacement = (
    courseId: string,
    kind: LineageKind,
    lineageId: string
  ) =>
    makeDbCall(() =>
      db
        .select()
        .from(planningPlacements)
        .where(
          and(
            eq(planningPlacements.courseId, courseId),
            eq(planningPlacements.kind, kind),
            eq(planningPlacements.lineageId, lineageId),
            eq(planningPlacements.dependentLineageId, "")
          )
        )
    ).pipe(Effect.map(([row]) => row));

  const listPlacements = Effect.fn("listPlacements")(function* (
    courseId: string
  ) {
    const rows = yield* makeDbCall(() =>
      db
        .select()
        .from(planningPlacements)
        .where(eq(planningPlacements.courseId, courseId))
        .orderBy(
          planningPlacements.kind,
          planningPlacements.lineageId,
          planningPlacements.dependentLineageId
        )
    );
    return rows.map(toPlacement);
  });

  const getPlacement = Effect.fn("getPlacement")(function* (
    courseId: string,
    kind: LineageKind,
    ref: string
  ) {
    const lineageId = yield* placementLineage(courseId, kind, ref);
    const row = yield* readPlacement(courseId, kind, lineageId);
    if (!row) {
      return yield* new NotFoundError({
        type: "placement",
        params: { courseId, kind, lineageId },
        message: `The ${kind} ${ref} has no Placement: it isn't on the Planning Diagram`,
      });
    }
    return toPlacement(row);
  });

  const setPlacement = Effect.fn("setPlacement")(function* (
    courseId: string,
    kind: BoxKind,
    ref: string,
    box: { x: number; y: number; w?: number; h?: number }
  ) {
    const lineageId = yield* placementLineage(courseId, kind, ref);
    const current = yield* readPlacement(courseId, kind, lineageId);
    const geometry: BoxGeometry = {
      x: box.x,
      y: box.y,
      w: box.w ?? current?.w ?? DEFAULT_BOX_SIZE[kind].w,
      h: box.h ?? current?.h ?? DEFAULT_BOX_SIZE[kind].h,
    };
    const [row] = yield* makeDbCall(() =>
      db
        .insert(planningPlacements)
        .values({ courseId, kind, lineageId, ...geometry })
        .onConflictDoUpdate({
          target: [
            planningPlacements.courseId,
            planningPlacements.kind,
            planningPlacements.lineageId,
            planningPlacements.dependentLineageId,
          ],
          set: { ...geometry, updatedAt: sql`CURRENT_TIMESTAMP` },
        })
        .returning()
    );
    if (!row) {
      return yield* new UnknownDBServiceError({
        cause: "No Placement was returned from the database",
      });
    }
    yield* recordEdit(db, {
      kind: "placement",
      lineage: lineageId,
      courseId,
      action: "update",
    });
    return toPlacement(row);
  });

  const removePlacement = Effect.fn("removePlacement")(function* (
    courseId: string,
    kind: BoxKind,
    ref: string
  ) {
    const lineageId = yield* placementLineage(courseId, kind, ref);
    yield* makeDbCall(() =>
      db
        .delete(planningPlacements)
        .where(
          and(
            eq(planningPlacements.courseId, courseId),
            eq(planningPlacements.kind, kind),
            eq(planningPlacements.lineageId, lineageId)
          )
        )
    );
    yield* recordEdit(db, {
      kind: "placement",
      lineage: lineageId,
      courseId,
      action: "delete",
    });
    return { courseId, kind, lineageId };
  });

  const setSectionColour = Effect.fn("setSectionColour")(function* (
    courseId: string,
    ref: string,
    colour: SectionColourName
  ) {
    const lineageId = yield* placementLineage(courseId, "section", ref);
    const [row] = yield* makeDbCall(() =>
      db
        .insert(planningPlacements)
        .values({ courseId, kind: "section", lineageId, colour })
        .onConflictDoUpdate({
          target: [
            planningPlacements.courseId,
            planningPlacements.kind,
            planningPlacements.lineageId,
            planningPlacements.dependentLineageId,
          ],
          set: { colour, updatedAt: sql`CURRENT_TIMESTAMP` },
        })
        .returning()
    );
    if (!row) {
      return yield* new UnknownDBServiceError({
        cause: "No Placement was returned from the database",
      });
    }
    yield* recordEdit(db, {
      kind: "placement",
      lineage: lineageId,
      courseId,
      action: "update",
    });
    return toPlacement(row);
  });

  const setArrowBend = Effect.fn("setArrowBend")(function* (
    courseId: string,
    prerequisiteRef: string,
    dependentRef: string,
    look: ArrowLook | null
  ) {
    const lineageId = yield* placementLineage(
      courseId,
      "goal",
      prerequisiteRef
    );
    const dependentLineageId = yield* placementLineage(
      courseId,
      "goal",
      dependentRef
    );
    const key = and(
      eq(planningPlacements.courseId, courseId),
      eq(planningPlacements.kind, "bend"),
      eq(planningPlacements.lineageId, lineageId),
      eq(planningPlacements.dependentLineageId, dependentLineageId)
    );
    if (look === null || isStraightArrow(look)) {
      yield* makeDbCall(() => db.delete(planningPlacements).where(key));
      yield* recordEdit(db, {
        kind: "placement",
        lineage: lineageId,
        courseId,
        action: "delete",
      });
      return null;
    }
    const kept: ArrowLook = {
      kind: look.kind,
      bend: look.bend,
      elbowMidPoint: look.elbowMidPoint,
    };
    const [row] = yield* makeDbCall(() =>
      db
        .insert(planningPlacements)
        .values({
          courseId,
          kind: "bend",
          lineageId,
          dependentLineageId,
          look: kept,
        })
        .onConflictDoUpdate({
          target: [
            planningPlacements.courseId,
            planningPlacements.kind,
            planningPlacements.lineageId,
            planningPlacements.dependentLineageId,
          ],
          set: { look: kept, updatedAt: sql`CURRENT_TIMESTAMP` },
        })
        .returning()
    );
    if (!row) {
      return yield* new UnknownDBServiceError({
        cause: "No bend was returned from the database",
      });
    }
    yield* recordEdit(db, {
      kind: "placement",
      lineage: lineageId,
      courseId,
      action: "update",
    });
    return toPlacement(row);
  });

  const goalLineages = Effect.fn("goalLineages")(function* (versionId: string) {
    const rows = yield* makeDbCall(() =>
      db
        .select({ id: learningGoals.id, lineageId: learningGoals.lineageId })
        .from(learningGoals)
        .where(eq(learningGoals.commitId, versionId))
    );
    return Object.fromEntries(rows.map((row) => [row.id, row.lineageId]));
  });

  return {
    goalLineages,
    placementLineage,
    listPlacements,
    getPlacement,
    setPlacement,
    removePlacement,
    setSectionColour,
    setArrowBend,
  };
};
