import {
  BaseBoxShapeUtil,
  HTMLContainer,
  T,
  createShapePropsMigrationIds,
  createShapePropsMigrationSequence,
  stopEventPropagation,
  useEditor,
  useValue,
  type RecordProps,
  type TLShapeId,
} from "tldraw";
import { useEffect, useRef } from "react";
import { AlertTriangle, Check, RotateCcw, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEFAULT_PRIORITY } from "@/packages/planning-diagram/store";
import { usePlanningRuntime } from "./planning-context";
import type { PlanningRuntime } from "./planning-runtime";
import {
  GOAL_BOX_HEIGHT,
  GOAL_BOX_WIDTH,
  LEARNING_GOAL_SHAPE_TYPE,
  type LearningGoalShape,
} from "./learning-goal-shape-type";
import { SECTION_COLOURS } from "./section-colours";
import { PriorityBadge } from "./priority-badge";

const versions = createShapePropsMigrationIds(LEARNING_GOAL_SHAPE_TYPE, {
  AddPriority: 1,
});

export class LearningGoalShapeUtil extends BaseBoxShapeUtil<LearningGoalShape> {
  static override type = LEARNING_GOAL_SHAPE_TYPE;

  static override props: RecordProps<LearningGoalShape> = {
    goalId: T.string,
    seenTitle: T.string,
    sectionId: T.string,
    priority: T.number,
    w: T.nonZeroNumber,
    h: T.nonZeroNumber,
  };

  static override migrations = createShapePropsMigrationSequence({
    sequence: [
      {
        id: versions.AddPriority,
        up: (props: Record<string, unknown>) => {
          props["priority"] = DEFAULT_PRIORITY;
        },
        down: (props: Record<string, unknown>) => {
          delete props["priority"];
        },
      },
    ],
  });

  override getDefaultProps(): LearningGoalShape["props"] {
    return {
      goalId: "",
      seenTitle: "",
      sectionId: "",
      priority: DEFAULT_PRIORITY,
      w: GOAL_BOX_WIDTH,
      h: GOAL_BOX_HEIGHT,
    };
  }

  override canEdit = () => true;
  override canResize = () => true;

  override component(shape: LearningGoalShape) {
    return <LearningGoalBox shape={shape} />;
  }

  override getIndicatorPath(shape: LearningGoalShape): Path2D {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, 12);
    return path;
  }
}

type BoxStatus =
  { kind: "ok" } | { kind: "deleted" } | { kind: "renamed"; seenTitle: string };

function useBoxView(runtime: PlanningRuntime | null, shape: LearningGoalShape) {
  return useValue(
    "planning-diagram: box",
    () => {
      if (!runtime) return null;
      const goal = runtime.goal(shape.props.goalId);
      const sectionId = goal?.sectionId ?? shape.props.sectionId;
      const section = runtime.state
        .get()
        .sections.find((s) => s.id === sectionId);
      const status: BoxStatus = !goal
        ? { kind: "deleted" }
        : goal.title !== shape.props.seenTitle
          ? { kind: "renamed", seenTitle: shape.props.seenTitle }
          : { kind: "ok" };
      return {
        title: goal?.title ?? shape.props.seenTitle,
        priority: goal?.priority ?? shape.props.priority,
        sectionTitle: section?.title || "Section",
        colour: SECTION_COLOURS[runtime.colourOf(sectionId)],
        status,
      };
    },
    [runtime, shape.props.goalId, shape.props.sectionId, shape.props.seenTitle]
  );
}

