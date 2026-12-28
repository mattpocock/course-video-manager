import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  PointerSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useValue } from "tldraw";
import { toast } from "@/components/ui/toast";
import {
  resolveLessonMove,
  undoLessonMove,
  type LessonDrop,
  type LessonMove,
} from "@/packages/lesson-reorder";
import { useLessonReorderDrag } from "@/packages/lesson-reorder/sortable";
import type { PlanningLesson } from "@/packages/planning-diagram/store";
import {
  applyLessonMove,
  orderFlagChange,
  orderFlagDelta,
  type OrderFlagDelta,
} from "./order-flag-preview";
import type { PlanningRuntime } from "./planning-runtime";

const OVERLAY_ATTRIBUTE = "data-tray-lesson-overlay";

interface TrayLessonDragState {
  dragging: boolean;
  dropIndicator: LessonDrop | null;
}

const TrayLessonDragContext = createContext<TrayLessonDragState>({
  dragging: false,
  dropIndicator: null,
});

export const useTrayLessonDrag = () => useContext(TrayLessonDragContext);

export function TrayLessonDrag({
  runtime,
  children,
}: {
  runtime: PlanningRuntime;
  children: ReactNode;
}) {
  const sections = useValue(
    "planning-diagram: tray lesson order",
    () => {
      const { sections, lessons } = runtime.state.get();
      return sections.map((section) => ({
        id: section.id,
        lessons: lessons.filter((l) => l.sectionId === section.id),
      }));
    },
    [runtime]
  );
  const trayRef = useRef<HTMLDivElement>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const droppedLessonId = useRef<string | null>(null);
  const drag = useLessonReorderDrag<PlanningLesson>({
    sections,
    selectedLessonIds: null,
    onMove: (move) =>
      moveWithUndo(runtime, sections, move, droppedLessonId.current),
    onClearSelection: () => {},
  });

  const lessonId = drag.activeLesson?.id ?? null;
  const drop = drag.dropIndicator;
  useEffect(() => {
    const move =
      lessonId && drop
        ? resolveLessonMove({ sections, lessonId, drop, bulkLessonIds: null })
        : null;
    runtime.previewLessonMove(move);
  }, [runtime, sections, lessonId, drop]);
  useEffect(() => () => runtime.previewLessonMove(null), [runtime]);

  const inTray: CollisionDetection = (args) => {
    const tray = trayRef.current?.getBoundingClientRect();
    const at = args.pointerCoordinates;
    if (
      !tray ||
      !at ||
      at.x < tray.left ||
      at.x > tray.right ||
      at.y < tray.top ||
      at.y > tray.bottom
    )
      return [];
    return closestCenter(args);
  };

  const onDragEnd = (event: DragEndEvent) => {
    droppedLessonId.current = String(event.active.id);
    if (!event.over) {
      const client = dropPoint(event);
      if (client && isOnCanvas(client)) {
        runtime.dropLessonOnCanvas(String(event.active.id), client);
      }
    }
    drag.onDragEnd(event);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={inTray}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={drag.onDragStart}
      onDragOver={drag.onDragOver}
      onDragMove={drag.onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={drag.onDragCancel}
    >
      <TrayLessonDragContext.Provider
        value={{
          dragging: drag.activeLesson !== null,
          dropIndicator: drag.dropIndicator,
        }}
      >
        <div ref={trayRef} className="flex min-h-0 flex-1 flex-col">
          {children}
        </div>
      </TrayLessonDragContext.Provider>
      <DragOverlay style={{ pointerEvents: "none" }}>
        {drag.activeLesson ? (
          <div
            {...{ [OVERLAY_ATTRIBUTE]: "" }}
            className="rounded-lg border border-zinc-600 bg-zinc-900 px-2 py-1.5 text-[13px] font-medium text-zinc-100 shadow-lg"
          >
            {drag.activeLesson.title || "Untitled Lesson"}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function dropPoint(event: DragEndEvent) {
  const start = event.activatorEvent;
  if (!(start instanceof MouseEvent)) return null;
  return {
    x: start.clientX + event.delta.x,
    y: start.clientY + event.delta.y,
  };
}

const isOnCanvas = (client: { x: number; y: number }) => {
  const top = document
    .elementsFromPoint(client.x, client.y)
    .find((el) => el.closest(`[${OVERLAY_ATTRIBUTE}]`) === null);
  return top?.closest(".tl-container") != null;
};

function moveWithUndo(
  runtime: PlanningRuntime,
  sections: readonly { id: string; lessons: readonly PlanningLesson[] }[],
  move: LessonMove,
  lessonId: string | null
) {
  const before = runtime.state.get();
  const undo = undoLessonMove(sections, move);
  applyLessonMove(runtime, move);
  const title =
    before.lessons.find((l) => l.id === lessonId)?.title || "Untitled Lesson";
  toast(
    `Moved “${title}”. ${flagSentence(orderFlagDelta(before, runtime.state.get()))}`,
    {
      duration: UNDO_TOAST_MS,
      action: {
        label: "Undo",
        onClick: () => {
          for (const step of undo) applyLessonMove(runtime, step);
        },
      },
    }
  );
}

const UNDO_TOAST_MS = 8000;

const flagSentence = (delta: OrderFlagDelta) => {
  const change = orderFlagChange(delta);
  return change === "no flag change" ? "No flag change." : `Flags: ${change}.`;
};
