import type { Database } from "./drizzle-service.server.js";
import {
  commits,
  lessons,
  sections,
  thumbnails,
  videos,
} from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { and, desc, eq, ne } from "drizzle-orm";
import { Effect } from "effect";

export interface CommitThumbnailPaths {
  readonly commitId: string;
  readonly commitName: string;
  readonly paths: readonly string[];
}

const stringsInLayers = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsInLayers);
  if (value !== null && typeof value === "object") {
    return Object.values(value).flatMap(stringsInLayers);
  }
  return [];
};

export const createVideoFileCommitUseOps = (db: Database) => {
  const getCommitThumbnailPathsByLineageId = Effect.fn(
    "getCommitThumbnailPathsByLineageId"
  )(function* (lineageId: string) {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            commitId: commits.id,
            commitName: commits.name,
            filePath: thumbnails.filePath,
            layers: thumbnails.layers,
          })
          .from(thumbnails)
          .innerJoin(videos, eq(videos.id, thumbnails.videoId))
          .innerJoin(lessons, eq(lessons.id, videos.lessonId))
          .innerJoin(sections, eq(sections.id, lessons.sectionId))
          .innerJoin(commits, eq(commits.id, sections.commitId))
          .where(
            and(
              eq(videos.lineageId, lineageId),
              ne(commits.commitState, "draft")
            )
          )
          .orderBy(desc(commits.createdAt), desc(commits.id)),
      catch: (cause) => new UnknownDBServiceError({ cause }),
    });

    const byCommit = new Map<string, CommitThumbnailPaths>();
    for (const row of rows) {
      const paths = [
        ...(row.filePath === null ? [] : [row.filePath]),
        ...stringsInLayers(row.layers),
      ];
      const seen = byCommit.get(row.commitId);
      byCommit.set(row.commitId, {
        commitId: row.commitId,
        commitName: row.commitName,
        paths: [...(seen?.paths ?? []), ...paths],
      });
    }
    return [...byCommit.values()];
  });

  return { getCommitThumbnailPathsByLineageId };
};
