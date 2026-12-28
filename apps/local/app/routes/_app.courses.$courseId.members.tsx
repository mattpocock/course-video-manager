import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useConfirmDialog } from "@/features/action-menu/confirm-dialog";
import {
  CourseMemberOperationsService,
  type CourseMember,
  type PersonSummary,
} from "@/services/db-course-member-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { makeAction, makeLoader } from "@/services/route-action.server";
import { toDate } from "@cvm/core/features/time/clock";
import { Effect, Schema } from "effect";
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronsUpDown,
  Loader2,
  Lock,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import { useId, useState } from "react";
import { Link, useFetcher, type FetcherWithComponents } from "react-router";
import type { Route } from "./+types/_app.courses.$courseId.members";

export const meta: Route.MetaFunction = () => [
  { title: "CVM - Course Members" },
];

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const members = yield* CourseMemberOperationsService;
      return yield* members.membersPage(params.courseId ?? "");
    }),
  errors: { NotAllowedError: 403 },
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

type ActionResult = {
  readonly error: string | null;
  readonly added?: string;
};

const refusalCopy = (
  reason: "not-a-person" | "already-a-member" | "not-a-member",
  user: string
): string => {
  switch (reason) {
    case "not-a-person":
      return `${user} is an Agent. Only a Person can be a Member.`;
    case "already-a-member":
      return `${user} is already a Member.`;
    case "not-a-member":
      return `${user} is no longer a Member. Reload the page.`;
  }
};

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
        return { error: null } satisfies ActionResult;
      }
      const input = {
        courseId: params.courseId ?? "",
        person: form.person.trim(),
        canMerge: flagOf(form.canMerge),
        canPublish: flagOf(form.canPublish),
      };
      if (form.intent === "add") {
        const added = yield* members.addMember(input);
        return {
          error: null,
          added: added.displayName,
        } satisfies ActionResult;
      }
      if (form.intent === "set") yield* members.setMemberRights(input);
      if (form.intent === "remove") yield* members.removeMember(input);
      return { error: null } satisfies ActionResult;
    }).pipe(
      Effect.catchTags({
        CourseMemberRefusedError: (e) =>
          Effect.succeed({
            error: refusalCopy(e.reason, e.user),
          } satisfies ActionResult),
        NotFoundError: (e) =>
          Effect.succeed({
            error: e.message || `No such ${e.type}`,
          } satisfies ActionResult),
      })
    ),
  errors: { NotAllowedError: 403 },
});

const ADMIN_ONLY = "Only an Admin can change this.";

type Right = "canMerge" | "canPublish";

const RIGHT_LABEL: Record<Right, string> = {
  canMerge: "Can Merge",
  canPublish: "Can Publish",
};

function InlineError({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  );
}

function RightSwitch({
  member,
  right,
}: {
  member: CourseMember;
  right: Right;
}) {
  const fetcher = useFetcher<ActionResult>();
  const pending = fetcher.formData?.get(right);
  const checked =
    typeof pending === "string" ? pending === "yes" : member[right];
  const error = fetcher.state === "idle" ? fetcher.data?.error : null;
  return (
    <div className="flex flex-col items-center gap-1">
      <Switch
        aria-label={`${RIGHT_LABEL[right]} for ${member.displayName}`}
        checked={checked}
        disabled={fetcher.state !== "idle"}
        onCheckedChange={(next) =>
          void fetcher.submit(
            {
              intent: "set",
              person: member.user,
              [right]: next ? "yes" : "no",
            },
            { method: "post" }
          )
        }
      />
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  );
}

