import { Schema } from "effect";
import { SECTION_COLOUR_NAMES } from "@cvm/core/lib/diagram-layout";
import type {
  DependencyWrite,
  GoalWrite,
} from "@/packages/planning-diagram/database-store";

const Goal = Schema.Struct({
  id: Schema.String,
  lessonId: Schema.NullOr(Schema.String),
  sectionId: Schema.NullOr(Schema.String),
  title: Schema.String,
  description: Schema.optional(Schema.String),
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
    type: Schema.Literal("set-priority"),
    goalId: Schema.String,
    priority: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("set-description"),
    goalId: Schema.String,
    description: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("delete"), goalId: Schema.String }),
  Schema.Struct({ type: Schema.Literal("restore"), goal: Goal }),
  Schema.Struct({
    type: Schema.Literal("set-lesson"),
    goalId: Schema.String,
    lessonId: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("swap"),
    goalId: Schema.String,
    otherGoalId: Schema.String,
  })
);

export const DependencyWriteSchema: Schema.Schema<DependencyWrite> =
  Schema.Struct({
    type: Schema.Literal("add-dependency", "remove-dependency"),
    dependency: Schema.Struct({
      prerequisiteId: Schema.String,
      dependentId: Schema.String,
    }),
  });

const PlanningDocument = Schema.Struct({
  store: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
  schema: Schema.Unknown,
});

const Rev = Schema.Int.pipe(Schema.nonNegative());

export const PlanningDocumentSaveSchema = Schema.Struct({
  document: PlanningDocument,
  rev: Rev,
});

const Dependency = Schema.Struct({
  prerequisiteId: Schema.String,
  dependentId: Schema.String,
});

export const LegacyImportSchema = Schema.Struct({
  add: Schema.mutable(Schema.Array(Dependency)),
  remove: Schema.mutable(Schema.Array(Dependency)),
  document: Schema.NullOr(PlanningDocument),
  rev: Rev,
});

const BoxKind = Schema.Literal("goal", "lesson");
const Finite = Schema.Number.pipe(Schema.finite());
const Size = Finite.pipe(Schema.positive());

export const LayoutWriteSchema = Schema.Union(
  Schema.Struct({
    type: Schema.Literal("place"),
    kind: BoxKind,
    id: Schema.String,
    spot: Schema.Struct({ x: Finite, y: Finite, w: Size, h: Size }),
  }),
  Schema.Struct({
    type: Schema.Literal("remove"),
    kind: BoxKind,
    id: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("colour"),
    sectionId: Schema.String,
    colour: Schema.Literal(...SECTION_COLOUR_NAMES),
  }),
  Schema.Struct({
    type: Schema.Literal("bend"),
    prerequisiteId: Schema.String,
    dependentId: Schema.String,
    look: Schema.NullOr(
      Schema.Struct({
        kind: Schema.Literal("arc", "elbow"),
        bend: Finite,
        elbowMidPoint: Finite,
      })
    ),
  })
);
