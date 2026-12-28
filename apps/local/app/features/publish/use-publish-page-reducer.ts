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
  const { startPublish } = useContext(UploadContext);

  const [state, dispatch] = useEffectReducer<
    publishPageReducer.State,
    publishPageReducer.Action,
    publishPageReducer.Effect
  >(publishPageReducer, createInitialPublishPageState, {
    "start-publish": (_state, effect) => {
      startPublish(
        effect.courseId,
        effect.courseName,
        effect.versionName,
        effect.description,
        effect.includeTodoLessons,
        effect.placeholders,
        undefined,
        effect.commitId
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
