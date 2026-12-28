import type { TLBaseShape, TLShape } from "tldraw";

import { LEARNING_GOAL_SHAPE_TYPE } from "@cvm/core/lib/planning-notes-and-drawings";

export { LEARNING_GOAL_SHAPE_TYPE };

export const GOAL_BOX_WIDTH = 260;
export const GOAL_BOX_HEIGHT = 112;

export interface LearningGoalShapeProps {
  goalId: string;
  seenTitle: string;
  sectionId: string;
  priority: number;
  w: number;
  h: number;
}

declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    "cvm-learning-goal": LearningGoalShapeProps;
  }
}

export type LearningGoalShape = TLBaseShape<
  "cvm-learning-goal",
  LearningGoalShapeProps
>;

export const isLearningGoalShape = (
  shape: TLShape | undefined
): shape is LearningGoalShape => shape?.type === LEARNING_GOAL_SHAPE_TYPE;
