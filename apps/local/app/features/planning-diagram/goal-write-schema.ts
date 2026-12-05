import { Schema } from "effect";
import type { GoalWrite } from "@/packages/planning-diagram/database-store";

const Goal = Schema.Struct({
  id: Schema.String,
  sectionId: Schema.String,
  title: Schema.String,
  priority: Schema.Number,
});

export const GoalWriteSchema: Schema.Schema<GoalWrite> = Schema.Union(
  Schema.Struct({ type: Schema.Literal("create"), goal: Goal }),
  Schema.Struct({
    type: Schema.Literal("rename"),
    goalId: Schema.String,
    title: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("move"),
    goalId: Schema.String,
    sectionId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("set-priority"),
    goalId: Schema.String,
    priority: Schema.Number,
  }),
  Schema.Struct({ type: Schema.Literal("delete"), goalId: Schema.String }),
  Schema.Struct({ type: Schema.Literal("restore"), goal: Goal })
);
