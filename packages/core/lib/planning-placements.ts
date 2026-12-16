import type { PlacementKind } from "../db/schema.js";

export type { PlacementKind };

export type BoxKind = Exclude<PlacementKind, "section">;

export const PLACEMENT_KINDS = ["goal", "lesson", "section"] as const;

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
    };
