import { describe, expect, it } from "vitest";
import {
  mergedOrderPreview,
  type PreviewNode,
} from "./change-request-preview.js";
import {
  EMPTY_TREE,
  type TreeEntity,
  type TreeEntityKind,
  type TreeSnapshot,
} from "./tree-diff.js";

const entity = (
  kind: TreeEntityKind,
  lineageId: string,
  parent: string | null,
  order: string | number | null,
  more: Partial<TreeEntity> = {}
): TreeEntity => ({
  kind,
  lineageId,
  id: `${lineageId}-row`,
  label: lineageId,
  parent,
  order,
  live: true,
  fields: { title: lineageId },
  ...more,
});

const tree = (...entities: TreeEntity[]): TreeSnapshot => ({
  entities,
  relations: [],
});

const outline = (nodes: readonly PreviewNode[], depth = 0): string[] =>
  nodes.flatMap((n) => [
    `${"  ".repeat(depth)}${n.kind} ${n.label}${n.change === null ? "" : ` (${n.change})`}`,
    ...outline(n.children, depth + 1),
  ]);

const main = tree(
  entity("section", "s1", null, "a1"),
  entity("section", "s2", null, "a2"),
  entity("lesson", "l1", "s1", "a1"),
  entity("lesson", "l2", "s1", "a2"),
  entity("video", "v1", "l1", 1),
  entity("clip", "c1", "v1", "a1"),
  entity("clip", "c2", "v1", "a2"),
  entity("learningGoal", "g1", null, null)
);

describe("the merged-order preview of a Change Request", () => {
  it("lists Sections, Lessons, Videos and Clips in order, with nothing marked when main is unchanged", () => {
    expect(outline(mergedOrderPreview(main, main))).toEqual([
      "section s1",
      "  lesson l1",
      "    video v1",
      "      clip c1",
      "      clip c2",
      "  lesson l2",
      "section s2",
    ]);
  });

  it("marks what the merge adds, moves and changes, and drops what it archives", () => {
    const merged = tree(
      entity("section", "s1", null, "a1"),
      entity("section", "s2", null, "a2", { live: false }),
      entity("section", "s3", null, "a0"),
      entity("lesson", "l1", "s1", "a3"),
      entity("lesson", "l2", "s1", "a2", { fields: { title: "renamed" } }),
      entity("lesson", "l3", "s3", "a1"),
      entity("video", "v1", "l1", 1),
      entity("video", "v3", "l3", 1),
      entity("clip", "c1", "v1", "a1"),
      entity("clip", "c2", "v1", "a2"),
      entity("clip", "c3", "v3", "a1")
    );
    expect(outline(mergedOrderPreview(main, merged))).toEqual([
      "section s3 (added)",
      "  lesson l3 (added)",
      "    video v3 (added)",
      "      clip c3 (added)",
      "section s1",
      "  lesson l2 (changed)",
      "  lesson l1 (moved)",
      "    video v1",
      "      clip c1",
      "      clip c2",
    ]);
  });

  it("previews a first merge into an empty main as all added", () => {
    expect(
      outline(
        mergedOrderPreview(
          EMPTY_TREE,
          tree(entity("section", "s1", null, "a1"))
        )
      )
    ).toEqual(["section s1 (added)"]);
  });
});
