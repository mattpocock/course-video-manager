import {
  BaseBoxShapeUtil,
  HTMLContainer,
  T,
  stopEventPropagation,
  useEditor,
  useValue,
  type RecordProps,
} from "tldraw";
import { useLayoutEffect, useRef } from "react";
import { Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePlanningRuntime } from "./planning-context";
import type { PlanningRuntime } from "./planning-runtime";
import {
  LESSON_BOX_HEIGHT,
  LESSON_BOX_WIDTH,
  LESSON_SHAPE_TYPE,
  type LessonShape,
} from "./lesson-shape-type";
import { DEFAULT_PRIORITY } from "@/packages/planning-diagram/store";
import { PriorityBadge } from "./priority-badge";
import type { PlanningVideo } from "./lesson-videos";
import { colourHex } from "./section-colours";
import { TitleInput } from "./title-input";

const TITLE_CHROME_HEIGHT = 40;
const VIDEOS_CHROME_HEIGHT = 14;

export class LessonShapeUtil extends BaseBoxShapeUtil<LessonShape> {
  static override type = LESSON_SHAPE_TYPE;

  static override props: RecordProps<LessonShape> = {
    lessonId: T.string,
    seenTitle: T.string,
    sectionId: T.string,
    w: T.nonZeroNumber,
    h: T.nonZeroNumber,
  };

  override getDefaultProps(): LessonShape["props"] {
    return {
      lessonId: "",
      seenTitle: "",
      sectionId: "",
      w: LESSON_BOX_WIDTH,
      h: LESSON_BOX_HEIGHT,
    };
  }

  override canEdit = () => true;
  override canResize = () => true;
  override canRemoveChildrenOfType = () => false;
  override canResizeChildren = () => false;

  override component(shape: LessonShape) {
    return <LessonBox shape={shape} />;
  }

  override getIndicatorPath(shape: LessonShape): Path2D {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, 16);
    return path;
  }
}

function sectionColour(runtime: PlanningRuntime, sectionId: string | null) {
  return colourHex(sectionId === null ? null : runtime.colourOf(sectionId));
}

function useLessonView(runtime: PlanningRuntime | null, shape: LessonShape) {
  return useValue(
    "planning-diagram: lesson box",
    () => {
      if (!runtime) return null;
      const lesson = runtime.lesson(shape.props.lessonId);
      return {
        videos: runtime.videos.of(shape.props.lessonId),
        title: lesson?.title ?? shape.props.seenTitle,
        priority: lesson?.priority ?? DEFAULT_PRIORITY,
        colour: sectionColour(
          runtime,
          lesson?.sectionId ?? (shape.props.sectionId || null)
        ),
        deleted: !lesson,
        overlapping: runtime.ambiguityFlags
          .get()
          .some(
            (flag) =>
              flag.kind === "overlapping-lessons" &&
              flag.lessonIds.includes(shape.props.lessonId)
          ),
        mismatched: runtime.flags
          .get()
          .mismatchedLessons.has(shape.props.lessonId),
      };
    },
    [
      runtime,
      shape.props.lessonId,
      shape.props.seenTitle,
      shape.props.sectionId,
    ]
  );
}

