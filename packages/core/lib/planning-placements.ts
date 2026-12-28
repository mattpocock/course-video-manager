import type { ArrowLook, PlacementKind } from "../db/schema.js";

export type { ArrowLook, PlacementKind };

export type LineageKind = Exclude<PlacementKind, "bend">;

export type BoxKind = Exclude<LineageKind, "section">;

export const STRAIGHT_ARROW: ArrowLook = {
  kind: "arc",
  bend: 0,
  elbowMidPoint: 0.5,
};

export const isStraightArrow = (look: ArrowLook) =>
  look.kind === STRAIGHT_ARROW.kind &&
  look.bend === STRAIGHT_ARROW.bend &&
  look.elbowMidPoint === STRAIGHT_ARROW.elbowMidPoint;

export const PLACEMENT_KINDS = [
  "goal",
  "lesson",
  "section",
] as const satisfies readonly LineageKind[];

export const DEFAULT_BOX_SIZE: Record<BoxKind, { w: number; h: number }> = {
  goal: { w: 260, h: 112 },
  lesson: { w: 560, h: 320 },
};

export const SECTION_COLOUR_NAMES = [
  "blue",
  "violet",
  "green",
  "orange",
  "pink",
  "teal",
  "yellow",
  "sky",
  "lime",
  "slate",
] as const;

export type SectionColourName = (typeof SECTION_COLOUR_NAMES)[number];

export const isSectionColourName = (
  value: unknown
): value is SectionColourName =>
  typeof value === "string" &&
  SECTION_COLOUR_NAMES.some((name) => name === value);

export interface BoxGeometry {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Placement =
  | ({ kind: BoxKind; lineageId: string; updatedAt: Date } & BoxGeometry)
  | {
      kind: "section";
      lineageId: string;
      colour: SectionColourName | null;
      updatedAt: Date;
    }
  | {
      kind: "bend";
      lineageId: string;
      dependentLineageId: string;
      look: ArrowLook;
      updatedAt: Date;
    };
