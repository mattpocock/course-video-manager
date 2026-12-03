import { describe, it, expect } from "vitest";
import { oneAtATime } from "./one-at-a-time";

const deferred = () => {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

describe("oneAtATime", () => {
  it("a task starts only once the one before it has settled", async () => {
    const run = oneAtATime();
    const first = deferred();
    const started: string[] = [];

    const one = run(async () => {
      started.push("one");
      await first.promise;
      return "one";
    });
    const two = run(async () => {
      started.push("two");
      return "two";
    });
    await Promise.resolve();
    expect(started).toEqual(["one"]);

    first.resolve();
    expect(await Promise.all([one, two])).toEqual(["one", "two"]);
    expect(started).toEqual(["one", "two"]);
  });

  it("a failed task rejects, and the next still runs", async () => {
    const run = oneAtATime();

    await expect(
      run(async () => {
        throw new Error("refused");
      })
    ).rejects.toThrow("refused");

    expect(await run(async () => "next")).toBe("next");
  });
});
