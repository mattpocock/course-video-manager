import { Args, Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { CourseMemberOperationsService } from "@cvm/core/services/db-course-member-operations.server";
import { detail, emitNdjson, emitObject, parseError } from "@/cli/helpers";
import { entityIdArg } from "../entity-id";

const MEMBER_FIELDS = `OUTPUT FIELDS
  courseId     The Course.
  courseName   Its name.
  user         The Member: a Person's name.
  displayName  Their display name.
  canMerge     Can Merge: may edit the Draft, Commit and Revert.
  canPublish   Can Publish: may Publish.
  grantedBy    The Admin who last granted or changed it.
  grantedAt    When (ISO).`;

export const COURSE_MEMBER_HELP = `Course Membership and Rights (Admin-only).

A Member is a Person on a Course. A Member may hold two Rights there:
  Can Merge    edit the Draft, Commit and Revert (until Branches exist, the
               Draft is the Main Branch's, so editing it needs Can Merge).
  Can Publish  Publish the Course.
A Member with neither may only read the Course. An Admin holds every Right on
every Course without being a Member. Only a Person is a Member: an Agent acts
with its owner's Membership. Anything outside a Course is Admin-only, and a
refusal exits 10 with nothing written.

Every add, set and remove is Admin-only (an Agent is refused even if its
owner is an Admin) and appends a 'grant' or 'revoke' Edit to the Edit Log,
named by the Person's id ('cvm edit-log --action grant').

VERBS
  add     Make a Person a Member (--person), optionally with Rights.
  set     Change a Member's Rights (--can-merge yes|no, --can-publish yes|no).
  remove  End a Membership.
  list    A Course's Members, or (with --person) a Person's Courses.

EXIT CODES
  2   No such Course or User.
  3   CourseMemberRefusedError: not a Person, already a Member, or not one.
  10  NotAllowedError: only an Admin manages Members.`;

const person = Options.text("person").pipe(
  Options.withDescription("The Person, by name or id.")
);
const courseId = entityIdArg("course");

const addCmd = Command.make(
  "add",
  {
    person,
    canMerge: Options.boolean("can-merge").pipe(
      Options.withDescription("Grant Can Merge.")
    ),
    canPublish: Options.boolean("can-publish").pipe(
      Options.withDescription("Grant Can Publish.")
    ),
    courseId,
  },
  ({ person, canMerge, canPublish, courseId }) =>
    Effect.gen(function* () {
      const svc = yield* CourseMemberOperationsService;
      yield* emitObject(
        yield* svc.addMember({ courseId, person, canMerge, canPublish })
      );
    })
).pipe(
  Command.withDescription(
    detail(`Make a Person a Member of a Course (WRITE, Admin-only).

  cvm course member add --person <name> [--can-merge] [--can-publish] <courseId>

Without a Rights flag the Member may only read the Course. Appends a 'grant'
Edit. Prints the Membership as one JSON object.

${MEMBER_FIELDS}`)
  )
);

const yesNo = (name: string, description: string) =>
  Options.choice(name, ["yes", "no"]).pipe(
    Options.withDescription(description),
    Options.optional,
    Options.map(Option.map((value) => value === "yes"))
  );

const setCmd = Command.make(
  "set",
  {
    person,
    canMerge: yesNo("can-merge", "Grant (yes) or remove (no) Can Merge."),
    canPublish: yesNo("can-publish", "Grant (yes) or remove (no) Can Publish."),
    courseId,
  },
  ({ person, canMerge, canPublish, courseId }) =>
    Effect.gen(function* () {
      if (Option.isNone(canMerge) && Option.isNone(canPublish)) {
        return yield* parseError(
          "set needs --can-merge yes|no or --can-publish yes|no",
          "course-member"
        );
      }
      const svc = yield* CourseMemberOperationsService;
      yield* emitObject(
        yield* svc.setMemberRights({
          courseId,
          person,
          canMerge: Option.getOrUndefined(canMerge),
          canPublish: Option.getOrUndefined(canPublish),
        })
      );
    })
).pipe(
  Command.withDescription(
    detail(`Change a Member's Rights (WRITE, Admin-only).

  cvm course member set --person <name> [--can-merge yes|no] [--can-publish yes|no] <courseId>

A Right turned on appends a 'grant' Edit, one turned off a 'revoke' Edit.
Setting a Right to what it already is changes nothing and appends nothing.

${MEMBER_FIELDS}`)
  )
);

const removeCmd = Command.make(
  "remove",
  { person, courseId },
  ({ person, courseId }) =>
    Effect.gen(function* () {
      const svc = yield* CourseMemberOperationsService;
      yield* emitObject(yield* svc.removeMember({ courseId, person }));
    })
).pipe(
  Command.withDescription(
    detail(`End a Person's Membership of a Course (WRITE, Admin-only).

  cvm course member remove --person <name> <courseId>

Appends a 'revoke' Edit, and prints the Membership as it was.`)
  )
);

const listCmd = Command.make(
  "list",
  {
    person: Options.text("person").pipe(
      Options.withDescription("Only this Person's Memberships."),
      Options.optional
    ),
    courseId: entityIdArg("course").pipe(Args.optional),
  },
  ({ person, courseId }) =>
    Effect.gen(function* () {
      if (Option.isNone(person) && Option.isNone(courseId)) {
        return yield* parseError(
          "list needs a <courseId>, or --person <name>",
          "course-member"
        );
      }
      const svc = yield* CourseMemberOperationsService;
      yield* emitNdjson(
        yield* svc.listMembers({
          courseId: Option.getOrUndefined(courseId),
          person: Option.getOrUndefined(person),
        })
      );
    })
).pipe(
  Command.withDescription(
    detail(`List Course Members (Admin-only). NDJSON.

  cvm course member list <courseId>
  cvm course member list --person <name>

${MEMBER_FIELDS}`)
  )
);

export const memberCmd = Command.make("member").pipe(
  Command.withDescription(detail(COURSE_MEMBER_HELP)),
  Command.withSubcommands([addCmd, setCmd, removeCmd, listCmd])
);
