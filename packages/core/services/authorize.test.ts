import { Effect, Exit } from "effect";
import { beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { ACTIONS, type Action } from "../features/users/actions.js";
import { ActingUser, type User } from "./acting-user.js";
import {
  authorize,
  authorizeBranch,
  authorizeOnAnyCourse,
  readableCourseIds,
} from "./authorize.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { createTestDb, type TestDb } from "../test-utils/test-db.js";
import { toDate } from "../features/time/clock.js";

let testDb: TestDb;
let db: ReturnType<typeof DrizzleService.make>;

const COURSE = "course_authorize";
const OTHER_COURSE = "course_authorize_other";
const AGENTS_MERGE_COURSE = "course_authorize_agents_merge";

const PEOPLE = {
  admin: { isAdmin: true, member: null },
  member: { isAdmin: false, member: { canMerge: false, canPublish: false } },
  merger: { isAdmin: false, member: { canMerge: true, canPublish: false } },
  publisher: { isAdmin: false, member: { canMerge: false, canPublish: true } },
  both: { isAdmin: false, member: { canMerge: true, canPublish: true } },
  outsider: { isAdmin: false, member: null },
} as const;

type Person = keyof typeof PEOPLE;
type Agent = `${Person}/bot`;
type Subject = Person | Agent | "gone" | "gone/bot" | "admin/gone-bot";

const PERSONS: Person[] = [
  "admin",
  "member",
  "merger",
  "publisher",
  "both",
  "outsider",
];
const AGENTS = PERSONS.map((p): Agent => `${p}/bot`);
const ALL: Subject[] = [
  ...PERSONS,
  ...AGENTS,
  "gone",
  "gone/bot",
  "admin/gone-bot",
];

const idOf = (name: string) => `user_az_${name.replace("/", "_")}`;

const MEMBERS: Person[] = ["admin", "member", "merger", "publisher", "both"];
const MERGERS: Person[] = ["admin", "merger", "both"];
const PUBLISHERS: Person[] = ["admin", "publisher", "both"];
const withAgents = (people: Person[]): Subject[] => [
  ...people,
  ...people.map((p): Agent => `${p}/bot`),
];

const ALLOWED: Record<Action, Subject[]> = {
  "course.read": withAgents(MEMBERS),
  "draft.edit": withAgents(MERGERS),
  "commit.create": withAgents(MERGERS),
  revert: withAgents(MEMBERS),
  publish: PUBLISHERS,
  "change-request.open": withAgents(MEMBERS),
  "change-request.merge": MERGERS,
  "branch.create": withAgents(MEMBERS),
  "branch.edit": withAgents(MEMBERS),
  "branch.delete": withAgents(MEMBERS),
  "branch.rename": withAgents(MEMBERS),
  "branch.editor.manage": withAgents(MEMBERS),
  "members.manage": ["admin"],
  "course.settings.manage": ["admin"],
  "users.manage": ["admin"],
  "login-link.create": ["admin"],
  "agent.create": PERSONS,
  "agent-key.create": PERSONS,
  "login.approve": PERSONS,
  self: [...PERSONS, ...AGENTS],
  admin: ["admin", "admin/bot"],
};

const userOf = (name: Subject): User => ({
  id: idOf(name),
  name,
  displayName: name,
  kind: name.includes("/") ? "agent" : "person",
  owner: name.includes("/")
    ? { id: idOf(name.split("/")[0] ?? ""), name: name.split("/")[0] ?? "" }
    : null,
  isAdmin: name === "admin",
});

const allowed = (
  subject: Subject,
  check: Effect.Effect<void, unknown, ActingUser>
) =>
  Effect.runPromiseExit(
    check.pipe(Effect.provideService(ActingUser, userOf(subject)))
  ).then(Exit.isSuccess);

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  db = DrizzleService.make(testDb);
  const gone = toDate("2026-12-01T00:00:00Z");
  await testDb.insert(schema.users).values([
    ...PERSONS.map((p) => ({
      id: idOf(p),
      name: `az-${p}`,
      displayName: p,
      kind: "person" as const,
      isAdmin: PEOPLE[p].isAdmin,
    })),
    {
      id: idOf("gone"),
      name: "az-gone",
      displayName: "gone",
      kind: "person" as const,
      deactivatedAt: gone,
    },
  ]);
  await testDb.insert(schema.users).values([
    ...[...PERSONS, "gone"].map((p) => ({
      id: idOf(`${p}/bot`),
      name: `az-${p}/bot`,
      displayName: `${p}'s bot`,
      kind: "agent" as const,
      ownerId: idOf(p),
    })),
    {
      id: idOf("admin/gone-bot"),
      name: "az-admin/gone-bot",
      displayName: "gone bot",
      kind: "agent" as const,
      ownerId: idOf("admin"),
      deactivatedAt: gone,
    },
  ]);
  await testDb.insert(schema.courses).values([
    { id: COURSE, name: "Course" },
    { id: OTHER_COURSE, name: "Other" },
    { id: AGENTS_MERGE_COURSE, name: "Agents merge", agentsMayMerge: true },
  ]);
  await testDb.insert(schema.courseMembers).values(
    [COURSE, AGENTS_MERGE_COURSE].flatMap((courseId) =>
      PERSONS.flatMap((p) => {
        const member = PEOPLE[p].member;
        return member === null
          ? []
          : [
              {
                courseId,
                userId: idOf(p),
                grantedById: idOf("admin"),
                ...member,
              },
            ];
      })
    )
  );
});

