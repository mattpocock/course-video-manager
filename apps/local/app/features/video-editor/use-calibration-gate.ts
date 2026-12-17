import { useEffect, useMemo, useReducer } from "react";
import type {
  CalibrationValidity,
  LastPassedCalibration,
} from "@/av-calibration-constants";
import {
  calibrationGateReducer,
  createInitialCalibrationGateState,
  cvmRecorderGate,
} from "./calibration-gate-reducer";
import { every, nowMs } from "@/packages/clock";

/** How often the gate looks at the clock again. */
const TICK_MS = 30_000;

/** Whether the CVM recorder may start now (ADR 0038, mattpocock/personal-wiki#1016). */
export type CalibrationGate = CalibrationValidity;

/**
 * The gate, from the loader's calibration and the clock. The clock is read
 * only while `enabled` (the Filming toggle, #2949).
 */
export const useCalibrationGate = (o: {
  lastPassed: LastPassedCalibration | null;
  checkedAtMs: number;
  enabled: boolean;
}): CalibrationGate => {
  const [state, dispatch] = useReducer(
    calibrationGateReducer,
    o,
    createInitialCalibrationGateState
  );
  // Bridges the clock in.
  useEffect(() => {
    if (!o.enabled) return;
    const tick = () => dispatch({ type: "clock-ticked", nowMs: nowMs() });
    tick();
    const stopTick = every(TICK_MS, tick);
    return stopTick;
  }, [o.enabled]);
  // Bridges a revalidated loader in.
  useEffect(() => {
    dispatch({ type: "calibration-loaded", lastPassed: o.lastPassed });
  }, [o.lastPassed?.id]);
  return useMemo(() => cvmRecorderGate(state), [state]);
};
