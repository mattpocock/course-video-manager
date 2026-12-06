import { note } from "@/cli/helpers";

export const BEAT_DEPRECATION_WARNING =
  "warning: Beats are deprecated (ADR 0062). Plan Learning Goals and Lessons " +
  "on the Planning Diagram, and a Video's moments as its Animatic " +
  "('cvm clip-mockup'). Beat writes still work for now.";

export const warnBeatDeprecated = note(BEAT_DEPRECATION_WARNING);
