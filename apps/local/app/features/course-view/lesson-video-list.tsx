import { cn } from "@/lib/utils";
import { FreeVideoBadge } from "./free-video-badge";
import type { ComponentProps, ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { EntityMenuContent } from "@/features/action-menu/action-menu";
import { STANDARD_ACTIONS } from "@/features/action-menu/standard-actions";
import { VideoContextMenu } from "./video-context-menu";
import { useCourseViewVisibility } from "./course-view-visibility";
import { VideoWarningIndicator } from "./video-warning-indicator";
import {
  ChapterLearningGoalsPicker,
  type ChapterLearningGoalOption,
} from "@/features/chapter-learning-goals/chapter-learning-goals-picker";
import { orderChapterGoalOptions } from "@/services/chapter-learning-goal-warnings";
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
    <div className="text-xs">
      <div className="flex items-center gap-1.5 min-w-0">
        <VideoContextMenu video={video} lesson={lesson} {...videoMenuProps}>
          <Link
            to={`/videos/${video.id}/edit`}
            className="block min-w-0 text-muted-foreground break-words hover:text-foreground hover:underline"
          >
            {video.title}
          </Link>
        </VideoContextMenu>
        <FreeVideoBadge free={video.free} />
        <VideoWarningIndicator
          warnings={video.warnings}
          isReadOnly={isReadOnly}
          visible={visibility.videoWarnings}
        />
      </div>
      {visibility.chapters && (
        <VideoChapterList
          video={video}
          lessonId={lesson.id}
          learningGoals={
            videoMenuProps.data.selectedCourse?.learningGoals ?? []
          }
          isReadOnly={isReadOnly}
        />
      )}
    </div>
  );
}

function VideoChapterList({
  video,
  lessonId,
  learningGoals,
  isReadOnly,
}: {
  video: Video;
  lessonId: string;
  learningGoals: readonly ChapterLearningGoalOption[];
  isReadOnly: boolean;
}) {
  if (video.chapters.length === 0) return null;
  const options = orderChapterGoalOptions(learningGoals, lessonId);
  return (
    <ul className="ml-3 mt-0.5 space-y-0.5 border-l pl-2">
      {video.chapters.map((chapter) => (
        <li
          key={chapter.id}
          className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5"
        >
          <ChapterContextMenu chapterId={chapter.id} videoId={video.id}>
            <span className="text-foreground/80 break-words">
              {chapter.name}
            </span>
          </ChapterContextMenu>
          <ChapterLearningGoalsPicker
            chapterId={chapter.id}
            learningGoalIds={chapter.learningGoalIds}
            options={options}
            videoLessonId={lessonId}
            warnings={chapter.warnings}
            isReadOnly={isReadOnly}
          />
        </li>
      ))}
    </ul>
  );
}

function ChapterContextMenu({
  chapterId,
  videoId,
  children,
}: {
  chapterId: string;
  videoId: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <EntityMenuContent
        menu="context"
        entity={{ type: "chapter", id: chapterId, videoId }}
        groups={{
          open: [
            {
              ...STANDARD_ACTIONS.open,
              onSelect: () => void navigate(`/videos/${videoId}/edit`),
            },
          ],
        }}
      />
    </ContextMenu>
  );
}
