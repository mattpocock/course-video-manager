import { useContext } from "react";
import { useNavigate, useRevalidator } from "react-router";
import { toast } from "@/components/ui/toast";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import { UploadContext } from "@/features/upload-manager/upload-context";
import {
  createInitialPublishPageState,
  publishPageReducer,
} from "./publish-page-reducer";

/** The publish page's effect runner for `publishPageReducer`. */
export function usePublishPageReducer() {
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const { startPublish, startAutofill } = useContext(UploadContext);

  const [state, dispatch] = useEffectReducer<
    publishPageReducer.State,
    publishPageReducer.Action,
    publishPageReducer.Effect
  >(publishPageReducer, createInitialPublishPageState, {
    "start-publish": (_state, effect) => {
      // The Autofill is its own Job, never a stage inside the Publish (ADR
      // 0024 (mattpocock/personal-wiki#1002)): the Publish waits on it and fails with it, so a model failure
      // can never strand a Commit mid-Publish. A Video it could not fill still
      // blocks, and the Publish is refused at validation, before the Commit.
      const autofillJobId =
        effect.autofillVersionId === null
          ? undefined
          : startAutofill(
              effect.courseId,
              effect.courseName,
              effect.autofillVersionId,
              effect.includeTodoLessons
            );
      startPublish(
        effect.courseId,
        effect.courseName,
        effect.versionName,
        effect.description,
        effect.includeTodoLessons,
        effect.placeholders,
        autofillJobId,
        effect.commitId ?? undefined
      );
    },
    "open-course": (_state, effect) => {
      Promise.resolve(navigate(`/courses/${effect.courseId}`)).catch(() => {
        toast.error("Failed to open the course");
      });
    },
    "revalidate-readiness": () => {
      void revalidator.revalidate();
    },
  });

  return { state, dispatch };
}
