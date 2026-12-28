import type { EffectReducer } from "use-effect-reducer";
import type { PlaceholderFloorBand } from "@/packages/course-json/client";

/**
 * The publish page: the press that Publishes main's head Commit as it stands
 * (main has no Draft to Commit first, #3040), and re-reading Publish
 * Readiness when this Course's Publish settles. See docs/FRONTEND_STATE.md.
 */
export namespace publishPageReducer {
  export interface State {
    includeTodoLessons: boolean;
    /** Publish was pressed in this tab; the form is frozen from here on. */
    publishStarted: boolean;
    /**
     * This Course's Publish Job was last seen running, so the next time it is
     * seen settled the page re-reads Publish Readiness.
     */
    publishWasRunning: boolean;
  }

  export interface HeadPublishContext {
    courseId: string;
    courseName: string;
    placeholders: PlaceholderFloorBand;
    commitId: string;
    commitName: string;
    commitDescription: string;
  }

  export type Action =
    | { type: "include-todo-toggled"; checked: boolean }
    | { type: "publish-head-clicked"; context: HeadPublishContext }
    /** The jobs list reported whether this Course's Publish is running. */
    | { type: "publish-job-observed"; running: boolean };

  export type Effect =
    | {
        type: "start-publish";
        courseId: string;
        courseName: string;
        versionName: string;
        description: string;
        includeTodoLessons: boolean;
        placeholders: PlaceholderFloorBand;
        commitId: string;
      }
    | { type: "open-course"; courseId: string }
    | { type: "revalidate-readiness" };
}

export const createInitialPublishPageState = (): publishPageReducer.State => ({
  includeTodoLessons: true,
  publishStarted: false,
  publishWasRunning: false,
});

export const publishPageReducer: EffectReducer<
  publishPageReducer.State,
  publishPageReducer.Action,
  publishPageReducer.Effect
> = (state, action, exec) => {
  switch (action.type) {
    case "include-todo-toggled":
      if (state.publishStarted) return state;
      return { ...state, includeTodoLessons: action.checked };
    case "publish-head-clicked": {
      if (state.publishStarted) return state;
      const { context } = action;
      exec({
        type: "start-publish",
        courseId: context.courseId,
        courseName: context.courseName,
        versionName: context.commitName,
        description: context.commitDescription,
        includeTodoLessons: state.includeTodoLessons,
        placeholders: context.placeholders,
        commitId: context.commitId,
      });
      exec({ type: "open-course", courseId: context.courseId });
      return { ...state, publishStarted: true };
    }
    case "publish-job-observed":
      if (action.running) {
        if (state.publishWasRunning) return state;
        return { ...state, publishWasRunning: true };
      }
      if (!state.publishWasRunning) return state;
      // The Publish settled while the page was open. An interrupted one may
      // have left its Publish in progress, and the reconcile banner reads it
      // from the loader.
      exec({ type: "revalidate-readiness" });
      return { ...state, publishWasRunning: false };
  }
};
