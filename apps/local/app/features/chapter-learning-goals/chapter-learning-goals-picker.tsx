import { useState } from "react";
import { useFetcher } from "react-router";
import { AlertTriangle, Target } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  CHAPTER_GOAL_FLAG_LABELS,
  CHAPTER_WARNING_LABELS,
  computeChapterGoalFlags,
  type ChapterWarning,
} from "@/services/chapter-learning-goal-warnings";

export interface ChapterLearningGoalOption {
  id: string;
  title: string;
  lessonId: string | null;
}

const pendingLearningGoalIds = (json: unknown): string[] | undefined =>
  typeof json === "object" &&
  json !== null &&
  "learningGoalIds" in json &&
  Array.isArray(json.learningGoalIds)
    ? json.learningGoalIds.filter((id): id is string => typeof id === "string")
    : undefined;

const toggleLearningGoal = (
  selectedIds: readonly string[],
  id: string
): string[] =>
  selectedIds.includes(id)
    ? selectedIds.filter((s) => s !== id)
    : [...selectedIds, id];

export function ChapterLearningGoalsPicker({
  chapterId,
  learningGoalIds,
  options,
  videoLessonId,
  warnings,
  isReadOnly,
}: {
  chapterId: string;
  learningGoalIds: readonly string[];
  options: readonly ChapterLearningGoalOption[];
  videoLessonId: string;
  warnings: readonly ChapterWarning[];
  isReadOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  const fetcher = useFetcher({ key: `chapter-learning-goals-${chapterId}` });
  const selectedIds = pendingLearningGoalIds(fetcher.json) ?? learningGoalIds;
  const hasWarning = warnings.length > 0 && selectedIds.length === 0;

  const onToggle = (id: string) => {
    void fetcher.submit(
      { learningGoalIds: toggleLearningGoal(selectedIds, id) },
      {
        method: "post",
        action: `/api/chapters/${chapterId}/learning-goals`,
        encType: "application/json",
      }
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-1 min-w-0">
      {!isReadOnly && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Learning Goals"
              title={
                hasWarning
                  ? warnings
                      .map((w) => CHAPTER_WARNING_LABELS[w.kind])
                      .join("; ")
                  : undefined
              }
              className={cn(
                "flex items-center rounded p-0.5 shrink-0",
                hasWarning
                  ? "bg-amber-500/20 text-amber-600"
                  : "text-muted-foreground/60 hover:text-muted-foreground hover:bg-muted"
              )}
            >
              {hasWarning ? (
                <AlertTriangle className="w-3 h-3" />
              ) : (
                <Target className="w-3 h-3" />
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="w-80 p-0"
            align="start"
            collisionPadding={12}
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            <ChapterLearningGoalOptions
              selectedIds={selectedIds}
              options={options}
              onToggle={onToggle}
            />
          </PopoverContent>
        </Popover>
      )}
      <ChapterLearningGoalPills
        options={options}
        selectedIds={selectedIds}
        videoLessonId={videoLessonId}
      />
    </div>
  );
}

export function ChapterLearningGoalPills({
  options,
  selectedIds,
  videoLessonId,
}: {
  options: readonly ChapterLearningGoalOption[];
  selectedIds: readonly string[];
  videoLessonId: string;
}) {
  const selected = options.filter((goal) => selectedIds.includes(goal.id));
  if (selected.length === 0) return null;
  const flags = new Map(
    computeChapterGoalFlags({
      videoLessonId,
      learningGoalIds: selected.map((goal) => goal.id),
      goals: options,
    }).map((flag) => [flag.learningGoalId, flag.kind])
  );
  return (
    <>
      {selected.map((goal) => {
        const flag = flags.get(goal.id);
        return (
          <span
            key={goal.id}
            title={flag ? CHAPTER_GOAL_FLAG_LABELS[flag] : undefined}
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] leading-tight break-words",
              flag
                ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                : "bg-sky-500/15 text-sky-700 dark:text-sky-300"
            )}
          >
            {goal.title || "(untitled)"}
          </span>
        );
      })}
    </>
  );
}

export function ChapterLearningGoalOptions({
  selectedIds,
  options,
  onToggle,
}: {
  selectedIds: readonly string[];
  options: readonly ChapterLearningGoalOption[];
  onToggle: (id: string) => void;
}) {
  return (
    <>
      <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b">
        Learning Goals
      </div>
      <div
        className="overflow-y-auto p-1"
        style={{
          maxHeight: "var(--radix-popover-content-available-height, 300px)",
        }}
      >
        {options.length === 0 ? (
          <div className="px-3 py-6 text-sm text-muted-foreground text-center">
            This Course has no Learning Goals yet
          </div>
        ) : (
          options.map((goal) => (
            <label
              key={goal.id}
              className="flex items-start gap-2 px-2 py-1.5 rounded text-sm hover:bg-muted cursor-pointer"
            >
              <Checkbox
                className="mt-0.5"
                checked={selectedIds.includes(goal.id)}
                onCheckedChange={() => onToggle(goal.id)}
              />
              <span className="min-w-0 flex-1 break-words">
                {goal.title || "(untitled)"}
              </span>
            </label>
          ))
        )}
      </div>
    </>
  );
}
