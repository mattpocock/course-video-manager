import { Args, Command, Options } from "@effect/cli";
import {
  draftIdArg,
  draftIdOption,
  entityIdOption,
  optionalDraftId,
} from "../entity-id";
import { notFoundOrStale } from "../stale-id";
import { expectedRevOf, expectedRevOption } from "../expected-rev";
import { Effect, Option } from "effect";
import { sectionSearchCmd } from "./search";
import { sectionLintCmd } from "./section-lint";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { isDraft } from "@cvm/core/services/commit";
import {
  detail,
  emitGet,
  emitNdjson,
  emitObject,
  fullOption,
  notFound,
  parseError,
  rejectBothFlags,
  resolveDraftOrCommitId,
  withName,
} from "@/cli/helpers";
import {
  SECTION_HELP,
  LIST_HELP,
  GET_HELP,
  TREE_HELP,
  CREATE_HELP,
  RENAME_HELP,
  MOVE_HELP,
  ARCHIVE_HELP,
} from "./section.help";

/**
 * `cvm section` — Sections of a Course's Draft or of a Commit, with write verbs.
 *
 * A Section is a grouping of Lessons within the Draft or a Commit, ordered by a
 * fractional `order` (doublePrecision) index. The same Section has a copy in
 * the Draft and in every Commit (one Lineage), so every list is anchored to one
 * of them — by default the DRAFT (the one mutable working copy), or a pinned
 * Commit via --commit.
 *
 * An empty Section (one with no Lessons) has no derived numbered path — its path
 * falls back to its title — and is skipped from the numbered course view; it
 * gains a number once it contains at least one Lesson. The `archive` verb below
 * is a destructive, one-way soft-delete (sets `archivedAt`) — unlike
 * `cvm lesson archive`, it has no unarchive — and is the only thing that hides
 * a section.
 *
 * Every verb here calls LessonSectionOperationsService primitives directly and
 * does its own order math in the command handler, the same way `cvm lesson
 * create`/`archive`/`move` do. `move` writes the new order with
 * `batchUpdateSectionOrders`, the same way `cvm lesson move`'s within-section
 * reorder uses `batchUpdateLessonOrders` — a Section's only "parent" is the
 * Draft itself, so `move` has no cross-parent re-homing case (no
 * `moveToSection` equivalent) the way `lesson move` does.
 */

const ops = LessonSectionOperationsService;

/**
 * Refuse a write that targets a Commit rather than the Draft.
 *
 * Mirrors lesson.ts's `assertDraft`: the row's `commitState` is
 * authoritative, so a stale id can never edit a Commit. Rejection is
 * invalid-input (exit 3), not not-found — the id resolves fine, it just isn't
 * editable. (The DB-mutation layer enforces the same rule with
 * VersionNotDraftError; this pre-check just gives a friendlier message.)
 */
const assertDraft = (draftOrCommitId: string) =>
  Effect.gen(function* () {
    const commitOps = yield* CommitOperationsService;
    const row = yield* commitOps.getCourseVersionById(draftOrCommitId);
    if (!isDraft(row)) {
      return yield* parseError(
        "cannot edit a Commit — edits go to the Draft",
        "section"
      );
    }
  });

/**
 * Resolve the Draft or Commit a section verb is scoped to. Accepts either a
 * pinned id (`--commit` on list, `--draft` on create) or a --course (whose
 * Draft is used). Exactly one must be supplied; otherwise this fails with a
 * ParseError (exit 3).
 */
const resolveScope = (
  pinned: Option.Option<string>,
  course: Option.Option<string>,
  usage: { readonly verb: "list" | "create"; readonly pinFlag: string }
) =>
  Effect.gen(function* () {
    const p = Option.getOrUndefined(pinned);
    const c = Option.getOrUndefined(course);
    if (p !== undefined) {
      // Validate the pinned id (courseId is unused when a pin is present).
      return yield* resolveDraftOrCommitId({
        courseId: c ?? p,
        commit: pinned,
      });
    }
    if (c !== undefined) {
      return yield* resolveDraftOrCommitId({ courseId: c });
    }
    return yield* parseError(
      `section ${usage.verb} requires ${usage.pinFlag} <id> or --course <id>`,
      "section"
    );
  });

