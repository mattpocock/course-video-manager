import type { EffectReducer } from "use-effect-reducer";
import type { PlanningDeleteRequest } from "./planning-runtime";

const AGENT_ACTIVITY_LIMIT = 8;

export namespace planningPageReducer {
  export interface State {
    deleteRequest: PlanningDeleteRequest | null;
    devPanelOpen: boolean;
    agentActivity: { id: number; description: string }[];
  }

  export type Action =
    | { type: "delete-requested"; request: PlanningDeleteRequest }
    | { type: "delete-confirmed" }
    | { type: "unplace-chosen" }
    | { type: "delete-cancelled" }
    | { type: "dev-panel-toggled" }
    | { type: "agent-edit-simulated"; id: number; description: string };

  export type Effect =
    | { type: "erase-shapes"; request: PlanningDeleteRequest }
    | { type: "unplace-shapes"; request: PlanningDeleteRequest }
    | { type: "delete-unplaced-goals"; request: PlanningDeleteRequest }
    | {
        type: "run-delete-action";
        action: "delete";
        request: PlanningDeleteRequest;
      };
}

type State = planningPageReducer.State;
type Action = planningPageReducer.Action;
type Effect = planningPageReducer.Effect;

export const createInitialPlanningPageState = (): State => ({
  deleteRequest: null,
  devPanelOpen: false,
  agentActivity: [],
});

const merged = (
  pending: PlanningDeleteRequest | null,
  incoming: PlanningDeleteRequest
): PlanningDeleteRequest => {
  if (pending?.via !== "erase" || incoming.via !== "erase") return incoming;
  return {
    via: "erase",
    shapeIds: [...pending.shapeIds, ...incoming.shapeIds],
    goals: [...pending.goals, ...incoming.goals],
  };
};

const deleteEffect = (request: PlanningDeleteRequest): Effect => {
  switch (request.via) {
    case "erase":
      return { type: "erase-shapes", request };
    case "tray":
      return { type: "delete-unplaced-goals", request };
    case "delete":
      return { type: "run-delete-action", action: request.via, request };
  }
};

export const planningPageReducer: EffectReducer<State, Action, Effect> = (
  state,
  action,
  exec
) => {
  switch (action.type) {
    case "delete-requested": {
      const request = merged(state.deleteRequest, action.request);
      if (request.goals.length === 0) {
        exec(deleteEffect(request));
        return { ...state, deleteRequest: null };
      }
      return { ...state, deleteRequest: request };
    }
    case "delete-confirmed":
      if (!state.deleteRequest) return state;
      exec(deleteEffect(state.deleteRequest));
      return { ...state, deleteRequest: null };
    case "unplace-chosen":
      if (!state.deleteRequest || state.deleteRequest.via === "tray")
        return state;
      exec({ type: "unplace-shapes", request: state.deleteRequest });
      return { ...state, deleteRequest: null };
    case "delete-cancelled":
      return { ...state, deleteRequest: null };
    case "dev-panel-toggled":
      return { ...state, devPanelOpen: !state.devPanelOpen };
    case "agent-edit-simulated":
      return {
        ...state,
        agentActivity: [
          { id: action.id, description: action.description },
          ...state.agentActivity,
        ].slice(0, AGENT_ACTIVITY_LIMIT),
      };
  }
};
