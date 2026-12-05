import { Args, Command, Options } from "@effect/cli";
import { entityIdOption } from "../entity-id";
import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import {
  detail,
  emitGet,
  emitNdjson,
  emitObject,
  notFound,
  parseError,
} from "@/cli/helpers";

/**
 * `cvm version` — the old name for reading Commits, kept as an alias until the
 * contract step (#2831) so a session that read the old help still works.
 *
 * It reads the same rows as `cvm commit`, the Draft included, and keeps its
 * old output shape (`commitState`, `isDraft`) and its `tree` verb. Its help
 * points at the replacements; see GLOSSARY.md for Commit and Draft.
 */
export const VERSION_HELP = `OLD NAME, kept until the rename is finished: use 'cvm commit' instead.

'cvm version' reads a Course's Draft and its Commits in one list. It keeps
working, with its old output, so a script written against it does not break.
The replacements:

  version list --course <id>   ->  cvm commit list --course <id>  (the Commits,
                                   with publishStatus and isHead), and
                                   cvm course get <id>  (draftVersionId is the
                                   Draft's id)
  version get <id...>          ->  cvm commit get <id...>
  version tree <id>            ->  cvm course tree --commit <id> <courseId>

OUTPUT FIELDS (unchanged)
  id           the Draft's or a Commit's id (pin it with --commit elsewhere).
  repoId       id of the owning Course (the "course id").
  name         Empty "" for the Draft; the Commit's name otherwise.
  description  Empty "" for the Draft; the Commit's description otherwise.
  createdAt    When the row was created.
  commitState  "draft" | "committed" | "pending" | "published" |
               "publish_failed": the stored state. A Commit's is its Publish
               Status (none, in progress, landed, failed), which
               'cvm commit list' prints as publishStatus.
  isDraft      true for the Course's one Draft (list only).
  hasChanges   true once a section/lesson/video/clip write has landed on the
               Draft since its last Commit: "does the Draft need a Commit?"
               Meaningless on a Commit.

VERBS
  list --course <courseId>     The Draft and every Commit, newest first (NDJSON).
  get <id...>                  One or more rows by id (+ shallow sections).
  tree [--depth N|all] <id>    Row -> sections -> lessons -> videos skeleton.

NOTE ON FLAG ORDER
  Options must come BEFORE positional ids (e.g. 'tree --depth all <id>', NOT
  'tree <id> --depth all') — a flag placed after the id is rejected (exit 3).

EXAMPLES
  cvm commit list --course course_123          # instead of 'version list'
  cvm version list --course course_123 | jq 'select(.isDraft) | .id'`;

const LIST_HELP = `OLD NAME: use 'cvm commit list --course <id>' (and 'cvm course get <id>' for
the Draft's id).

Lists the Course's Draft and every Commit, newest first, as NDJSON. Each row
carries commitState plus isDraft (commitState === "draft") and hasChanges.
A course with no rows prints nothing and exits 0.

EXAMPLES
  cvm version list --course course_123 | jq -r '[.id, .name] | @tsv'`;

const GET_HELP = `OLD NAME: use 'cvm commit get <id...>'.

Fetches the Draft or Commits by id (variadic, ids only), each with its
Sections (id, path, order, description) but not the lessons or videos inside
them. One id => one pretty JSON object; multiple ids => NDJSON of the found
rows, with any missing ids reported on stderr and exit code 2. Unlike
'cvm commit get', the Draft's id is found too.

EXAMPLES
  cvm version get ver_abc ver_def | jq '.sections | length'`;

const TREE_HELP = `OLD NAME: use 'cvm course tree --commit <id> <courseId>'.

Prints the SKELETON of the Draft or a Commit: row -> sections -> lessons ->
videos. Each node is {id, kind, name, children} only. Archived
sections/lessons/clips are never shown.
  kind "version"  name = the Commit's name ("" for the Draft)
  kind "section"  name = section path
  kind "lesson"   name = lesson title (falls back to its path)
  kind "video"    name = video title

DEPTH
  --depth defaults to 1 (the row plus its sections). --depth 2 adds lessons;
  --depth 3 adds videos. --depth all expands the whole subtree. A depth that is
  not a positive integer or "all" exits 3. The --depth flag MUST precede the id.

EXAMPLES
  cvm version tree --depth all ver_abc | jq '.children[].name'`;

// ---------------------------------------------------------------------------
// list --course <id>
// ---------------------------------------------------------------------------

const courseOpt = entityIdOption("course", "course").pipe(
  Options.withDescription("id of the owning Course")
);