const commit = Options.text("commit").pipe(
  Options.withAlias("course-version"),
  Options.optional
);
const draft = Options.text("draft").pipe(
  Options.withAlias("course-version"),
  Options.optional
);
const course = entityIdOption("course", "course").pipe(Options.optional);

const listCmd = Command.make(
  "list",
  { commit, course, full: fullOption },
  ({ commit, course, full }) =>
    Effect.gen(function* () {
      const svc = yield* ops;
      const draftOrCommitId = yield* resolveScope(commit, course, {
        verb: "list",
        pinFlag: "--commit",
      });
      const sections = yield* svc.getSectionsByRepoVersionId(draftOrCommitId);
      const named = sections.map(withName);
      // Compact by default: id/name is what a caller almost always wants
      // (pick a section to act on), plus the stable lineageId — the id to
      // store, since `id` differs in the Draft and every Commit; 'order' is omitted — the NDJSON stream is
      // already sorted by it, so the field would only repeat the row's own
      // position. --full adds order back plus description and the internal
      // lineage/version-linkage columns.
      yield* emitNdjson(
        full
          ? named
          : named.map((s) => ({
              id: s.id,
              lineageId: s.lineageId,
              name: s.name,
            }))
      );
    })
).pipe(Command.withDescription(detail(LIST_HELP)));

const refs = draftIdArg("section").pipe(Args.repeated);

const getCmd = Command.make(
  "get",
  { ids: refs, full: fullOption },
  ({ ids: refs, full }) =>
    Effect.flatMap(Effect.all(refs), (ids) =>
      emitGet({
        entity: "section",
        ids,
        includeMemory: full,
        fetch: (id) =>
          Effect.gen(function* () {
            const svc = yield* ops;
            const section = yield* svc
              .getSectionWithHierarchyById(id)
              .pipe(
                Effect.catchTag("NotFoundError", () =>
                  Effect.succeed(undefined)
                )
              );
            // Sections have no viewable archive: an archived (archivedAt
            // non-null) section is treated as absent -> NotFoundError + exit 2.
            if (section === undefined || section.archivedAt !== null) {
              return undefined;
            }
            const lessons = yield* svc.getLessonsBySectionId(id);
            return { ...section, lessons };
          }),
      })
    )
);

const depth = Options.text("depth").pipe(Options.withDefault("1"));
const treeId = draftIdArg("section");

const treeCmd = Command.make(
  "tree",
  { id: treeId, depth },
  ({ id: ref, depth }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const maxDepth =
        depth === "all"
          ? Number.POSITIVE_INFINITY
          : Number.isInteger(Number(depth)) && Number(depth) >= 1
            ? Number(depth)
            : undefined;
      if (maxDepth === undefined) {
        return yield* parseError(
          `--depth must be a positive integer or "all" (got "${depth}")`,
          "section"
        );
      }

      const svc = yield* ops;
      const section = yield* svc
        .getSectionWithHierarchyById(id)
        .pipe(
          Effect.catchTag("NotFoundError", () => Effect.succeed(undefined))
        );
      if (section === undefined || section.archivedAt !== null) {
        // Archived (archivedAt non-null) sections are never viewable.
        return yield* notFoundOrStale("section", id);
      }

      const children =
        maxDepth >= 1
          ? yield* Effect.gen(function* () {
              const lessons = yield* svc.getLessonsBySectionId(id);
              return yield* Effect.forEach(lessons, (lesson) =>
                Effect.gen(function* () {
                  let videoChildren: Array<{
                    id: string;
                    kind: "video";
                    name: string;
                    children: never[];
                  }> = [];
                  if (maxDepth >= 2) {
                    const full = yield* svc
                      .getLessonById(lesson.id)
                      .pipe(
                        Effect.catchTag("NotFoundError", () =>
                          Effect.succeed(undefined)
                        )
                      );
                    const videos = full?.videos ?? [];
                    videoChildren = videos
                      .filter((v) => !v.archived)
                      .map((v) => ({
                        id: v.id,
                        kind: "video" as const,
                        name: v.title,
                        children: [],
                      }));
                  }
                  return {
                    id: lesson.id,
                    kind: "lesson" as const,
                    title: lesson.title,
                    children: videoChildren,
                  };
                })
              );
            })
          : [];

      yield* emitObject({
        id: section.id,
        kind: "section" as const,
        name: section.title,
        children,
      });
    })
).pipe(Command.withDescription(detail(TREE_HELP)));

