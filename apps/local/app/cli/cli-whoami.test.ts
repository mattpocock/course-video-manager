import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateApiToken } from "@cvm/core/lib/api-token.server";
import { nowMs, toDate } from "@/packages/clock";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { buildWriteLayer, makeRun } from "./cli-write-test-harness";

let testDb: TestDb;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

afterEach(async () => {
  await testDb.delete(schema.apiTokens);
  await testDb
    .delete(schema.users)
    .where(inArray(schema.users.id, ["user_ada_robot", "user_gone_robot"]));
  await testDb
    .delete(schema.users)
    .where(inArray(schema.users.id, ["user_ada", "user_gone"]));
});

const mintToken = async () => {
  const token = generateApiToken();
  await testDb.insert(schema.apiTokens).values({
    id: token.id,
    tokenHash: token.tokenHash,
    name: "a box",
    expiresAt: toDate(nowMs() + 60 * 60 * 1000),
  });
  return token;
};

describe("cvm whoami", () => {
  it("prints matt/legacy, owned by matt, for a token minted before Users", async () => {
    const run = makeRun(buildWriteLayer(testDb));

    const { stdout, stderr, exitCode } = await run(["whoami"]);

    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      id: "user_matt_legacy",
      name: "matt/legacy",
      displayName: "Legacy API Tokens",
      kind: "agent",
      owner: "matt",
      admin: false,
    });
  });

  it("prints the User a token belongs to", async () => {
    await testDb.insert(schema.users).values([
      {
        id: "user_ada",
        name: "ada",
        displayName: "Ada",
        kind: "person",
        isAdmin: false,
      },
      {
        id: "user_ada_robot",
        name: "ada/robot",
        displayName: "Ada's robot",
        kind: "agent",
        ownerId: "user_ada",
      },
    ]);
    const token = await mintToken();
    await testDb
      .update(schema.apiTokens)
      .set({ ownerId: "user_ada_robot" })
      .where(eq(schema.apiTokens.id, token.id));

    const { stdout, exitCode } = await makeRun(
      buildWriteLayer(testDb, { token: token.secret })
    )(["whoami"]);

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      name: "ada/robot",
      kind: "agent",
      owner: "ada",
      admin: false,
    });
  });

  it("refuses, as for any bad token, when the token's User is deactivated", async () => {
    await testDb.insert(schema.users).values([
      {
        id: "user_gone",
        name: "gone",
        displayName: "Gone",
        kind: "person",
        deactivatedAt: toDate("2026-12-01T00:00:00Z"),
      },
      {
        id: "user_gone_robot",
        name: "gone/robot",
        displayName: "Gone's robot",
        kind: "agent",
        ownerId: "user_gone",
      },
    ]);
    const token = await mintToken();
    await testDb
      .update(schema.apiTokens)
      .set({ ownerId: "user_gone_robot" })
      .where(eq(schema.apiTokens.id, token.id));

    const { stderr, stdout, exitCode } = await makeRun(
      buildWriteLayer(testDb, { token: token.secret })
    )(["whoami"]);

    expect(exitCode).toBe(5);
    expect(JSON.parse(stderr.trim())).toMatchObject({
      _tag: "AuthenticationError",
    });
    expect(stdout).toBe("");
  });
});