describe("authorize", () => {
  it.each(ACTIONS.map((action) => [action]))(
    "decides %s for every User on a Course",
    async (action) => {
      const decisions = Object.fromEntries(
        await Promise.all(
          ALL.map(
            async (subject) =>
              [
                subject,
                await allowed(subject, authorize(db, action, COURSE)),
              ] as const
          )
        )
      );
      const expected = Object.fromEntries(
        ALL.map((subject) => [subject, ALLOWED[action].includes(subject)])
      );
      expect(decisions).toEqual(expected);
    }
  );

  it.each([
    ["change-request.merge", withAgents(MERGERS)],
    ["publish", withAgents(PUBLISHERS)],
  ] as const)(
    "decides %s on a Course whose Agents may merge: an Agent acts with its owner's Right",
    async (action, expectedAllowed) => {
      const decisions = Object.fromEntries(
        await Promise.all(
          ALL.map(
            async (subject) =>
              [
                subject,
                await allowed(
                  subject,
                  authorize(db, action, AGENTS_MERGE_COURSE)
                ),
              ] as const
          )
        )
      );
      expect(decisions).toEqual(
        Object.fromEntries(
          ALL.map((subject) => [subject, expectedAllowed.includes(subject)])
        )
      );
    }
  );

  it("refuses a Member on a Course they are not a Member of", async () => {
    expect(
      await allowed("both", authorize(db, "draft.edit", OTHER_COURSE))
    ).toBe(false);
    expect(
      await allowed("both", authorize(db, "course.read", OTHER_COURSE))
    ).toBe(false);
    expect(
      await allowed("admin", authorize(db, "draft.edit", OTHER_COURSE))
    ).toBe(true);
  });

  it("keeps work outside any Course to Admins", async () => {
    expect(await allowed("both", authorize(db, "draft.edit", null))).toBe(
      false
    );
    expect(await allowed("both/bot", authorize(db, "draft.edit", null))).toBe(
      false
    );
    expect(await allowed("admin/bot", authorize(db, "draft.edit", null))).toBe(
      true
    );
  });

  it("at a route, lets through any Member, leaving the Right to the Course check", async () => {
    expect(
      await allowed("member/bot", authorizeOnAnyCourse(db, "draft.edit"))
    ).toBe(true);
    expect(await allowed("member", authorizeOnAnyCourse(db, "publish"))).toBe(
      true
    );
    expect(
      await allowed(
        "member/bot",
        authorizeOnAnyCourse(db, "change-request.merge")
      )
    ).toBe(true);
    expect(
      await allowed("outsider", authorizeOnAnyCourse(db, "draft.edit"))
    ).toBe(false);
    expect(
      await allowed("outsider", authorizeOnAnyCourse(db, "course.read"))
    ).toBe(false);
    expect(
      await allowed("member", authorizeOnAnyCourse(db, "members.manage"))
    ).toBe(false);
    expect(await allowed("gone/bot", authorizeOnAnyCourse(db, "self"))).toBe(
      false
    );
  });

  it("reads all Courses as an Admin, otherwise only the Member's own", async () => {
    const readable = async (subject: Subject) => {
      const ids = await Effect.runPromise(
        readableCourseIds(db).pipe(
          Effect.provideService(ActingUser, userOf(subject))
        )
      );
      return ids === "all" ? ids : [...ids].sort();
    };
    const expected = (subject: Subject) =>
      subject === "admin" || subject === "admin/bot"
        ? "all"
        : ALLOWED["course.read"].includes(subject)
          ? [COURSE, AGENTS_MERGE_COURSE].sort()
          : [];
    for (const subject of ALL) {
      expect({ subject, readable: await readable(subject) }).toEqual({
        subject,
        readable: expected(subject),
      });
    }
  });

  it("names the action, the Course and the User when it refuses", async () => {
    const error = await Effect.runPromise(
      authorize(db, "publish", COURSE).pipe(
        Effect.flip,
        Effect.provideService(ActingUser, userOf("merger"))
      )
    );
    expect(error).toMatchObject({
      _tag: "NotAllowedError",
      action: "publish",
      courseId: COURSE,
      user: "merger",
      message: `merger is not allowed to publish on Course ${COURSE}`,
    });
  });
});

describe("authorizeBranch", () => {
  const BRANCH = {
    id: "branch_authorize",
    courseId: COURSE,
    name: "ada-work",
    ownerId: idOf("member"),
  };
  const OWNERS: Subject[] = withAgents(["admin", "member"]);
  const EDITORS: Subject[] = [...OWNERS, ...withAgents(["publisher"])];

  beforeAll(async () => {
    await testDb.insert(schema.branches).values(BRANCH);
    await testDb.insert(schema.branchEditors).values({
      branchId: BRANCH.id,
      userId: idOf("publisher"),
      addedById: idOf("member"),
    });
  });

  it.each([
    ["branch.edit", EDITORS],
    ["branch.delete", OWNERS],
    ["branch.rename", OWNERS],
    ["branch.editor.manage", OWNERS],
  ] as const)(
    "decides %s: its owner, Admins, and for edits its Branch Editors",
    async (action, expectedAllowed) => {
      const decisions = Object.fromEntries(
        await Promise.all(
          ALL.map(
            async (subject) =>
              [
                subject,
                await allowed(subject, authorizeBranch(db, action, BRANCH)),
              ] as const
          )
        )
      );
      expect(decisions).toEqual(
        Object.fromEntries(
          ALL.map((subject) => [subject, expectedAllowed.includes(subject)])
        )
      );
    }
  );
});
