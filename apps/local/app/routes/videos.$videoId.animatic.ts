import { redirect } from "react-router";
import { editorUrlOfOldAnimaticLink } from "@/features/video-editor/old-animatic-link";
import type { Route } from "./+types/videos.$videoId.animatic";

export const loader = ({ params, request }: Route.LoaderArgs) =>
  redirect(editorUrlOfOldAnimaticLink(params.videoId, request.url), 301);
