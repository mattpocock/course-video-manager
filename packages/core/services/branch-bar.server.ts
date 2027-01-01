import { and, count, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import {
  branches,
  commits,
  conflicts,
  courses,
  lessons,
  sections,
  videos,
} from "../db/schema.js";
import { authorize, authorizeBranch } from "./authorize.server.js";
import { mainBranchHeadId, openBranchRow } from "./branch-lookup.server.js";
import { branchStatus } from "./branch-status.server.js";
import { UNCOMMITTED_SHOWN } from "./branches-page.server.js";
import { describeChange } from "./branches-page.js";
import { changeRequestsByBranch } from "./change-request-page.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { commitMessageSummary } from "./commit-message.js";
import { shortCommitId } from "./commit-short-id.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { TargetBranch } from "./target-branch.js";
import {
  type BranchBar,
  type BranchBarOption,
  type VideoBranchBar,
} from "./branch-bar.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

const openBranchesOf = (db: Database, courseId: string) =>
  tryDb(() =>
    db
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(and(eq(branches.courseId, courseId), eq(branches.state, "open")))
      .orderBy(branches.createdAt, branches.name)
  );

const headOf = (db: Database, courseId: string, branch: string) =>
  tryDb(() =>
    db
      .select({ id: commits.id, message: commits.message })
      .from(branches)
      .innerJoin(commits, eq(commits.id, branches.headCommitId))
      .where(
        and(
          eq(branches.courseId, courseId),
          eq(branches.name, branch),
          eq(branches.state, "open")
        )
      )
  ).pipe(
    Effect.map(([row]) =>
      row === undefined
        ? null
        : {
            shortId: shortCommitId(row.id),
            summary: commitMessageSummary(row.message),
          }
    )
  );

type OpenBranch = { readonly id: string; readonly name: string };

const optionsOf = (
  open: readonly OpenBranch[],
  current: string | null | undefined
): BranchBarOption[] => {
  const options = [
    { param: null, label: MAIN_BRANCH_NAME },
    ...open
      .filter((b) => b.name !== MAIN_BRANCH_NAME)
      .map((b) => ({ param: b.name, label: b.name })),
  ];
  return options.map((o) => ({ ...o, current: o.param === current }));
};

const courseNameOf = Effect.fn("courseNameOf")(function* (
  db: Database,
  courseId: string
) {
  const [course] = yield* tryDb(() =>
    db
      .select({ name: courses.name })
      .from(courses)
      .where(eq(courses.id, courseId))
  );
  if (course === undefined) {
    return yield* new NotFoundError({
      type: "branchBar",
      params: { courseId },
      message: `No Course ${courseId}`,
    });
  }
  return course.name;
});

const statusOn = (db: Database, courseId: string, branch: string) =>
  Effect.provideService(
    branchStatus(db, courseId),
    TargetBranch,
    TargetBranch.named(branch)
  );

const openChangeRequestOf = (
  db: Database,
  courseId: string,
  branchId: string
) =>
  Effect.map(changeRequestsByBranch(db, courseId), (byBranch) => {
    const cr = byBranch.get(branchId);
    return cr === undefined || cr.state !== "open"
      ? null
      : { id: cr.id, title: cr.title, state: cr.state };
  });

const may = (
  db: Database,
  courseId: string,
  branch: string,
  action: "branch.rename" | "branch.edit"
) =>
  Effect.flatMap(openBranchRow(db, courseId, branch), (open) =>
    authorizeBranch(db, action, open.branch)
  ).pipe(
    Effect.as(true),
    Effect.catchTag("NotAllowedError", () => Effect.succeed(false))
  );

const unresolvedConflictsOf = (db: Database, branchId: string) =>
  tryDb(() =>
    db
      .select({ n: count() })
      .from(conflicts)
      .where(
        and(
          eq(conflicts.branchId, branchId),
          isNull(conflicts.mergeCommitId),
          isNull(conflicts.resolution)
        )
      )
  ).pipe(Effect.map(([row]) => row?.n ?? 0));

export const branchBarOfCourse = Effect.fn("branchBarOfCourse")(function* (
  db: Database,
  courseId: string,
  param: string | null
) {
  yield* authorize(db, "course.read", courseId);
  const courseName = yield* courseNameOf(db, courseId);
  const open = yield* openBranchesOf(db, courseId);
  const onMain = param === null || param === MAIN_BRANCH_NAME;
  const readOnly = onMain;
  const branch = param ?? MAIN_BRANCH_NAME;
  const status = readOnly ? null : yield* statusOn(db, courseId, branch);
  const bar: BranchBar = {
    courseId,
    courseName,
    param,
    branch,
    readOnly,
    head: yield* headOf(db, courseId, branch),
    uncommittedChanges: status?.uncommittedChanges ?? null,
    uncommitted:
      status?.uncommitted.slice(0, UNCOMMITTED_SHOWN).map(describeChange) ?? [],
    unresolvedConflicts:
      status === null
        ? null
        : yield* unresolvedConflictsOf(db, status.branchId),
    canCommit: readOnly
      ? false
      : yield* may(db, courseId, branch, "branch.edit"),
    commitsAhead: status?.commitsAhead ?? null,
    changeRequest:
      status === null
        ? null
        : yield* openChangeRequestOf(db, courseId, status.branchId),
    canRename: readOnly
      ? false
      : yield* may(db, courseId, branch, "branch.rename"),
    options: optionsOf(open, onMain ? null : param),
  };
  return bar;
});

const versionOfVideo = (db: Database, videoId: string) =>
  tryDb(() =>
    db
      .select({
        lineageId: videos.lineageId,
        versionId: commits.id,
        courseId: commits.repoId,
        commitState: commits.commitState,
        branchName: branches.name,
        branchState: branches.state,
      })
      .from(videos)
      .innerJoin(lessons, eq(lessons.id, videos.lessonId))
      .innerJoin(sections, eq(sections.id, lessons.sectionId))
      .innerJoin(commits, eq(commits.id, sections.commitId))
      .leftJoin(branches, eq(branches.id, commits.branchId))
      .where(eq(videos.id, videoId))
  ).pipe(Effect.map(([row]) => row));

const rowsOfLineage = (db: Database, courseId: string, lineageId: string) =>
  tryDb(() =>
    db
      .select({
        videoId: videos.id,
        versionId: commits.id,
        commitState: commits.commitState,
        branchId: commits.branchId,
      })
      .from(videos)
      .innerJoin(lessons, eq(lessons.id, videos.lessonId))
      .innerJoin(sections, eq(sections.id, lessons.sectionId))
      .innerJoin(commits, eq(commits.id, sections.commitId))
      .where(
        and(
          eq(commits.repoId, courseId),
          eq(videos.lineageId, lineageId),
          eq(videos.archived, false),
          eq(lessons.archived, false),
          isNull(sections.archivedAt)
        )
      )
  );

const paramOf = (video: {
  readonly commitState: string;
  readonly branchName: string | null;
  readonly branchState: string | null;
}): string | null =>
  video.commitState === "draft" &&
  video.branchState === "open" &&
  video.branchName !== null &&
  video.branchName !== MAIN_BRANCH_NAME
    ? video.branchName
    : null;

export const branchParamOfVideo = Effect.fn("branchParamOfVideo")(function* (
  db: Database,
  videoId: string
) {
  const video = yield* versionOfVideo(db, videoId);
  return video === undefined ? null : paramOf(video);
});

export const branchBarOfVideo = Effect.fn("branchBarOfVideo")(function* (
  db: Database,
  videoId: string
) {
  const video = yield* versionOfVideo(db, videoId);
  if (video === undefined) return null;
  const { courseId } = video;
  yield* authorize(db, "course.read", courseId);
  const param = paramOf(video);
  const isDraft = param !== null;
  const branchName = param ?? MAIN_BRANCH_NAME;
  const open = yield* openBranchesOf(db, courseId);
  const mainHead = yield* mainBranchHeadId(db, courseId);
  const isCurrent = isDraft || video.versionId === mainHead;
  const course = yield* branchBarOfCourse(db, courseId, param);
  const rows = yield* rowsOfLineage(db, courseId, video.lineageId);
  const idOf = new Map(open.map((b) => [b.name, b.id]));
  const rowFor = (option: string | null) => {
    const row = rows.find((r) =>
      option === null
        ? r.versionId === mainHead
        : r.commitState === "draft" && r.branchId === idOf.get(option)
    );
    return row?.videoId ?? null;
  };
  const bar: VideoBranchBar = {
    ...course,
    branch: branchName,
    options: course.options.map((o) => ({
      ...o,
      current: isCurrent && o.param === param,
      videoId: rowFor(o.param),
    })),
  };
  return bar;
});

export class BranchBarService extends Effect.Service<BranchBarService>()(
  "BranchBarService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return {
        ofCourse: (courseId: string, param: string | null) =>
          branchBarOfCourse(db, courseId, param),
        ofVideo: (videoId: string) => branchBarOfVideo(db, videoId),
        paramOfVideo: (videoId: string) => branchParamOfVideo(db, videoId),

        mainHeadId: Effect.fn("mainHeadId")(function* (courseId: string) {
          yield* authorize(db, "course.read", courseId);
          return yield* mainBranchHeadId(db, courseId);
        }),
      };
    }),
  }
) {}
