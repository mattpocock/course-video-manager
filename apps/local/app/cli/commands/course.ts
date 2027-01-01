import { Args, Command, Options } from "@effect/cli";
import { duplicateCmd } from "./course-duplicate";
import { entityIdArg } from "../entity-id";
import { Effect } from "effect";
import { courseSearchCmd } from "./search";
import { publishCmd } from "./course-publish";
import { commitCmd } from "./course-commit";
import { revertCmd } from "./course-revert";
import { readinessCmd } from "./course-readiness";
import { graphCmd } from "./course-graph";
import { validateCmd } from "./course-validate";
import { updateCmd } from "./course-update";
import { setCmd } from "./course-set";
import { memberCmd } from "./course-member";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import {
  detail,
  emitGet,
  emitNdjson,
  emitObject,
  notFound,
  resolveDraftOrCommitId,
} from "@/cli/helpers";

// ---------------------------------------------------------------------------
// Shared option/arg definitions
// ---------------------------------------------------------------------------

const ids = entityIdArg("course").pipe(Args.repeated);
const id = entityIdArg("course");
const archived = Options.boolean("archived");
const commit = Options.text("commit").pipe(Options.optional);
const depth = Options.text("depth").pipe(Options.withDefault("1"));

// ---------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------

const LIST_HELP = `List every Course (the primary domain entity — a structured collection of
Commits, sections, lessons, and videos backed by a CourseRepo on disk).

By default only ACTIVE courses are listed. Pass --archived to INCLUDE archived
courses (course is one of only two nouns with a viewable archive). Each row is
identity-rich so you can map a name to an id in a single call.

OUTPUT (NDJSON, one compact object per line — empty set prints nothing):
  id        Stable course id (use it with 'course get' / 'course tree').
  name      Human course name.
  slug      URL/identity slug derived from the name.
  archived  Whether the course is archived (abandoned/hidden), not deleted.
  memory    Free-text authoring notes carried on the course.
  role      The Course Role: "revenue", "audience", "internal", or null
            (unclassified). Set it with 'course update --role'.

EXAMPLES
  cvm course list
  cvm course list --archived
  cvm course list | jq -r '.id + "\\t" + .name'`;

const listCmd = Command.make("list", { archived }, ({ archived }) =>
  Effect.gen(function* () {
    const svc = yield* CourseOperationsService;
    const rows = archived
      ? yield* svc.getArchivedCourses()
      : yield* svc.getCourses();
    yield* emitNdjson(rows);
  })
).pipe(Command.withDescription(detail(LIST_HELP)));

// ---------------------------------------------------------------------------
// get <id...>
// ---------------------------------------------------------------------------

const GET_HELP = `Fetch one or more Courses by id, SHALLOW: the course row plus the immediate
Sections of its DRAFT. 'get' is variadic and
ID-ONLY (find ids via 'course list').

This is a fixed-depth read — the course's own fields plus a list of its Draft
Sections (id, path, order, description). It does NOT descend into lessons,
videos or clips, and does NOT enumerate Commits. To walk deeper use
'course tree' (skeleton, --depth N|all), or drill in with the section/lesson/
video commands.

OUTPUT
  One id  => a single pretty-printed JSON object, exit 0.
  Many ids => NDJSON (one compact course object per line). Any missing ids are
             reported on STDERR and the command exits 2; STDOUT stays pure.
  Missing single id => NotFoundError on STDERR, exit 2.

Fields: the course (id, name, slug, archived, memory, role — the Course
Role, null when unclassified),
draftVersionId (the Draft's id, or null if the course has none; the field
keeps its name until the rename is finished), and
sections[] = { id, path, order, description } of that Draft.

EXAMPLES
  cvm course get <courseId>
  cvm course get <courseId> | jq '.sections[].path'
  cvm course get <id1> <id2> | jq '{id, name}'`;

