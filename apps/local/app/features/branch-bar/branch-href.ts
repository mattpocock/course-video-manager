import type {
  BranchBar,
  BranchBarOption,
  VideoBranchBarOption,
} from "@cvm/core/services/branch-bar";
import { withBranch } from "./branch-param";

export type BranchBarAddress =
  | {
      readonly kind: "course";
      readonly courseId: string;
      readonly param: string | null;
    }
  | { readonly kind: "video"; readonly videoId: string };

export const branchBarUrl = (address: BranchBarAddress): string =>
  address.kind === "course"
    ? withBranch(
        `/api/courses/${encodeURIComponent(address.courseId)}/branch-bar`,
        address.param
      )
    : `/api/videos/${encodeURIComponent(address.videoId)}/branch-bar`;

export const coursePageHref = (bar: BranchBar): string =>
  withBranch(`/courses/${encodeURIComponent(bar.courseId)}`, bar.param);

export const branchesPageHref = (bar: BranchBar): string =>
  `/courses/${encodeURIComponent(bar.courseId)}/branches`;

const hasVideo = (
  option: BranchBarOption | VideoBranchBarOption
): option is VideoBranchBarOption => "videoId" in option;

export const switchHref = (
  bar: BranchBar,
  option: BranchBarOption | VideoBranchBarOption,
  pathname: string
): string => {
  if (!hasVideo(option)) return withBranch(pathname, option.param);
  return option.videoId === null
    ? withBranch(`/courses/${encodeURIComponent(bar.courseId)}`, option.param)
    : `/videos/${encodeURIComponent(option.videoId)}/edit`;
};
