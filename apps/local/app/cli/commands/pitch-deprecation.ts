import { note } from "@/cli/helpers";

const PITCH_DEPRECATION_WARNING =
  "warning: Pitches are deprecated (ADR 0064, mattpocock/personal-wiki#1045). Plan a Course on the Planning " +
  "Diagram, and a Video's moments as its Animatic ('cvm clip-mockup'). " +
  "Pitch writes still work for now.";

export const warnPitchDeprecated = note(PITCH_DEPRECATION_WARNING);
