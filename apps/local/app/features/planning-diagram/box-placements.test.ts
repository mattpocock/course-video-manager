import { describe, expect, it } from "vitest";
import type { PlanningState } from "@/packages/planning-diagram/store";
import { boxShapeId, rekeyBoxes } from "./box-placements";

const record = (id: string, fields: Record<string, unknown>) => ({
  [id]: { id, ...fields },
});

const box = (id: string, type: string, props: Record<string, unknown>) =>
  record(id, {
    typeName: "shape",
    type,
    parentId: "page:page",
    x: 0,
    y: 0,
    props,
  });

const doc = (...records: Record<string, unknown>[]) => ({
  store: records.reduce<Record<string, unknown>>(
    (store, next) => ({ ...store, ...next }),
    {
      ...record("page:page", { typeName: "page", name: "Page 1" }),
      ...record("instance_page_state:page:page", {
        typeName: "instance_page_state",
        pageId: "page:page",
      }),
    }
  ),
  schema: { schemaVersion: 2, sequences: {} },
});

const state: PlanningState = {
  sections: [{ id: "s", lineageId: "s-lineage", title: "Synthetic Section" }],
  lessons: [
    {
      id: "l",
      lineageId: "l-lineage",
      sectionId: "s",
      title: "Synthetic Lesson",
    },
  ],
  goals: [
    {
      id: "g",
      lineageId: "g-lineage",
      lessonId: "l",
      sectionId: "s",
      title: "Read a synthetic annotation",
      priority: 2,
    },
  ],
  dependencies: [],
};

describe("rekeyBoxes", () => {
  it("names each box by its kind and Lineage, and arrows bound to it follow", () => {
    const rekeyed = rekeyBoxes(
      doc(
        box("shape:old-goal", "cvm-learning-goal", { goalId: "g" }),
        box("shape:old-lesson", "cvm-lesson", { lessonId: "l" }),
        box("shape:arrow", "arrow", {}),
        record("binding:start", {
          typeName: "binding",
          fromId: "shape:arrow",
          toId: "shape:old-goal",
        })
      ),
      state
    );

    const goalId = boxShapeId("goal", "g-lineage");
    expect(Object.keys(rekeyed.store).sort()).toEqual(
      [
        "binding:start",
        "instance_page_state:page:page",
        "page:page",
        "shape:arrow",
        goalId,
        boxShapeId("lesson", "l-lineage"),
      ].sort()
    );
    expect(rekeyed.store[goalId]).toMatchObject({ id: goalId });
    expect(rekeyed.store["binding:start"]).toMatchObject({
      fromId: "shape:arrow",
      toId: goalId,
    });
    expect(rekeyed.store["page:page"]).toEqual({
      id: "page:page",
      typeName: "page",
      name: "Page 1",
    });
  });

  it("leaves out a box whose row isn't shown, a second box of one Lineage, and arrows bound to them", () => {
    const rekeyed = rekeyBoxes(
      doc(
        box("shape:first", "cvm-learning-goal", { goalId: "g" }),
        box("shape:second", "cvm-learning-goal", { goalId: "g" }),
        box("shape:gone", "cvm-learning-goal", { goalId: "archived" }),
        record("binding:to-gone", {
          typeName: "binding",
          fromId: "shape:arrow",
          toId: "shape:gone",
        })
      ),
      state
    );

    expect(Object.keys(rekeyed.store).sort()).toEqual(
      [
        "instance_page_state:page:page",
        "page:page",
        boxShapeId("goal", "g-lineage"),
      ].sort()
    );
  });

  it("puts the goal boxes of a Lesson box it leaves out on the page, where they were drawn", () => {
    const rekeyed = rekeyBoxes(
      doc(
        record("shape:elsewhere", {
          typeName: "shape",
          type: "cvm-lesson",
          parentId: "page:page",
          x: 1000,
          y: 500,
          props: { lessonId: "lesson-on-another-branch" },
        }),
        record("shape:child", {
          typeName: "shape",
          type: "cvm-learning-goal",
          parentId: "shape:elsewhere",
          x: 40,
          y: 80,
          props: { goalId: "g" },
        })
      ),
      state
    );

    const goalId = boxShapeId("goal", "g-lineage");
    expect(rekeyed.store["shape:elsewhere"]).toBeUndefined();
    expect(rekeyed.store[goalId]).toMatchObject({
      parentId: "page:page",
      x: 1040,
      y: 580,
    });
  });

  it("keeps a goal box inside a Lesson box it keeps, renaming the parent", () => {
    const rekeyed = rekeyBoxes(
      doc(
        box("shape:old-lesson", "cvm-lesson", { lessonId: "l" }),
        record("shape:child", {
          typeName: "shape",
          type: "cvm-learning-goal",
          parentId: "shape:old-lesson",
          x: 40,
          y: 80,
          props: { goalId: "g" },
        })
      ),
      state
    );

    expect(rekeyed.store[boxShapeId("goal", "g-lineage")]).toMatchObject({
      parentId: boxShapeId("lesson", "l-lineage"),
      x: 40,
      y: 80,
    });
  });
});
