import { createContext, useContext } from "react";
import type { PlanningRuntime } from "./planning-runtime";

const PlanningRuntimeContext = createContext<PlanningRuntime | null>(null);

export const PlanningRuntimeProvider = PlanningRuntimeContext.Provider;

export function usePlanningRuntime(): PlanningRuntime | null {
  return useContext(PlanningRuntimeContext);
}

const PlanningCourseContext = createContext<string | null>(null);

export const PlanningCourseProvider = PlanningCourseContext.Provider;

export function usePlanningCourseId(): string | null {
  return useContext(PlanningCourseContext);
}