function LearningGoalBox({ shape }: { shape: LearningGoalShape }) {
  const editor = useEditor();
  const runtime = usePlanningRuntime();
  const view = useBoxView(runtime, shape);
  const isEditing = useValue(
    "planning-diagram: editing",
    () => editor.getEditingShapeId() === shape.id,
    [editor, shape.id]
  );
  if (!view || !runtime) return null;
  const deleted = view.status.kind === "deleted";

  const saveTitle = (value: string) => {
    const title = value.trim();
    const current = runtime.goal(shape.props.goalId)?.title ?? view.title;
    if (title === "" || title === current) return;
    editor.markHistoryStoppingPoint("planning: rename goal");
    editor.updateShape({
      id: shape.id,
      type: LEARNING_GOAL_SHAPE_TYPE,
      props: { seenTitle: title },
    });
  };

  return (
    <HTMLContainer
      style={{
        width: shape.props.w,
        height: shape.props.h,
        pointerEvents: "all",
      }}
    >
      <div
        className={cn(
          "flex h-full w-full flex-col gap-2 overflow-hidden rounded-xl border bg-zinc-900/95 px-3 py-2.5 text-zinc-100 shadow-lg shadow-black/40",
          deleted
            ? "border-red-500 bg-red-950/80 ring-2 ring-red-500/40"
            : "border-zinc-700"
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
            style={{ backgroundColor: `${view.colour}26`, color: view.colour }}
          >
            <span
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: view.colour }}
            />
            <span className="truncate">{view.sectionTitle}</span>
          </span>
          <PriorityBadge priority={view.priority} />
          {view.status.kind === "renamed" && (
            <RenamedBadge
              seenTitle={view.status.seenTitle}
              onAcknowledge={() => runtime.acknowledgeRename(shape.id)}
            />
          )}
        </div>
        {isEditing ? (
          <GoalTitleInput
            title={view.title}
            onSave={saveTitle}
            onDone={() => editor.setEditingShape(null)}
          />
        ) : (
          <p
            className={cn(
              "line-clamp-3 text-[15px] leading-snug font-medium",
              deleted && "text-red-200 line-through decoration-red-400/60"
            )}
          >
            {view.title}
          </p>
        )}
        {deleted && <DeletedGoalActions shapeId={shape.id} runtime={runtime} />}
      </div>
    </HTMLContainer>
  );
}

function GoalTitleInput({
  title,
  onSave,
  onDone,
}: {
  title: string;
  onSave: (value: string) => void;
  onDone: () => void;
}) {
  const editor = useEditor();
  const input = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const draft = useRef(title);
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => {
    editor.timers.requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    const cancelOnEscapeBeforeTldraw = (e: KeyboardEvent) => {
      if (e.key === "Escape") finished.current = true;
    };
    window.addEventListener("keydown", cancelOnEscapeBeforeTldraw, {
      capture: true,
    });
    const saveWhenEditEndsWithoutBlur = () => {
      if (!finished.current) save.current(draft.current);
    };
    return () => {
      window.removeEventListener("keydown", cancelOnEscapeBeforeTldraw, {
        capture: true,
      });
      saveWhenEditEndsWithoutBlur();
    };
  }, [editor]);
  return (
    <textarea
      ref={input}
      aria-label="Learning goal title"
      defaultValue={title}
      onPointerDown={stopEventPropagation}
      onChange={(e) => {
        draft.current = e.currentTarget.value;
      }}
      onBlur={(e) => {
        if (!finished.current) onSave(e.currentTarget.value);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          onSave(e.currentTarget.value);
          finished.current = true;
          onDone();
        }
        if (e.key === "Escape") {
          finished.current = true;
          onDone();
        }
      }}
      className="min-h-0 flex-1 resize-none rounded-md bg-zinc-800 px-1.5 py-1 text-[15px] leading-snug text-zinc-50 outline-none ring-1 ring-zinc-500"
    />
  );
}

function RenamedBadge({
  seenTitle,
  onAcknowledge,
}: {
  seenTitle: string;
  onAcknowledge: () => void;
}) {
  return (
    <button
      type="button"
      title={`Renamed elsewhere. Was: “${seenTitle}”. Click to accept.`}
      onPointerDown={stopEventPropagation}
      onClick={onAcknowledge}
      className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 hover:bg-amber-400/25"
    >
      Renamed
      <Check className="size-3" />
    </button>
  );
}

function DeletedGoalActions({
  shapeId,
  runtime,
}: {
  shapeId: TLShapeId;
  runtime: PlanningRuntime;
}) {
  return (
    <div className="mt-auto flex items-center gap-1.5 text-[11px]">
      <AlertTriangle className="size-3.5 shrink-0 text-red-400" />
      <span className="mr-auto truncate text-red-300">
        Deleted from database
      </span>
      <button
        type="button"
        title="Remove from diagram"
        onPointerDown={stopEventPropagation}
        onClick={() => runtime.removeFromDiagram([shapeId])}
        className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-1.5 py-1 text-zinc-200 hover:bg-zinc-700"
      >
        <Trash2 className="size-3" />
        Remove
      </button>
      <button
        type="button"
        title="Restore to database"
        onPointerDown={stopEventPropagation}
        onClick={() => runtime.restoreBox(shapeId)}
        className="inline-flex items-center gap-1 rounded-md bg-red-500/90 px-1.5 py-1 text-white hover:bg-red-500"
      >
        <RotateCcw className="size-3" />
        Restore
      </button>
    </div>
  );
}