const listCmd = Command.make("list", { course: courseOpt }, ({ course }) =>
  Effect.gen(function* () {
    const versions = yield* Effect.flatMap(CommitOperationsService, (svc) =>
      svc.getCourseVersions(course)
    );
    yield* emitNdjson(
      versions.map((v) => ({
        id: v.id,
        repoId: v.repoId,
        name: v.name,
        description: v.description,
        commitState: v.commitState,
        createdAt: v.createdAt,
        // The commit state is authoritative — no positional inference.
        isDraft: v.commitState === "draft",
        hasChanges: v.hasChanges,
      }))
    );
  })
).pipe(Command.withDescription(detail(LIST_HELP)));

// ---------------------------------------------------------------------------
// get <id...>
// ---------------------------------------------------------------------------

const ids = Args.text({ name: "id" }).pipe(Args.repeated);

const getCmd = Command.make("get", { ids }, ({ ids }) =>
  emitGet({
    entity: "version",
    ids,
    fetch: (id) =>
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getVersionWithSections(id)
      ).pipe(
        // The CLI owns not-found: turn the domain NotFoundError into undefined
        // so emitGet renders the {entity,id} contract shape + exit 2.
        Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)),
        Effect.map((version) =>
          version === undefined
            ? undefined
            : {
                id: version.id,
                repoId: version.repoId,
                name: version.name,
                description: version.description,
                createdAt: version.createdAt,
                hasChanges: version.hasChanges,
                sections: version.sections.map((s) => ({
                  id: s.id,
                  path: s.path,
                  order: s.order,
                  description: s.description,
                })),
              }
        )
      ),
  })
).pipe(Command.withDescription(detail(GET_HELP)));

// ---------------------------------------------------------------------------
// tree <id> [--depth N|all]
// ---------------------------------------------------------------------------

interface SkeletonNode {
  readonly id: string;
  readonly kind: "version" | "section" | "lesson" | "video";
  readonly name: string;
  readonly children: ReadonlyArray<SkeletonNode>;
}

const treeId = Args.text({ name: "id" });

const depthOpt = Options.text("depth").pipe(
  Options.withDefault("1"),
  Options.withDescription('levels to expand (positive integer, or "all")')
);

const treeCmd = Command.make(
  "tree",
  { id: treeId, depth: depthOpt },
  ({ id, depth }) =>
    Effect.gen(function* () {
      // Resolve the requested depth: "all" => unbounded, else a positive int.
      let maxDepth: number;
      if (depth === "all") {
        maxDepth = Number.POSITIVE_INFINITY;
      } else {
        const n = Number(depth);
        if (!Number.isInteger(n) || n < 1) {
          return yield* parseError(
            `--depth must be a positive integer or "all" (got "${depth}")`,
            "version"
          );
        }
        maxDepth = n;
      }

      const version = yield* Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getVersionWithSections(id)
      ).pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)));

      if (version === undefined) {
        return yield* notFound("version", id);
      }

      // Build the skeleton lazily down to maxDepth. remaining = levels of
      // children still allowed below the current node (depth 1 => sections).
      const buildVideo = (v: { id: string; title: string }): SkeletonNode => ({
        id: v.id,
        kind: "video",
        name: v.title,
        children: [],
      });

      const buildLesson = (
        l: {
          id: string;
          path: string;
          title: string;
          videos: ReadonlyArray<{
            id: string;
            title: string;
            archived: boolean;
          }>;
        },
        remaining: number
      ): SkeletonNode => ({
        id: l.id,
        kind: "lesson",
        name: l.title !== "" ? l.title : l.path,
        // getVersionWithSections does NOT filter the nested videos relation;
        // archived (deleted) lesson-bound videos are never visible in a tree.
        children:
          remaining >= 1
            ? l.videos.filter((v) => !v.archived).map(buildVideo)
            : [],
      });

      const buildSection = (
        s: {
          id: string;
          path: string;
          lessons: ReadonlyArray<{
            id: string;
            path: string;
            title: string;
            videos: ReadonlyArray<{
              id: string;
              title: string;
              archived: boolean;
            }>;
          }>;
        },
        remaining: number
      ): SkeletonNode => ({
        id: s.id,
        kind: "section",
        name: s.path,
        children:
          remaining >= 1
            ? s.lessons.map((l) => buildLesson(l, remaining - 1))
            : [],
      });

      const root: SkeletonNode = {
        id: version.id,
        kind: "version",
        name: version.name,
        children:
          maxDepth >= 1
            ? version.sections.map((s) => buildSection(s, maxDepth - 1))
            : [],
      };

      yield* emitObject(root);
    })
).pipe(Command.withDescription(detail(TREE_HELP)));

// ---------------------------------------------------------------------------
// version (parent)
// ---------------------------------------------------------------------------

export const versionCommand = Command.make("version").pipe(
  Command.withDescription(detail(VERSION_HELP)),
  Command.withSubcommands([listCmd, getCmd, treeCmd])
);
