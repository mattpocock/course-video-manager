import { Effect, Exit } from "effect";
import { beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { toDate } from "../features/time/clock.js";
import { createTestDb, type TestDb } from "../test-utils/test-db.js";
import { ActingUser, type User } from "./acting-user.js";
import { createCourseMemberOperations } from "./db-course-member-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";

let testDb: TestDb;
let ops: ReturnType<typeof createCourseMemberOperations>;

const COURSE = "course_members_page";

const person = (name: string, isAdmin = false): User => ({
  id: `user_mp_${name}`,
  name: `mp-${name}`,
  displayName: name,
  kind: "person",
  owner: null,
  isAdmin,
});

const ADMIN = person("admin", true);
const MEMBER = person("member");
const OUTSIDER = person("outsider");

const ours = (people: ReadonlyArray<{ readonly name: string }>) =>
  people.filter((p) => p.name.startsWith("mp-"));

const as = <A, E>(user: User, effect: Effect.Effect<A, E, ActingUser>) =>
  Effect.runPromiseExit(effect.pipe(Effect.provideService(ActingUser, user)));

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  ops = createCourseMemberOperations(DrizzleService.make(testDb));
  await testDb.insert(schema.users).values([
    ...[
      ADMIN,
      MEMBER,
      OUTSIDER,
      person("zed"),
      person("second-admin", true),
    ].map((u) => ({
      id: u.id,
      name: u.name,
      displayName: u.displayName,
      kind: "person" as const,
      isAdmin: u.isAdmin,
    })),
    {
      id: "user_mp_gone",
      name: "mp-gone",
      displayName: "gone",
      kind: "person" as const,
      deactivatedAt: toDate("2026-12-01T00:00:00Z"),
    },
  ]);
  await testDb.insert(schema.users).values({
    id: "user_mp_admin_bot",
    name: "mp-admin/bot",
    displayName: "bot",
    kind: "agent" as const,
    ownerId: ADMIN.id,
  });
  await testDb
    .insert(schema.courses)
    .values({ id: COURSE, name: "Course", agentsMayMerge: true });
  await testDb.insert(schema.courseMembers).values({
    courseId: COURSE,
    userId: MEMBER.id,
    canMerge: true,
    canPublish: false,
    grantedById: ADMIN.id,
  });
});

describe("membersPage", () => {
  it("gives an Admin the Members, the Admins and the Persons who could be added", async () => {
    const exit = await as(ADMIN, ops.membersPage(COURSE));
    expect(Exit.isSuccess(exit)).toBe(true);
    if (!Exit.isSuccess(exit)) return;
    const page = exit.value;
    expect(page.kind).toBe("manage");
    if (page.kind !== "manage") return;
    expect(page.course).toEqual({
      id: COURSE,
      name: "Course",
      agentsMayMerge: true,
    });
    expect(page.members.map((m) => [m.user, m.canMerge, m.canPublish])).toEqual(
      [["mp-member", true, false]]
    );
    expect(ours(page.admins)).toEqual([
      { name: "mp-admin", displayName: "admin" },
      { name: "mp-second-admin", displayName: "second-admin" },
    ]);
    expect(ours(page.addable)).toEqual([
      { name: "mp-outsider", displayName: "outsider" },
      { name: "mp-zed", displayName: "zed" },
    ]);
  });

  it("gives a Member only the Course, never who else is on it", async () => {
    const exit = await as(MEMBER, ops.membersPage(COURSE));
    expect(Exit.isSuccess(exit)).toBe(true);
    if (!Exit.isSuccess(exit)) return;
    expect(exit.value).toEqual({
      kind: "read",
      course: { id: COURSE, name: "Course", agentsMayMerge: true },
    });
  });

  it("refuses a Person who is not on the Course", async () => {
    const exit = await as(OUTSIDER, ops.membersPage(COURSE));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("NotAllowedError");
  });
});
