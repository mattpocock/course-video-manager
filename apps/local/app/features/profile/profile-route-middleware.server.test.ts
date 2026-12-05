import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import { data } from "react-router";
import { makeProfileRouteMiddleware } from "./profile-route-middleware.server";

type Answered = ReturnType<typeof data<unknown>>;

const isDataWithResponseInit = (thrown: unknown): thrown is Answered =>
  typeof thrown === "object" &&
  thrown !== null &&
  "type" in thrown &&
  thrown.type === "DataWithResponseInit";

const run = async (
  profile: "full" | "planning",
  url: string
): Promise<{ status: number; body?: string }> => {
  const middleware = makeProfileRouteMiddleware(profile);
  try {
    const answered = await middleware(
      fromPartial({ request: new Request(url) }),
      async () => new Response("served")
    );
    return { status: answered ? answered.status : 0 };
  } catch (thrown) {
    if (!isDataWithResponseInit(thrown)) throw thrown;
    return { status: thrown.init?.status ?? 0, body: String(thrown.data) };
  }
};

describe("the profile route middleware", () => {
  it("answers 404 on the planning profile for a route outside it, naming the profile", async () => {
    const outcome = await run(
      "planning",
      "http://localhost:5173/api/videos/v1/recorder/record"
    );
    expect(outcome.status).toBe(404);
    expect(outcome.body).toMatch(/planning profile/);
  });

  it("serves a planning route on the planning profile", async () => {
    expect(
      await run("planning", "http://localhost:5173/courses/c1/planning")
    ).toEqual({ status: 200 });
  });

  it("serves everything on the full profile", async () => {
    expect(await run("full", "http://localhost:5173/videos/v1/edit")).toEqual({
      status: 200,
    });
  });
});
