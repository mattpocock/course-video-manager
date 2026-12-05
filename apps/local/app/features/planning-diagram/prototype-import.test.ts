import { describe, expect, it } from "vitest";
import {
  diffPrototypeImport,
  readPrototypeData,
  type PrototypeDatabase,
} from "./prototype-import";
import SHARED_STORE from "./prototype-fixtures/shared-store.json?raw";
import PLAIN_STORE from "./prototype-fixtures/plain-store.json?raw";
import CANVAS from "./prototype-fixtures/canvas.json?raw";

const A = "5e0f9a8b-2222-4ccc-9ddd-00000000000a";
const B = "5e0f9a8b-2222-4ccc-9ddd-00000000000b";
const C = "5e0f9a8b-2222-4ccc-9ddd-00000000000c";
const D = "5e0f9a8b-2222-4ccc-9ddd-00000000000d";
const E = "5e0f9a8b-2222-4ccc-9ddd-00000000000e";

const parsedCanvas: unknown = JSON.parse(CANVAS);

const goals = [
  { id: A, title: "Read a synthetic annotation" },
  { id: B, title: "Write a synthetic generic" },
  { id: C, title: "Infer a synthetic return" },
  { id: E, title: "Match a synthetic template" },
];

const database = (
  overrides: Partial<PrototypeDatabase> = {}
): PrototypeDatabase => ({
  goals,
  dependencies: [],
  layoutSaved: false,
  ...overrides,
});

const browser = (raw: { store?: string; canvas?: string }) => {
  const data = readPrototypeData({
    store: raw.store ?? null,
    canvas: raw.canvas ?? null,
  });
  if (!data) throw new Error("no prototype data read");
  return data;
};

describe("diffPrototypeImport, on the localStorage the prototype's own code wrote at 9ae65779 (and ac667e7d for the bare store)", () => {
  it("adds, by title, the dependencies the browser has that the database lacks", () => {
    const diff = diffPrototypeImport(
      browser({ store: SHARED_STORE }),
      database({ dependencies: [{ prerequisiteId: A, dependentId: B }] })
    );

    expect(diff.added).toEqual([
      {
        prerequisite: "Write a synthetic generic",
        dependent: "Infer a synthetic return",
      },
    ]);
    expect(diff.request.add).toEqual([{ prerequisiteId: B, dependentId: C }]);
  });

  it("removes, by title, the dependencies the database has that the browser lacks", () => {
    const diff = diffPrototypeImport(
      browser({ store: SHARED_STORE }),
      database({
        dependencies: [
          { prerequisiteId: A, dependentId: B },
          { prerequisiteId: C, dependentId: E },
        ],
      })
    );

    expect(diff.removed).toEqual([
      {
        prerequisite: "Infer a synthetic return",
        dependent: "Match a synthetic template",
      },
    ]);
    expect(diff.request.remove).toEqual([
      { prerequisiteId: C, dependentId: E },
    ]);
  });

  it("skips, by the browser's titles, dependencies naming a goal the database no longer has", () => {
    const diff = diffPrototypeImport(
      browser({ store: SHARED_STORE }),
      database()
    );

    expect(diff.skipped).toEqual([
      {
        prerequisite: "Infer a synthetic return",
        dependent: "A prototype-only synthetic goal",
      },
      {
        prerequisite: "Narrow a synthetic union",
        dependent: "Read a synthetic annotation",
      },
    ]);
    expect(diff.request.add).toEqual([
      { prerequisiteId: A, dependentId: B },
      { prerequisiteId: B, dependentId: C },
    ]);
  });

  it("adds a deleted goal's dependency when the database has the goal again", () => {
    const diff = diffPrototypeImport(
      browser({ store: SHARED_STORE }),
      database({ goals: [...goals, { id: D, title: "Narrow a union" }] })
    );

    expect(diff.request.add).toContainEqual({
      prerequisiteId: D,
      dependentId: A,
    });
    expect(diff.added).toContainEqual({
      prerequisite: "Narrow a union",
      dependent: "Read a synthetic annotation",
    });
  });

  it("reads the first prototype's bare store", () => {
    const diff = diffPrototypeImport(
      browser({ store: PLAIN_STORE }),
      database({ dependencies: [{ prerequisiteId: C, dependentId: E }] })
    );

    expect(diff.request.add).toEqual([
      { prerequisiteId: A, dependentId: B },
      { prerequisiteId: B, dependentId: C },
    ]);
    expect(diff.request.remove).toEqual([
      { prerequisiteId: C, dependentId: E },
    ]);
    expect(diff.skipped).toEqual([]);
  });

  it("brings the browser's layout where the database has none", () => {
    const diff = diffPrototypeImport(
      browser({ store: SHARED_STORE, canvas: CANVAS }),
      database()
    );

    expect(diff.layout).toBe("new");
    expect(diff.request.document).toEqual(parsedCanvas);
  });

  it("says the browser's layout replaces the one the database has", () => {
    const diff = diffPrototypeImport(
      browser({ store: SHARED_STORE, canvas: CANVAS }),
      database({ layoutSaved: true })
    );

    expect(diff.layout).toBe("replaces");
  });

  it("brings no layout when the browser has none", () => {
    const diff = diffPrototypeImport(
      browser({ store: SHARED_STORE }),
      database({ layoutSaved: true })
    );

    expect(diff.layout).toBe("none");
    expect(diff.request.document).toBeNull();
  });

  it("changes no dependencies when the browser has only a layout", () => {
    const diff = diffPrototypeImport(
      browser({ canvas: CANVAS }),
      database({ dependencies: [{ prerequisiteId: A, dependentId: B }] })
    );

    expect(diff.request).toEqual({
      add: [],
      remove: [],
      document: parsedCanvas,
    });
  });
});

describe("readPrototypeData", () => {
  it("finds nothing when the browser holds no prototype data", () => {
    expect(readPrototypeData({ store: null, canvas: null })).toBeNull();
  });

  it("finds nothing in data it can't read", () => {
    expect(
      readPrototypeData({ store: "{not json", canvas: '{"store":1}' })
    ).toBeNull();
  });
});