const getCmd = Command.make("get", { ids }, ({ ids }) =>
  emitGet({
    entity: "course",
    ids,
    fetch: (cid) =>
      Effect.gen(function* () {
        const courseSvc = yield* CourseOperationsService;
        const commitSvc = yield* CommitOperationsService;
        // Shallow: the course row + the Draft's immediate Sections.
        const course = yield* courseSvc
          .getCourseById(cid)
          .pipe(
            Effect.catchTag("NotFoundError", () => Effect.succeed(undefined))
          );
        if (course === undefined) return undefined;

        const tree = yield* commitSvc.getTree(cid);
        const sections = tree
          ? (yield* commitSvc.getVersionWithSections(tree.id)).sections.map(
              (s) => ({
                id: s.id,
                path: s.path,
                order: s.order,
                description: s.description,
              })
            )
          : [];

        return {
          ...course,
          draftVersionId: tree?.commitState === "draft" ? tree.id : null,
          versionId: tree?.id ?? null,
          sections,
        };
      }),
  })
).pipe(Command.withDescription(detail(GET_HELP)));

// ---------------------------------------------------------------------------
// tree <id>
// ---------------------------------------------------------------------------

type TreeNode = {
  id: string;
  kind: string;
  name: string;
  children: TreeNode[];
};

const node = (
  nodeId: string,
  kind: string,
  name: string,
  remaining: number,
  childFns: () => TreeNode[]
): TreeNode => ({
  id: nodeId,
  kind,
  name,
  children: remaining <= 0 ? [] : childFns(),
});

const TREE_HELP = `Print the SKELETON of a Course's structure: its Draft (default) or a pinned
Commit (--commit <id>). Each node is just
{ id, kind, name, children } — no full entity fields — so an agent can map the
shape cheaply, then 'get' the specific id it wants.

Hierarchy of kinds: course -> section -> lesson -> video -> clip. 'name' is the
course name, or the path of a section/lesson/video, or a clip's source filename.

DEPTH
  --depth 1   (default) course + its direct Sections.
  --depth N   expand N levels below the course.
  --depth all expand the full subtree (course..clips).

DRAFT OR COMMIT
  Defaults to the Draft. Pass --commit <id> to pin a Commit (find ids with
  'cvm commit list'; its shortId, or any longer unique prefix, works too); an
  unknown id exits 2, a prefix more than one Commit starts with exits 3.

NOTE ON FLAG ORDER
  Options must come BEFORE the positional id (e.g. 'tree --depth all <id>', NOT
  'tree <id> --depth all') — a flag placed after the id is rejected (exit 3).

EXAMPLES
  cvm course tree <courseId>
  cvm course tree --depth all <courseId>
  cvm course tree --depth 3 --commit <commitId> <courseId>
  cvm course tree --depth all <courseId> | jq '.. | select(.kind? == "video") | .id'`;

const treeCmd = Command.make(
  "tree",
  { id, depth, commit },
  ({ id, depth, commit }) =>
    Effect.gen(function* () {
      const maxDepth =
        depth.trim().toLowerCase() === "all"
          ? Number.POSITIVE_INFINITY
          : Number.parseInt(depth, 10);
      const svc = yield* CourseOperationsService;
      // Validate / resolve the tree to read (the Draft by default, --commit to pin).
      const treeId = yield* resolveDraftOrCommitId({ courseId: id, commit });

      const course = yield* svc
        .getCourseWithSlimClipsById(id, treeId)
        .pipe(
          Effect.catchTag("NotFoundError", () => Effect.succeed(undefined))
        );

      if (course === undefined) {
        return yield* notFound("course", id);
      }

      const ver = course.versions[0];
      const sections = ver?.sections ?? [];

      const tree = node(course.id, "course", course.name, maxDepth, () =>
        sections.map((section) =>
          node(section.id, "section", section.path, maxDepth - 1, () =>
            section.lessons.map((lesson) =>
              node(lesson.id, "lesson", lesson.path, maxDepth - 2, () =>
                lesson.videos.map((video) =>
                  node(video.id, "video", video.title, maxDepth - 3, () =>
                    video.clips.map((clip) =>
                      node(
                        clip.id,
                        "clip",
                        clip.videoFilename ?? clip.id,
                        maxDepth - 4,
                        () => []
                      )
                    )
                  )
                )
              )
            )
          )
        )
      );

      yield* emitObject(tree);
    })
).pipe(Command.withDescription(detail(TREE_HELP)));

// ---------------------------------------------------------------------------
// transcripts <id>
// ---------------------------------------------------------------------------

