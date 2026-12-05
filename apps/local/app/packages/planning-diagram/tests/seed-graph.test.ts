import { describe, expect, it } from "vitest";
import { parseDependencyGraph } from "@/packages/planning-diagram/seed-graph";

describe("parseDependencyGraph", () => {
  it("reads each goal's prerequisites as dependencies", () => {
    const json = JSON.stringify({
      order: ["a", "b", "c"],
      edges: { b: ["a"], c: ["a", "b"] },
    });

    expect(parseDependencyGraph(json)).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
      { prerequisiteId: "a", dependentId: "c" },
      { prerequisiteId: "b", dependentId: "c" },
    ]);
  });

  it("gives no dependencies for a file that isn't a graph", () => {
    expect(parseDependencyGraph("not json")).toEqual([]);
    expect(parseDependencyGraph(JSON.stringify({ edges: { b: "a" } }))).toEqual(
      []
    );
  });
});
