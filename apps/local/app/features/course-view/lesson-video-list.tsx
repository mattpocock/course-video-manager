import { cn } from "@/lib/utils";
import { Link, type useFetcher } from "react-router";
import { courseViewReducer } from "@/features/course-view/course-view-reducer";
import { VideoContextMenu } from "./video-context-menu";
import { useCourseViewVisibility } from "./course-view-visibility";
import { VideoWarningIndicator } from "./video-warning-indicator";
import type { LoaderData, Lesson, Section, Video } from "./course-view-types";

type VideoMenuProps = {
  section: Section;
  data: LoaderData;
  dispatch: (action: courseViewReducer.Action) => void;
  startExportUpload: (videoId: string, path: string) => void;
  revealVideoFetcher: ReturnType<typeof useFetcher>;
  submitDeleteVideo: (videoId: string) => void;
};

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