// ---------------------------------------------------------------------------
// create --draft <id>|--course <id> --title <t> [--before|--after <id>]
// ---------------------------------------------------------------------------

const createTitle = Options.text("title").pipe(
  Options.withDescription("The section title (also its display path).")
);
const createBefore = draftIdOption("before", "section").pipe(
  Options.withDescription(
    "Place immediately before this section id (mutually exclusive with --after)."
  ),
  Options.optional
);
const createAfter = draftIdOption("after", "section").pipe(
  Options.withDescription(
    "Place immediately after this section id (mutually exclusive with --before)."
  ),
  Options.optional
);

const createCmd = Command.make(
  "create",
  {
    draft,
    course,
    title: createTitle,
    before: createBefore,
    after: createAfter,
  },
  ({ draft, course, title, before, after }) =>
    Effect.gen(function* () {
      const b = yield* optionalDraftId(before);
      const a = yield* optionalDraftId(after);
      yield* rejectBothFlags({
        a: b,
        b: a,
        flags: ["--before", "--after"],
        entity: "section",
      });

      const draftId = yield* resolveScope(draft, course, {
        verb: "create",
        pinFlag: "--draft",
      });
      yield* assertDraft(draftId);

      const svc = yield* ops;
      const siblings = yield* svc.getSectionsByRepoVersionId(draftId);
      const maxOrder =
        siblings.length > 0 ? Math.max(...siblings.map((s) => s.order)) : 0;
      let insertOrder = maxOrder + 1;

      const anchorId = b ?? a;
      if (anchorId !== undefined) {
        const adjIdx = siblings.findIndex((s) => s.id === anchorId);
        if (adjIdx === -1) {
          return yield* notFound("section", anchorId);
        }
        const idx = a !== undefined ? adjIdx + 1 : adjIdx;
        yield* svc.batchUpdateSectionOrders(
          siblings.slice(idx).map((s) => ({ id: s.id, order: s.order + 1 }))
        );
        insertOrder = siblings[idx] ? siblings[idx]!.order : maxOrder + 1;
      }

      const [section] = yield* svc.createSections({
        repoVersionId: draftId,
        sections: [
          { sectionPathWithNumber: title, sectionNumber: insertOrder },
        ],
      });

      yield* emitObject(section);
    })
).pipe(Command.withDescription(detail(CREATE_HELP)));

// ---------------------------------------------------------------------------
// rename <id> --title <t>
// ---------------------------------------------------------------------------

const renameId = draftIdArg("section");
const renameTitle = Options.text("title").pipe(
  Options.withDescription("The section's new display title.")
);

const renameCmd = Command.make(
  "rename",
  { id: renameId, title: renameTitle, expectedRev: expectedRevOption },
  ({ id: ref, title, expectedRev }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const expected = yield* expectedRevOf(expectedRev, "section");
      if (title.trim().length === 0) {
        return yield* parseError("rename needs a non-empty --title", "section");
      }

      const svc = yield* ops;
      const section = yield* svc
        .getSectionWithHierarchyById(id)
        .pipe(
          Effect.catchTag("NotFoundError", () => notFoundOrStale("section", id))
        );
      if (section.archivedAt !== null)
        return yield* notFoundOrStale("section", id);

      yield* assertDraft(section.repoVersionId);

      yield* svc.updateSectionTitle(id, title, expected);

      const updated = yield* svc.getSectionWithHierarchyById(id);
      yield* emitObject(updated);
    })
).pipe(Command.withDescription(detail(RENAME_HELP)));

