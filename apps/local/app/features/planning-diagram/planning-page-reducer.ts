import type { EffectReducer } from "use-effect-reducer";
import type { PlanningVideo } from "./lesson-videos";
import {
  diffLegacyImport,
  type LegacyData,
  type LegacyImportDatabase,
  type LegacyImportDiff,
} from "./legacy-import";

export namespace planningPageReducer {
  export interface State {
    legacy: LegacyData | null;
    importDiff: LegacyImportDiff | null;
    importing: boolean;
    addVideo: AddVideo | null;
  }

  export interface AddVideo {
    lessonId: string;
    title: string;
    saving: boolean;
  }

  export type Action =
    | { type: "legacy-read"; legacy: LegacyData | null }
    | { type: "import-opened"; database: LegacyImportDatabase }
    | { type: "import-cancelled" }
    | { type: "import-confirmed" }
    | { type: "import-saved" }
    | { type: "import-failed" }
    | {
        type: "add-video-requested";
        lessonId: string;
        title: string;
        lessonSaved: boolean;
      }
    | { type: "add-video-confirmed"; title: string }
    | { type: "add-video-cancelled" }
    | { type: "add-video-saved"; lessonId: string; video: PlanningVideo }
    | { type: "add-video-refused"; message: string }
    | { type: "add-video-failed"; error: unknown };

  export type Effect =
    | {
        type: "import-legacy";
        diff: LegacyImportDiff;
        legacy: LegacyData;
      }
    | { type: "add-video"; lessonId: string; title: string }
    | { type: "show-added-video"; lessonId: string; video: PlanningVideo }
    | { type: "toast-add-video-refused"; message: string }
    | { type: "toast-add-video-failed"; error: unknown };
}

type State = planningPageReducer.State;
type Action = planningPageReducer.Action;
type Effect = planningPageReducer.Effect;

export const createInitialPlanningPageState = (): State => ({
  legacy: null,
  importDiff: null,
  importing: false,
  addVideo: null,
});

export const planningPageReducer: EffectReducer<State, Action, Effect> = (
  state,
  action,
  exec
) => {
  switch (action.type) {
    case "legacy-read":
      return { ...state, legacy: action.legacy };
    case "import-opened":
      if (!state.legacy || state.importing) return state;
      return {
        ...state,
        importDiff: diffLegacyImport(state.legacy, action.database),
      };
    case "import-cancelled":
      if (state.importing) return state;
      return { ...state, importDiff: null };
    case "import-confirmed":
      if (!state.importDiff || !state.legacy || state.importing) return state;
      exec({
        type: "import-legacy",
        diff: state.importDiff,
        legacy: state.legacy,
      });
      return { ...state, importing: true };
    case "import-saved":
      return { ...state, importing: false, importDiff: null, legacy: null };
    case "import-failed":
      return { ...state, importing: false, importDiff: null };
    case "add-video-requested":
    case "add-video-confirmed":
    case "add-video-cancelled":
    case "add-video-saved":
    case "add-video-refused":
    case "add-video-failed":
      return addVideoStep(state, action, exec);
  }
};

export const LESSON_NOT_SAVED =
  "This Lesson is still being saved. Try Add Video again in a moment.";

const stillOpen = (state: State): State =>
  state.addVideo
    ? { ...state, addVideo: { ...state.addVideo, saving: false } }
    : state;

type AddVideoAction = Extract<Action, { type: `add-video-${string}` }>;

const addVideoStep = (
  state: State,
  action: AddVideoAction,
  exec: (effect: Effect) => void
): State => {
  switch (action.type) {
    case "add-video-requested":
      if (state.addVideo?.saving) return state;
      if (!action.lessonSaved) {
        exec({ type: "toast-add-video-refused", message: LESSON_NOT_SAVED });
        return state;
      }
      return {
        ...state,
        addVideo: {
          lessonId: action.lessonId,
          title: action.title,
          saving: false,
        },
      };
    case "add-video-confirmed": {
      const title = action.title.trim();
      if (!state.addVideo || state.addVideo.saving || title === "") {
        return state;
      }
      exec({ type: "add-video", lessonId: state.addVideo.lessonId, title });
      return { ...state, addVideo: { ...state.addVideo, saving: true } };
    }
    case "add-video-cancelled":
      if (state.addVideo?.saving) return state;
      return { ...state, addVideo: null };
    case "add-video-saved":
      exec({
        type: "show-added-video",
        lessonId: action.lessonId,
        video: action.video,
      });
      return { ...state, addVideo: null };
    case "add-video-refused":
      exec({ type: "toast-add-video-refused", message: action.message });
      return stillOpen(state);
    case "add-video-failed":
      exec({ type: "toast-add-video-failed", error: action.error });
      return stillOpen(state);
  }
};
