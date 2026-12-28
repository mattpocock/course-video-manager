import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import {
  CourseMemberOperationsService,
  type CourseMember,
} from "@/services/db-course-member-operations.server";
import { makeAction, makeLoader } from "@/services/route-action.server";
import { toDate } from "@cvm/core/features/time/clock";
import { Effect, Schema } from "effect";
import { ArrowLeft, UserMinus, Users } from "lucide-react";
import { Link, useFetcher } from "react-router";
import type { Route } from "./+types/_app.courses.$courseId.members";

export const meta: Route.MetaFunction = () => [
  { title: "CVM - Course Members" },
];

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const members = yield* CourseMemberOperationsService;
      const course = yield* courseOps.getCourseById(params.courseId ?? "");
      return {
        course: {
          id: course.id,
          name: course.name,
          agentsMayMerge: course.agentsMayMerge,
        },
        members: yield* members.listMembers({ courseId: course.id }),
      };
    }),
});

const Flag = Schema.optional(Schema.Literal("yes", "no"));

const AgentsForm = Schema.Struct({
  intent: Schema.Literal("agents"),
  agentsMayMerge: Schema.Literal("yes", "no"),
});

const MemberForm = Schema.Struct({
  intent: Schema.Literal("add", "set", "remove"),
  person: Schema.String.pipe(Schema.minLength(1)),
  canMerge: Flag,
  canPublish: Flag,
});

const flagOf = (value: "yes" | "no" | undefined): boolean | undefined =>
  value === undefined ? undefined : value === "yes";

export const action = makeAction({
  input: "formData",
  effect: ({ payload, params }) =>
    Effect.gen(function* () {
      const members = yield* CourseMemberOperationsService;
      const form = yield* Schema.decodeUnknown(
        Schema.Union(AgentsForm, MemberForm)
      )(payload);
      if (form.intent === "agents") {
        const courseOps = yield* CourseOperationsService;
        yield* courseOps.setCourseSettings({
          repoId: params.courseId ?? "",
          agentsMayMerge: form.agentsMayMerge === "yes",
        });
        return { error: null };
      }
      const input = {
        courseId: params.courseId ?? "",
        person: form.person.trim(),
        canMerge: flagOf(form.canMerge),
        canPublish: flagOf(form.canPublish),
      };
      if (form.intent === "add") yield* members.addMember(input);
      if (form.intent === "set") yield* members.setMemberRights(input);
      if (form.intent === "remove") yield* members.removeMember(input);
      return { error: null };
    }).pipe(
      Effect.catchTags({
        CourseMemberRefusedError: (e) => Effect.succeed({ error: e.message }),
        NotFoundError: (e) =>
          Effect.succeed({ error: e.message || `No such ${e.type}` }),
      })
    ),
  errors: { NotAllowedError: 403 },
});

function RightToggle({
  member,
  right,
}: {
  member: CourseMember;
  right: "canMerge" | "canPublish";
}) {
  const fetcher = useFetcher<typeof action>();
  const checked = member[right];
  return (
    <input
      type="checkbox"
      aria-label={`${right === "canMerge" ? "Can Merge" : "Can Publish"} for ${member.user}`}
      checked={checked}
      disabled={fetcher.state !== "idle"}
      onChange={() =>
        void fetcher.submit(
          {
            intent: "set",
            person: member.user,
            [right]: checked ? "no" : "yes",
          },
          { method: "post" }
        )
      }
    />
  );
}

function AgentsMayMergeToggle({ checked }: { checked: boolean }) {
  const fetcher = useFetcher<typeof action>();
  const error = fetcher.data?.error ?? null;
  return (
    <div className="mb-6">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          aria-label="Agents may merge Change Requests"
          checked={checked}
          disabled={fetcher.state !== "idle"}
          onChange={() =>
            void fetcher.submit(
              { intent: "agents", agentsMayMerge: checked ? "no" : "yes" },
              { method: "post" }
            )
          }
        />
        Agents may merge Change Requests
      </label>
      <p className="text-xs text-muted-foreground mt-1">
        Off, only a Person merges or Publishes. On, an Agent whose owner holds
        Can Merge merges, with a note of where the approval was given, and one
        whose owner holds Can Publish Publishes. Admins set it.
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

function MemberRow({ member }: { member: CourseMember }) {
  const fetcher = useFetcher<typeof action>();
  return (
    <tr className="border-t">
      <td className="py-2 pr-4">
        <div className="font-medium">{member.user}</div>
        <div className="text-xs text-muted-foreground">
          {member.displayName}
        </div>
      </td>
      <td className="py-2 pr-4 text-center">
        <RightToggle member={member} right="canMerge" />
      </td>
      <td className="py-2 pr-4 text-center">
        <RightToggle member={member} right="canPublish" />
      </td>
      <td className="py-2 pr-4 text-sm text-muted-foreground">
        {member.grantedBy},{" "}
        {toDate(member.grantedAt.valueOf()).toLocaleDateString()}
      </td>
      <td className="py-2 text-right">
        <Button
          variant="ghost"
          size="sm"
          disabled={fetcher.state !== "idle"}
          onClick={() =>
            void fetcher.submit(
              { intent: "remove", person: member.user },
              { method: "post" }
            )
          }
        >
          <UserMinus className="w-4 h-4 mr-2" />
          Remove
        </Button>
      </td>
    </tr>
  );
}

function AddMemberForm() {
  const fetcher = useFetcher<typeof action>();
  const error = fetcher.data?.error ?? null;
  return (
    <fetcher.Form method="post" className="flex items-end gap-4 mb-6">
      <input type="hidden" name="intent" value="add" />
      <div className="flex flex-col gap-1">
        <Label htmlFor="member-person">Person</Label>
        <Input id="member-person" name="person" placeholder="user name" />
      </div>
      <label className="flex items-center gap-2 text-sm pb-2">
        <input type="checkbox" name="canMerge" value="yes" />
        Can Merge
      </label>
      <label className="flex items-center gap-2 text-sm pb-2">
        <input type="checkbox" name="canPublish" value="yes" />
        Can Publish
      </label>
      <Button type="submit" disabled={fetcher.state !== "idle"}>
        Add Member
      </Button>
      {error && <p className="text-sm text-destructive pb-2">{error}</p>}
    </fetcher.Form>
  );
}

export default function CourseMembers(props: Route.ComponentProps) {
  const { course, members } = props.loaderData;
  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="p-8 max-w-4xl">
        <Link to={`/courses/${course.id}`}>
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to {course.name}
          </Button>
        </Link>
        <h1 className="text-2xl font-bold mb-2 flex items-center gap-2">
          <Users className="w-6 h-6" />
          Members
        </h1>
        <p className="text-sm text-muted-foreground mb-6">
          A Member reads the Course. Can Merge lets them edit the Draft, Commit
          and Revert; Can Publish lets them Publish. Admins hold every right
          without being listed.
        </p>
        <AgentsMayMergeToggle checked={course.agentsMayMerge} />
        <AddMemberForm />
        {members.length === 0 ? (
          <p className="text-muted-foreground">No Members yet.</p>
        ) : (
          <table className="w-full text-left">
            <thead className="text-sm text-muted-foreground">
              <tr>
                <th className="pb-2 pr-4">Person</th>
                <th className="pb-2 pr-4 text-center">Can Merge</th>
                <th className="pb-2 pr-4 text-center">Can Publish</th>
                <th className="pb-2 pr-4">Granted</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <MemberRow key={member.user} member={member} />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
