import { createContext, useContext } from "react";
import type { PlanningRuntime } from "./planning-runtime";

const PlanningRuntimeContext = createContext<PlanningRuntime | null>(null);

export const PlanningRuntimeProvider = PlanningRuntimeContext.Provider;

export function usePlanningRuntime(): PlanningRuntime | null {
  return useContext(PlanningRuntimeContext);
}
