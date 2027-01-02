import type { LessonMove } from "@/packages/lesson-reorder";
import {
  computePlanningFlags,
  planningFlagsInputOf,
} from "@/packages/planning-diagram/flags";
import {
  createInMemoryPlanningStore,
  type PlanningState,
} from "@/packages/planning-diagram/store";
import {
  ORDER_VIOLATION_KINDS,
  ORDER_VIOLATION_STYLES,
  type OrderViolationKind,
} from "./canvas-flags";

export interface OrderFlag {
  kind: OrderViolationKind;
  goalId: string;
  prerequisiteId: string;
}

export interface OrderFlagDelta {
  added: OrderFlag[];
  cleared: OrderFlag[];
}

export const NO_ORDER_FLAG_CHANGE: OrderFlagDelta = { added: [], cleared: [] };

const orderFlags = (state: PlanningState): OrderFlag[] =>
  computePlanningFlags(planningFlagsInputOf(state)).flatMap((flag) =>
    flag.kind === "order-violation"
      ? [
          {
            kind: flag.kind,
            goalId: flag.goalId,
            prerequisiteId: flag.prerequisiteId,
          },
        ]
      : []
  );

const keyOf = (flag: OrderFlag) =>
  `${flag.kind}:${flag.goalId}<${flag.prerequisiteId}`;

export function orderFlagDelta(
  before: PlanningState,
  after: PlanningState
): OrderFlagDelta {
  const was = orderFlags(before);
  const now = orderFlags(after);
  const wasKeys = new Set(was.map(keyOf));
  const nowKeys = new Set(now.map(keyOf));
  return {
    added: now.filter((f) => !wasKeys.has(keyOf(f))),
    cleared: was.filter((f) => !nowKeys.has(keyOf(f))),
  };
}

export interface LessonMoveWrites {
  reorderLessons(sectionId: string, lessonIds: readonly string[]): unknown;
  moveLessonToSection(
    lessonId: string,
    sectionId: string,
    beforeLessonId?: string | null
  ): unknown;
}

export function applyLessonMove(store: LessonMoveWrites, move: LessonMove) {
  if (move.kind === "reorder") {
    store.reorderLessons(move.sectionId, move.lessonIds);
    return;
  }
  for (const lessonId of move.lessonIds) {
    store.moveLessonToSection(
      lessonId,
      move.targetSectionId,
      move.beforeLessonId
    );
  }
}

export function stateAfterLessonMove(
  state: PlanningState,
  move: LessonMove
): PlanningState {
  const scratch = createInMemoryPlanningStore(state, {
    newId: () => {
      throw new Error("a Lesson move makes nothing new");
    },
  });
  applyLessonMove(scratch, move);
  return scratch.getState();
}

export function orderFlagChange(delta: OrderFlagDelta): string {
  const parts = ORDER_VIOLATION_KINDS.flatMap((kind) => {
    const { label } = ORDER_VIOLATION_STYLES[kind];
    const count = (sign: string, flags: OrderFlag[]) => {
      const n = flags.filter((f) => f.kind === kind).length;
      return n === 0 ? [] : [`${sign}${n} ${label}${n === 1 ? "" : "s"}`];
    };
    return [...count("+", delta.added), ...count("-", delta.cleared)];
  });
  return parts.length === 0 ? "no flag change" : parts.join(", ");
}

export interface GoalOrderFlagPreview {
  readonly added: readonly OrderViolationKind[];
  readonly cleared: readonly OrderViolationKind[];
}

export interface OrderFlagPreview {
  delta: OrderFlagDelta;
  goals: ReadonlyMap<string, GoalOrderFlagPreview>;
}

export function previewOrderFlags(
  state: PlanningState,
  move: LessonMove
): OrderFlagPreview {
  const after = stateAfterLessonMove(state, move);
  const delta = orderFlagDelta(state, after);
  const stays = new Set(orderFlags(after).map((f) => `${f.kind}:${f.goalId}`));
  const goals = new Map<
    string,
    { added: OrderViolationKind[]; cleared: OrderViolationKind[] }
  >();
  const of = (goalId: string) => {
    const found = goals.get(goalId) ?? { added: [], cleared: [] };
    goals.set(goalId, found);
    return found;
  };
  for (const flag of delta.added) {
    const goal = of(flag.goalId);
    if (!goal.added.includes(flag.kind)) goal.added.push(flag.kind);
  }
  for (const flag of delta.cleared) {
    if (stays.has(`${flag.kind}:${flag.goalId}`)) continue;
    const goal = of(flag.goalId);
    if (!goal.cleared.includes(flag.kind)) goal.cleared.push(flag.kind);
  }
  return { delta, goals };
}
