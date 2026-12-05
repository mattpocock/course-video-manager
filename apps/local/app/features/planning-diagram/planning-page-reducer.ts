import type { EffectReducer } from "use-effect-reducer";
import type { PlanningDeleteRequest } from "./planning-runtime";
import {
  diffPrototypeImport,
  type PrototypeData,
  type PrototypeDatabase,
  type PrototypeImportDiff,
} from "./prototype-import";

const AGENT_ACTIVITY_LIMIT = 8;

export namespace planningPageReducer {
  export interface State {
    deleteRequest: PlanningDeleteRequest | null;
    devPanelOpen: boolean;
    agentActivity: { id: number; description: string }[];
    prototype: PrototypeData | null;
    importDiff: PrototypeImportDiff | null;
    importing: boolean;
  }

  export type Action =
    | { type: "delete-requested"; request: PlanningDeleteRequest }
    | { type: "delete-confirmed" }
    | { type: "unplace-chosen" }
    | { type: "delete-cancelled" }
    | { type: "dev-panel-toggled" }
    | { type: "agent-edit-simulated"; id: number; description: string }
    | { type: "prototype-read"; prototype: PrototypeData | null }
    | { type: "import-opened"; database: PrototypeDatabase }
    | { type: "import-cancelled" }
    | { type: "import-confirmed" }
    | { type: "import-saved" }
    | { type: "import-failed" };

  export type Effect =
    | { type: "erase-shapes"; request: PlanningDeleteRequest }
    | { type: "unplace-shapes"; request: PlanningDeleteRequest }
    | { type: "delete-unplaced-goals"; request: PlanningDeleteRequest }
    | {
        type: "run-delete-action";
        action: "delete";
        request: PlanningDeleteRequest;
      }
    | {
        type: "import-prototype";
        diff: PrototypeImportDiff;
        prototype: PrototypeData;
      };
}

type State = planningPageReducer.State;
type Action = planningPageReducer.Action;
type Effect = planningPageReducer.Effect;

export const createInitialPlanningPageState = (): State => ({
  deleteRequest: null,
  devPanelOpen: false,
  agentActivity: [],
  prototype: null,
  importDiff: null,
  importing: false,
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
    case "prototype-read":
      return { ...state, prototype: action.prototype };
    case "import-opened":
      if (!state.prototype || state.importing) return state;
      return {
        ...state,
        importDiff: diffPrototypeImport(state.prototype, action.database),
      };
    case "import-cancelled":
      if (state.importing) return state;
      return { ...state, importDiff: null };
    case "import-confirmed":
      if (!state.importDiff || !state.prototype || state.importing)
        return state;
      exec({
        type: "import-prototype",
        diff: state.importDiff,
        prototype: state.prototype,
      });
      return { ...state, importing: true };
    case "import-saved":
      return { ...state, importing: false, importDiff: null, prototype: null };
    case "import-failed":
      return { ...state, importing: false, importDiff: null };
  }
};