function LessonBox({ shape }: { shape: LessonShape }) {
  const editor = useEditor();
  const runtime = usePlanningRuntime();
  const view = useLessonView(runtime, shape);
  const isEditing = useValue(
    "planning-diagram: editing lesson",
    () => editor.getEditingShapeId() === shape.id,
    [editor, shape.id]
  );
  const { heading, videos } = useFitRoom(shape, runtime, view?.deleted);
  if (!view || !runtime) return null;

  return (
    <HTMLContainer
      style={{
        width: shape.props.w,
        height: shape.props.h,
        pointerEvents: "all",
      }}
    >
      <div
        role="group"
        aria-label={view.title}
        aria-invalid={view.overlapping}
        className={cn(
          "flex h-full w-full flex-col justify-between gap-2 rounded-2xl border-2 px-4 py-3",
          view.deleted && "border-dashed",
          view.overlapping && "ring-2 ring-red-500/40"
        )}
        style={{
          borderColor:
            view.deleted || view.overlapping ? "#ef4444" : `${view.colour}b3`,
          backgroundColor: view.deleted ? "#7f1d1d33" : `${view.colour}14`,
        }}
      >
        <div ref={heading} className="flex flex-col items-start gap-2">
          {isEditing && !view.deleted ? (
            <TitleInput
              label="Lesson title"
              title={view.title}
              onSave={(value) =>
                runtime.renameLesson(shape.props.lessonId, value)
              }
              onDone={() => editor.setEditingShape(null)}
            />
          ) : (
            <LessonTitle view={view} />
          )}
          <LessonPills
            deleted={view.deleted}
            mismatched={view.mismatched}
            onRemove={() => runtime.removeFromDiagram([shape.id])}
          />
        </div>
        {!view.deleted && (
          <div ref={videos}>
            <LessonVideos
              videos={view.videos}
              onAdd={() => runtime.videos.requestAdd(shape.props.lessonId)}
            />
          </div>
        )}
      </div>
    </HTMLContainer>
  );
}

function LessonTitle({
  view,
}: {
  view: { title: string; colour: string; deleted: boolean; priority: number };
}) {
  return (
    <div className="flex w-full items-start gap-2">
      <p
        className={cn(
          "min-w-0 text-lg leading-snug font-semibold break-words",
          view.deleted && "line-through decoration-red-400/60"
        )}
        style={{ color: view.deleted ? "#fca5a5" : view.colour }}
      >
        {view.title}
      </p>
      {!view.deleted && (
        <span className="mt-1 ml-auto">
          <PriorityBadge priority={view.priority} />
        </span>
      )}
    </div>
  );
}

function LessonPills({
  deleted,
  mismatched,
  onRemove,
}: {
  deleted: boolean;
  mismatched: boolean;
  onRemove: () => void;
}) {
  if (!deleted) {
    return mismatched ? (
      <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-medium text-zinc-950">
        Lesson Dependencies differ
      </span>
    ) : null;
  }
  return (
    <div className="flex items-center gap-1.5 text-[11px]">
      <span className="rounded-full bg-red-600 px-2 py-0.5 font-medium text-white">
        Lesson deleted
      </span>
      <button
        type="button"
        onPointerDown={stopEventPropagation}
        onClick={onRemove}
        className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 font-medium text-zinc-200 hover:bg-zinc-700"
      >
        <Trash2 className="size-3" />
        Remove
      </button>
    </div>
  );
}

function LessonVideos({
  videos,
  onAdd,
}: {
  videos: readonly PlanningVideo[];
  onAdd: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      {videos.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-sm text-zinc-300">
          {videos.map((video) => (
            <li key={video.id} className="break-words">
              {video.title}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onPointerDown={stopEventPropagation}
        onClick={onAdd}
        className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
      >
        <Plus className="size-3" />
        Add Video
      </button>
    </div>
  );
}

function useFitRoom(
  shape: LessonShape,
  runtime: PlanningRuntime | null,
  deleted: boolean | undefined
) {
  const heading = useRef<HTMLDivElement>(null);
  const videos = useRef<HTMLDivElement>(null);
  const shapeId = shape.id;
  useLayoutEffect(() => {
    const top = heading.current;
    if (!top || !runtime) return;
    const bottom = videos.current;
    const fit = () =>
      runtime.lessonBoxUpkeep.fit(shapeId, {
        heading: Math.ceil(top.offsetHeight + TITLE_CHROME_HEIGHT),
        videos: bottom
          ? Math.ceil(bottom.offsetHeight + VIDEOS_CHROME_HEIGHT)
          : 0,
      });
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(top);
    if (bottom) observer.observe(bottom);
    return () => observer.disconnect();
  }, [runtime, shapeId, deleted]);
  return { heading, videos };
}
