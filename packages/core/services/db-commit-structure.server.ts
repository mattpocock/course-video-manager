import { type Database } from "./drizzle-service.server.js";
import {
  chapters,
  clips,
  courseVersions,
  lessons,
  sections,
  videos,
} from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { and, asc, desc, eq, inArray, isNull, not } from "drizzle-orm";
import { Effect } from "effect";
import { isDraftVersion } from "./draft-version.js";
import { toTranscriptItems } from "../lib/transcript-builder.js";
import { projectVersionPaths } from "./path-projection.js";

const authoringStatusOf = (status: string | null): "todo" | "done" | null =>
  status === "todo" || status === "done" ? status : null;

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const createCommitStructureOps = (db: Database) => {
  const loadWithStructure = (where: ReturnType<typeof and>) =>
    makeDbCall(() =>
      db.query.courseVersions.findMany({
        where,
        orderBy: desc(courseVersions.createdAt),
        with: {
          sections: {
            where: isNull(sections.archivedAt),
            orderBy: asc(sections.order),
            with: {
              lessons: {
                orderBy: asc(lessons.order),
                where: eq(lessons.archived, false),
                with: {
                  videos: {
                    orderBy: asc(videos.title),
                    with: {
                      clips: {
                        orderBy: asc(clips.order),
                        where: eq(clips.archived, false),
                      },
                      chapters: {
                        orderBy: asc(chapters.order),
                        where: eq(chapters.archived, false),
                      },
                    },
                  },
                },
              },
            },
          },
        },
      })
    ).pipe(
      Effect.map((rows) =>
        rows.map((row) => {
          const derivedPaths = projectVersionPaths(row.sections);
          return {
            id: row.id,
            name: row.name,
            description: row.description,
            commitState: row.commitState,
            createdAt: row.createdAt,
            sections: row.sections.map((s) => ({
              id: s.id,
              lineageId: s.lineageId,
              path: derivedPaths.get(s.id) ?? "",
              lessons: s.lessons.map((l) => ({
                id: l.id,
                lineageId: l.lineageId,
                path: derivedPaths.get(l.id) ?? "",
                authoringStatus: authoringStatusOf(l.authoringStatus),
                videos: l.videos.map((v) => ({
                  id: v.id,
                  lineageId: v.lineageId,
                  title: v.title,
                  transcript: toTranscriptItems(v.clips, v.chapters),
                })),
              })),
            })),
          };
        })
      )
    );

  const getCommitsWithStructure = Effect.fn("getCommitsWithStructure")(
    function* (courseId: string) {
      return yield* loadWithStructure(
        and(eq(courseVersions.repoId, courseId), not(isDraftVersion))
      );
    }
  );

  const getCommitsWithStructureByIds = Effect.fn(
    "getCommitsWithStructureByIds"
  )(function* (courseId: string, commitIds: ReadonlyArray<string>) {
    if (commitIds.length === 0) return [];
    return yield* loadWithStructure(
      and(
        eq(courseVersions.repoId, courseId),
        not(isDraftVersion),
        inArray(courseVersions.id, [...commitIds])
      )
    );
  });

  return { getCommitsWithStructure, getCommitsWithStructureByIds };
};
