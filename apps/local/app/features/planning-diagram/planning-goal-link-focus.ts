import { useValue, type Editor } from "tldraw";
import { useDeepLinkFocus } from "@/features/entity-links/use-deep-link-focus";
import { goalBoxes } from "./canvas-facts";
import type { PlanningRuntime } from "./planning-runtime";

export function usePlanningGoalLinkFocus(
  runtime: PlanningRuntime | null,
  editor: () => Editor | null
) {
  const goalIds = useValue(
    "planning-diagram: goals a link can focus",
    () => runtime?.state.get().goals.map((g) => g.id) ?? [],
    [runtime]
  );
  useDeepLinkFocus({
    types: ["learning-goal"],
    candidates: goalIds.map((id) => ({ type: "learning-goal", id, key: id })),
    onFocus: ({ id }) => {
      const current = editor();
      if (!current) return;
      const box = goalBoxes(current).find((b) => b.props.goalId === id);
      if (!box) return;
      current.select(box.id);
      current.zoomToSelection({ animation: { duration: 200 } });
    },
  });
}
