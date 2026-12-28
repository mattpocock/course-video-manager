import { useRef, useState } from "react";
import { useValue } from "tldraw";
import { GripVertical } from "lucide-react";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { EntityMenuContent } from "@/features/action-menu/action-menu";
import { STANDARD_ACTIONS } from "@/features/action-menu/standard-actions";
import type { PlanningGoal } from "@/packages/planning-diagram/store";
import { usePlanningCourseId } from "./planning-context";
import type { PlanningRuntime } from "./planning-runtime";
import { PriorityBadge } from "./priority-badge";
import { OrderFlagPills } from "./order-flag-pills";
import { GoalDescriptionInput } from "./goal-description-input";

export const GOAL_DRAG_TYPE = "application/x-cvm-learning-goal";

export function TrayGoals({
  runtime,
  goals,
}: {
  runtime: PlanningRuntime;
  goals: readonly PlanningGoal[];
}) {
  const [describingGoalId, setDescribingGoalId] = useState<string | null>(null);
  const describingFromMenu = useRef(false);
  const courseId = usePlanningCourseId();
  return goals.map((goal) => (
    <div key={goal.id} className="space-y-1">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(GOAL_DRAG_TYPE, goal.id);
              e.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => runtime.placeGoal(goal.id)}
            title="Click to place in view, or drag onto the canvas"
            className="group flex w-full cursor-grab items-start gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-left text-[13px] leading-snug text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800 active:cursor-grabbing"
          >
            <GripVertical className="mt-0.5 size-3.5 shrink-0 text-zinc-600 group-hover:text-zinc-400" />
            <span className="min-w-0 flex-1 break-words">
              {goal.title || "Untitled goal"}
            </span>
            <PriorityBadge priority={goal.priority} />
            <TrayGoalAddedFlags runtime={runtime} goalId={goal.id} />
          </button>
        </ContextMenuTrigger>
        <EntityMenuContent
          menu="context"
          entity={
            courseId ? { type: "learning-goal", id: goal.id, courseId } : null
          }
          onCloseAutoFocus={(e) => {
            if (!describingFromMenu.current) return;
            describingFromMenu.current = false;
            e.preventDefault();
          }}
          groups={{
            edit: [
              {
                ...STANDARD_ACTIONS.edit,
                label: "Edit Description",
                onSelect: () => {
                  describingFromMenu.current = true;
                  setDescribingGoalId(goal.id);
                },
              },
            ],
            danger: [
              {
                ...STANDARD_ACTIONS.delete,
                label: "Delete",
                onSelect: () => runtime.requestUnplacedDeletion([goal.id]),
              },
            ],
          }}
        />
      </ContextMenu>
      {describingGoalId === goal.id && (
        <GoalDescriptionInput
          description={goal.description ?? ""}
          onSave={(value) => runtime.setDescription(goal.id, value)}
          onDone={() => setDescribingGoalId(null)}
        />
      )}
    </div>
  ));
}

function TrayGoalAddedFlags({
  runtime,
  goalId,
}: {
  runtime: PlanningRuntime;
  goalId: string;
}) {
  const added = useValue(
    "planning-diagram: tray goal added flags",
    () => runtime.orderFlagPreview.get()?.goals.get(goalId)?.added ?? NONE,
    [runtime, goalId]
  );
  return added.length === 0 ? null : (
    <OrderFlagPills kinds={[]} preview={{ added, cleared: [] }} />
  );
}

const NONE: readonly never[] = [];
