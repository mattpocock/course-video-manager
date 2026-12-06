import { cn } from "@/lib/utils";
import type { ComponentProps } from "react";
import { Link } from "react-router";
import { VideoContextMenu } from "./video-context-menu";
import { useCourseViewVisibility } from "./course-view-visibility";
import { VideoWarningIndicator } from "./video-warning-indicator";
import type { Lesson, Video } from "./course-view-types";

type VideoMenuProps = Omit<
  ComponentProps<typeof VideoContextMenu>,
  "video" | "lesson" | "children"
>;

export function LessonVideoList({
  lesson,
  isReadOnly,
  ...videoMenuProps
}: {
  lesson: Lesson;
  isReadOnly: boolean;
} & VideoMenuProps) {
  const videos = [...lesson.videos].sort((a, b) =>
    a.title.localeCompare(b.title)
  );

  if (videos.length === 0) return null;

  return (
    <div
      className={cn("mt-1 space-y-1", isReadOnly ? "ml-9" : "ml-[3.625rem]")}
    >
      {videos.map((video) => (
        <VideoRow
          key={video.id}
          video={video}
          lesson={lesson}
          isReadOnly={isReadOnly}
          {...videoMenuProps}
        />
      ))}
    </div>
  );
}

function VideoRow({
  video,
  lesson,
  isReadOnly,
  ...videoMenuProps
}: {
  video: Video;
  lesson: Lesson;
  isReadOnly: boolean;
} & VideoMenuProps) {
  const { effective: visibility } = useCourseViewVisibility();

  return (
    <div className="flex items-center gap-1.5 min-w-0 text-xs">
      <VideoContextMenu video={video} lesson={lesson} {...videoMenuProps}>
        <Link
          to={`/videos/${video.id}/edit`}
          className="block min-w-0 text-muted-foreground break-words hover:text-foreground hover:underline"
        >
          {video.title}
        </Link>
      </VideoContextMenu>
      <VideoWarningIndicator
        warnings={video.warnings}
        isReadOnly={isReadOnly}
        visible={visibility.videoWarnings}
      />
    </div>
  );
}
