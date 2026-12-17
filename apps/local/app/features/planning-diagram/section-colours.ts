import {
  SECTION_COLOUR_NAMES,
  type SectionColourName,
} from "@cvm/core/lib/planning-placements";

export { SECTION_COLOUR_NAMES, type SectionColourName };

export const SECTION_COLOURS: Record<SectionColourName, string> = {
  blue: "#60a5fa",
  violet: "#a78bfa",
  green: "#4ade80",
  orange: "#fb923c",
  pink: "#f472b6",
  teal: "#2dd4bf",
  yellow: "#facc15",
  sky: "#38bdf8",
  lime: "#a3e635",
  slate: "#94a3b8",
};

export const NO_LESSON_COLOUR = "#71717a";

export const colourHex = (name: SectionColourName | null) =>
  name === null ? NO_LESSON_COLOUR : SECTION_COLOURS[name];

export function sectionColourName(
  mapping: Record<string, SectionColourName>,
  sectionIds: readonly string[],
  sectionId: string
): SectionColourName {
  const chosen = mapping[sectionId];
  if (chosen) return chosen;
  const index = Math.max(sectionIds.indexOf(sectionId), 0);
  return SECTION_COLOUR_NAMES[index % SECTION_COLOUR_NAMES.length] ?? "slate";
}
