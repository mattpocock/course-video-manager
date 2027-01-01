import type { TLBaseShape, TLShape } from "tldraw";

import { LESSON_SHAPE_TYPE } from "@cvm/core/lib/planning-notes-and-drawings";

export { LESSON_SHAPE_TYPE };

export const LESSON_BOX_WIDTH = 560;
export const LESSON_BOX_HEIGHT = 320;

export const lessonVideosHeight = (videoCount: number) => 40 + 22 * videoCount;

export interface LessonShapeProps {
  lessonId: string;
  seenTitle: string;
  sectionId: string;
  w: number;
  h: number;
}

declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    "cvm-lesson": LessonShapeProps;
  }
}

export type LessonShape = TLBaseShape<"cvm-lesson", LessonShapeProps>;

export const isLessonShape = (
  shape: TLShape | undefined
): shape is LessonShape => shape?.type === LESSON_SHAPE_TYPE;