function MemberRow({
  member,
  courseName,
}: {
  member: CourseMember;
  courseName: string;
}) {
  const fetcher = useFetcher<ActionResult>();
  const { confirm, dialog } = useConfirmDialog();
  const removing = fetcher.state !== "idle";
  return (
    <tr className="border-t">
      <td className="py-3 pr-4">
        <div className="font-medium">{member.displayName}</div>
        <div className="text-xs text-muted-foreground">
          <span className="font-mono">{member.user}</span> · added by{" "}
          {member.grantedBy} on{" "}
          {toDate(member.grantedAt.valueOf()).toLocaleDateString()}
        </div>
        <InlineError
          error={fetcher.state === "idle" ? fetcher.data?.error : null}
        />
      </td>
      <td className="py-3 px-4 text-center">
        <RightSwitch member={member} right="canMerge" />
      </td>
      <td className="py-3 px-4 text-center">
        <RightSwitch member={member} right="canPublish" />
      </td>
      <td className="py-3 pl-4 text-right">
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Remove ${member.displayName}`}
          disabled={removing}
          onClick={() =>
            confirm({
              title: `Remove ${member.displayName}?`,
              description: `They can no longer open ${courseName}. You can add them again at any time.`,
              confirmLabel: "Remove",
              onConfirm: () => {
                void fetcher.submit(
                  { intent: "remove", person: member.user },
                  { method: "post" }
                );
              },
            })
          }
        >
          {removing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <UserMinus className="w-4 h-4" />
          )}
          Remove
        </Button>
        {dialog}
      </td>
    </tr>
  );
}

function PersonPicker({
  people,
  value,
  onChange,
  id,
}: {
  people: ReadonlyArray<PersonSummary>;
  value: string | null;
  onChange: (name: string) => void;
  id: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = people.find((p) => p.name === value) ?? null;
  const none = people.length === 0;
  const placeholder = none ? "Everyone is already here" : "Pick a Person";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={none}
          className="w-64 justify-between font-normal"
        >
          <span className={chosen ? "" : "text-muted-foreground"}>
            {chosen ? chosen.displayName : placeholder}
          </span>
          <ChevronsUpDown className="w-4 h-4 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search people" />
          <CommandList>
            <CommandEmpty>No one by that name.</CommandEmpty>
            <CommandGroup>
              {people.map((person) => (
                <CommandItem
                  key={person.name}
                  value={`${person.displayName} ${person.name}`}
                  onSelect={() => {
                    onChange(person.name);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={
                      person.name === value ? "w-4 h-4" : "w-4 h-4 opacity-0"
                    }
                  />
                  <span>{person.displayName}</span>
                  <span className="ml-auto text-xs text-muted-foreground font-mono">
                    {person.name}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function AddMemberForm({
  people,
  fetcher,
}: {
  people: ReadonlyArray<PersonSummary>;
  fetcher: FetcherWithComponents<ActionResult>;
}) {
  const [person, setPerson] = useState<string | null>(null);
  const pickerId = useId();
  const busy = fetcher.state !== "idle";
  return (
    <fetcher.Form
      method="post"
      className="flex flex-wrap items-end gap-x-6 gap-y-3"
    >
      <input type="hidden" name="intent" value="add" />
      <input type="hidden" name="person" value={person ?? ""} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={pickerId}>Person</Label>
        <PersonPicker
          id={pickerId}
          people={people}
          value={person}
          onChange={setPerson}
        />
      </div>
      <div className="flex items-center gap-4 h-9">
        <div className="flex items-center gap-2">
          <Checkbox id={`${pickerId}-merge`} name="canMerge" value="yes" />
          <Label htmlFor={`${pickerId}-merge`} className="font-normal">
            Can Merge
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox id={`${pickerId}-publish`} name="canPublish" value="yes" />
          <Label htmlFor={`${pickerId}-publish`} className="font-normal">
            Can Publish
          </Label>
        </div>
      </div>
      <Button type="submit" disabled={busy || person === null}>
        {busy ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <UserPlus className="w-4 h-4" />
        )}
        {busy ? "Adding" : "Add Member"}
      </Button>
    </fetcher.Form>
  );
}

function AdminsList({ admins }: { admins: ReadonlyArray<PersonSummary> }) {
  if (admins.length === 0) return null;
  return (
    <div className="space-y-2 border-t pt-4">
      <h3 className="text-sm font-medium">Admins</h3>
      <p className="text-sm text-muted-foreground">
        Admins can do everything on every Course, so they are not listed as
        Members.
      </p>
      <ul className="flex flex-wrap gap-2" aria-label="Admins">
        {admins.map((admin) => (
          <li key={admin.name}>
            <Badge variant="secondary" className="gap-1">
              <ShieldCheck className="w-3 h-3" />
              {admin.displayName}
              <span className="sr-only">, Admin</span>
            </Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EmptyMembers() {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
      <Users className="w-8 h-8 text-muted-foreground" />
      <p className="font-medium">No Members yet</p>
      <p className="text-sm text-muted-foreground max-w-sm">
        Pick a Person above and add them. They can read the Course straight
        away; turn on Can Merge or Can Publish to let them do more.
      </p>
    </div>
  );
}

function MembersCard({
  courseName,
  members,
  admins,
  addable,
}: {
  courseName: string;
  members: ReadonlyArray<CourseMember>;
  admins: ReadonlyArray<PersonSummary>;
  addable: ReadonlyArray<PersonSummary>;
}) {
  const fetcher = useFetcher<ActionResult>();
  const result = fetcher.state === "idle" ? fetcher.data : undefined;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Members</CardTitle>
        <CardDescription>
          Every Member can read the Course. Can Merge lets them edit and Commit;
          Can Publish lets them Publish.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <AddMemberForm
            key={members.length}
            people={addable}
            fetcher={fetcher}
          />
          <InlineError error={result?.error} />
          {result?.added !== undefined && result.error === null && (
            <p role="status" className="text-sm text-green-600">
              Added {result.added}.
            </p>
          )}
        </div>
        {members.length === 0 ? (
          <EmptyMembers />
        ) : (
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Members of {courseName}</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="pb-2 pr-4 font-medium">
                  Person
                </th>
                <th scope="col" className="pb-2 px-4 font-medium text-center">
                  Can Merge
                </th>
                <th scope="col" className="pb-2 px-4 font-medium text-center">
                  Can Publish
                </th>
                <th scope="col" className="pb-2 pl-4">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <MemberRow
                  key={member.user}
                  member={member}
                  courseName={courseName}
                />
              ))}
            </tbody>
          </table>
        )}
        <AdminsList admins={admins} />
      </CardContent>
    </Card>
  );
}

function AgentsCard({
  checked,
  canChange,
}: {
  checked: boolean;
  canChange: boolean;
}) {
  const fetcher = useFetcher<ActionResult>();
  const switchId = useId();
  const pending = fetcher.formData?.get("agentsMayMerge");
  const shown = typeof pending === "string" ? pending === "yes" : checked;
  const control = (
    <Switch
      id={switchId}
      checked={shown}
      disabled={!canChange || fetcher.state !== "idle"}
      aria-describedby={`${switchId}-help`}
      onCheckedChange={(next) =>
        void fetcher.submit(
          { intent: "agents", agentsMayMerge: next ? "yes" : "no" },
          { method: "post" }
        )
      }
    />
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl flex items-center gap-2">
          <Bot className="w-5 h-5 text-muted-foreground" />
          Agents
        </CardTitle>
        <CardDescription>{ADMIN_ONLY}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-6">
          <div className="space-y-1">
            <Label htmlFor={switchId}>Agents may merge Change Requests</Label>
            <p
              id={`${switchId}-help`}
              className="text-sm text-muted-foreground"
            >
              When on, an Agent can merge a Change Request if its owner has Can
              Merge.
              <br />
              It can also Publish if its owner has Can Publish.
            </p>
          </div>
          {canChange ? (
            control
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} aria-label={ADMIN_ONLY}>
                  {control}
                </span>
              </TooltipTrigger>
              <TooltipContent>{ADMIN_ONLY}</TooltipContent>
            </Tooltip>
          )}
        </div>
        <InlineError
          error={fetcher.state === "idle" ? fetcher.data?.error : null}
        />
      </CardContent>
    </Card>
  );
}

function MembersLocked() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Members</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <Lock className="w-4 h-4 shrink-0" />
          Only an Admin can see and manage the Members of a Course.
        </div>
      </CardContent>
    </Card>
  );
}

export default function CourseMembers(props: Route.ComponentProps) {
  const page = props.loaderData;
  const { course } = page;
  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="p-8 max-w-3xl space-y-8">
        <div>
          <Link to={`/courses/${course.id}`}>
            <Button variant="ghost" size="sm" className="mb-4 -ml-2">
              <ArrowLeft className="w-4 h-4" />
              Back to {course.name}
            </Button>
          </Link>
          <h1 className="text-3xl font-bold mb-2">Members</h1>
          <p className="text-muted-foreground">
            Who can work on {course.name}, and what they can do there.
          </p>
        </div>
        {page.kind === "manage" ? (
          <MembersCard
            courseName={course.name}
            members={page.members}
            admins={page.admins}
            addable={page.addable}
          />
        ) : (
          <MembersLocked />
        )}
        <AgentsCard
          checked={course.agentsMayMerge}
          canChange={page.kind === "manage"}
        />
      </div>
    </div>
  );
}