// ---------------------------------------------------------------------------
// move <id> [--before|--after <sectionId>]
// ---------------------------------------------------------------------------

const moveId = draftIdArg("section");
const moveBefore = draftIdOption("before", "section").pipe(
  Options.withDescription(
    "Place immediately before this section id (mutually exclusive with --after)."
  ),
  Options.optional
);
const moveAfter = draftIdOption("after", "section").pipe(
  Options.withDescription(
    "Place immediately after this section id (mutually exclusive with --before)."
  ),
  Options.optional
);

const moveCmd = Command.make(
  "move",
  { id: moveId, before: moveBefore, after: moveAfter },
  ({ id: ref, before, after }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const b = yield* optionalDraftId(before);
      const a = yield* optionalDraftId(after);
      yield* rejectBothFlags({
        a: b,
        b: a,
        flags: ["--before", "--after"],
        entity: "section",
      });
      const anchorId = b ?? a;

      const svc = yield* ops;
      const section = yield* svc
        .getSectionWithHierarchyById(id)
        .pipe(
          Effect.catchTag("NotFoundError", () => notFoundOrStale("section", id))
        );
      if (section.archivedAt !== null)
        return yield* notFoundOrStale("section", id);
      yield* assertDraft(section.repoVersionId);

      if (anchorId === id) {
        return yield* parseError(
          "a section cannot be moved relative to itself",
          "section"
        );
      }

      const siblings = yield* svc.getSectionsByRepoVersionId(
        section.repoVersionId
      );
      const rest = siblings.filter((sec) => sec.id !== id);
      let insertAt = rest.length;
      if (anchorId !== undefined) {
        const idx = rest.findIndex((sec) => sec.id === anchorId);
        if (idx === -1) return yield* notFound("section", anchorId);
        insertAt = a !== undefined ? idx + 1 : idx;
      }
      const newOrderIds = [
        ...rest.slice(0, insertAt).map((sec) => sec.id),
        id,
        ...rest.slice(insertAt).map((sec) => sec.id),
      ];
      yield* svc.batchUpdateSectionOrders(
        newOrderIds.map((sectionId, order) => ({ id: sectionId, order }))
      );

      const moved = yield* svc.getSectionWithHierarchyById(id);
      yield* emitObject(moved);
    })
).pipe(Command.withDescription(detail(MOVE_HELP)));

// ---------------------------------------------------------------------------
// archive <id>
// ---------------------------------------------------------------------------

const archiveId = draftIdArg("section");

const archiveCmd = Command.make("archive", { id: archiveId }, ({ id: ref }) =>
  Effect.gen(function* () {
    const id = yield* ref;
    const svc = yield* ops;

    // Read the row first — once archived it is deleted-equivalent, so this is
    // the last chance to fetch it (and the draft guard needs its owner's id).
    const section = yield* svc
      .getSectionWithHierarchyById(id)
      .pipe(
        Effect.catchTag("NotFoundError", () => notFoundOrStale("section", id))
      );
    if (section.archivedAt !== null)
      return yield* notFoundOrStale("section", id);
    yield* assertDraft(section.repoVersionId);

    const archivedAt = new Date();
    yield* svc.archiveSection(id);

    // archiveSection does not return the row (a plain UPDATE, no RETURNING), so
    // echo what we already read with the one field the write actually
    // changed — shaped the same way `get` would return it.
    yield* emitObject({ ...section, archivedAt });
  })
).pipe(Command.withDescription(detail(ARCHIVE_HELP)));

// ---------------------------------------------------------------------------
// section (parent)
// ---------------------------------------------------------------------------

export const sectionCommand = Command.make("section").pipe(
  Command.withDescription(detail(SECTION_HELP)),
  Command.withSubcommands([
    listCmd,
    getCmd.pipe(Command.withDescription(detail(GET_HELP))),
    treeCmd,
    createCmd,
    renameCmd,
    moveCmd,
    archiveCmd,
    sectionLintCmd,
    sectionSearchCmd,
  ])
);
