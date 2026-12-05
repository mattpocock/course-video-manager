import { FileSystem } from "@effect/platform";
import { Config, Effect, Option } from "effect";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import type { PlanningDraft } from "./planning-goal-database";
import { parseDependencyGraph } from "@/packages/planning-diagram/seed-graph";
import type {
  LearningGoalDependency,
  PlanningSeed,
} from "@/packages/planning-diagram/store";

const readSeedGraph: Effect.Effect<
  LearningGoalDependency[],
  never,
  FileSystem.FileSystem
> = Effect.gen(function* () {
  const path = yield* Config.option(Config.string("PLANNING_SEED_GRAPH")).pipe(
    Effect.map(Option.filter((value) => value.trim().length > 0)),
    Effect.catchAll((error) =>
      Effect.logWarning(
        "Couldn't read the PLANNING_SEED_GRAPH setting",
        error
      ).pipe(Effect.as(Option.none<string>()))
    )
  );
  if (Option.isNone(path)) return [];
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(path.value).pipe(
    Effect.flatMap((json) => {
      const dependencies = parseDependencyGraph(json);
      return dependencies.length === 0 && json.trim().length > 0
        ? Effect.logWarning(
            "PLANNING_SEED_GRAPH has no dependencies in the expected shape"
          ).pipe(Effect.as(dependencies))
        : Effect.succeed(dependencies);
    }),
    Effect.catchAll((error) =>
      Effect.logWarning("Couldn't read PLANNING_SEED_GRAPH", error).pipe(
        Effect.as([])
      )
    )
  );
});

export const loadPlanningSeed = Effect.fn("loadPlanningSeed")(function* (
  courseId: string
) {
  const courseOps = yield* CourseOperationsService;
  const goalOps = yield* LearningGoalOperationsService;
  const course = yield* courseOps.getCourseNavigationData(courseId);
  const draftVersion = course.versions[0];
  const draftSections = draftVersion?.sections ?? [];
  const sections = draftSections.map((section) => ({
    id: section.id,
    title: section.title,
  }));
  const goalsBySection = yield* Effect.forEach(
    sections,
    (section) => goalOps.listLearningGoalsBySectionId(section.id),
    { concurrency: 4 }
  );
  const seed: PlanningSeed = {
    sections,
    goals: goalsBySection.flat().map((goal) => ({
      id: goal.id,
      sectionId: goal.sectionId,
      title: goal.title,
      priority: goal.priority,
    })),
    dependencies: yield* readSeedGraph,
  };
  const draft: PlanningDraft | null = draftVersion
    ? {
        id: draftVersion.id,
        maxSectionOrder: Math.max(0, ...draftSections.map((s) => s.order)),
      }
    : null;
  return { course: { id: course.id, name: course.name }, seed, draft };
});