const TRANSCRIPTS_HELP = `Project every Video Transcript in a Course's Draft as prose. A Transcript is the ordered text projection of a Video —
its Clips and Chapters interleaved in timeline order — the same text shipped as
{video}.transcript.md during Publish.

ID-ONLY: pass the course id (find it via 'course list'). An unknown course id
exits 2.

OUTPUT
  A single JSON object mapping videoId -> transcript string (chapters rendered as
  '## <name>' headers between paragraphs of clip text). Videos with no clips map
  to an empty string.

EXAMPLES
  cvm course transcripts <courseId>
  cvm course transcripts <courseId> | jq -r 'to_entries[] | .key + "\\n" + .value'`;

const transcriptsCmd = Command.make("transcripts", { id }, ({ id }) =>
  Effect.gen(function* () {
    const svc = yield* CourseOperationsService;
    // getVideoTranscripts returns {} for a missing course, so confirm existence
    // ourselves to honour the not-found contract (exit 2).
    const exists = yield* svc
      .getCourseById(id)
      .pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)));
    if (exists === undefined) {
      return yield* notFound("course", id);
    }
    const transcripts = yield* svc.getVideoTranscripts(id);
    yield* emitObject(transcripts);
  })
).pipe(Command.withDescription(detail(TRANSCRIPTS_HELP)));

// ---------------------------------------------------------------------------
// course (parent)
// ---------------------------------------------------------------------------

export const COURSE_HELP = `Course — the primary domain entity: a structured collection of sections,
lessons, and videos, released by Publishing a Commit.

A Course has one Draft (mutable — the only thing accepting writes) and zero
or more Commits (immutable, named copies of the Draft). Each Commit has a
Publish Status: none, in progress (at most one per Course), landed or failed.
Structure reads (tree, transcripts) default to the Draft.

VERBS
  list                 All courses (--archived to include archived).
  get <id...>          Course + section/lesson structure summary (variadic).
  update <id>          WRITE: set the Course Role, what its filming is for
                       (--role revenue|audience|internal|unclassified).
  tree <id>            Structure skeleton (--depth N|all, --commit <id>).
  transcripts <id>     The Draft's video transcripts, keyed by video id.
  graph <id>           The Draft's Lessons, Learning Goals (each with its
                       Lesson) and Learning Goal Dependencies, as one JSON
                       object.
  validate <id>        The Draft's Planning Flags, as NDJSON: goals taught
                       before their prerequisites' Lessons or Sections, and
                       overlapping boxes on its Planning Diagram. Exits 0
                       either way.
  readiness <id>       What stands between this course and shipping: publishable
                       + why not, outstanding work lists, authoring progress
                       (--exclude-todo to match a publish that withholds to-do
                       Lessons).
  commit <id>          WRITE: record the Draft as a new, immutable, named
                       Commit; releases nothing, the Draft stays put
                       (--name required, --description).
  publish <id>         WRITE: release the Main Branch's head Commit
                       (--commit <id>, head only), or Commit the Draft and
                       release that (--name vX.Y.Z), landing it in Dropbox.
  duplicate <id>       WRITE: copy the Course under a new name (--name
                       required): the --branch Branch's Draft, else main's
                       head, else the 'draft' Branch, else an empty Course.
                       LOCAL-ONLY, a Sidecar Job (--no-wait).
  publish reconcile <id>
                       WRITE: reconcile a Publish cut off mid-run against the
                       receipt: landed, or failed (refused while its Publish
                       runs).
  search <id> <query>  Case-insensitive substring search down this course's
                       Draft subtree (--type course|section|lesson|video).

Typical workflow: 'cvm course list' to find an id, then 'cvm course tree <id>'
to see the shape, then drill in with 'cvm course get <id>' or the per-noun
commands (section/lesson/video).`;

export const courseCommand = Command.make("course").pipe(
  Command.withDescription(detail(COURSE_HELP)),
  Command.withSubcommands([
    listCmd,
    getCmd,
    updateCmd,
    setCmd,
    treeCmd,
    transcriptsCmd,
    graphCmd,
    validateCmd,
    readinessCmd,
    commitCmd,
    revertCmd,
    publishCmd,
    duplicateCmd,
    memberCmd,
    courseSearchCmd,
  ])
);
