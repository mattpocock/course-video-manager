import type { Placement } from "@cvm/core/lib/planning-placements";
import type { PlanningGeometry } from "@/packages/planning-diagram/flags";

interface Row {
  id: string;
  lineageId: string;
}

export function planningGeometryFromPlacements(
  placements: readonly Placement[],
  draft: {
    goals: readonly (Row & { lessonId: string | null })[];
    lessons: readonly Row[];
  }
): PlanningGeometry {
  const spot = (kind: "goal" | "lesson", lineageId: string) => {
    const found = placements.find(
      (p) => p.kind === kind && p.lineageId === lineageId
    );
    return found && found.kind !== "section" && found.kind !== "bend"
      ? found
      : undefined;
  };
  const lessonBoxes = new Map(
    draft.lessons.flatMap((lesson) => {
      const box = spot("lesson", lesson.lineageId);
      return box ? [[lesson.id, box] as const] : [];
    })
  );
  return {
    lessons: [...lessonBoxes].map(([lessonId, { x, y, w, h }]) => ({
      lessonId,
      box: { x, y, w, h },
    })),
    goals: draft.goals.flatMap((goal) => {
      const box = spot("goal", goal.lineageId);
      if (!box) return [];
      const lesson =
        goal.lessonId === null ? undefined : lessonBoxes.get(goal.lessonId);
      const x = (lesson?.x ?? 0) + box.x;
      const y = (lesson?.y ?? 0) + box.y;
      return [
        { goalId: goal.id, center: { x: x + box.w / 2, y: y + box.h / 2 } },
      ];
    }),
  };
}
