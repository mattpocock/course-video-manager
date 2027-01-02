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
import { resolveLessonMove, type LessonDrop } from "@/packages/lesson-reorder";
import { useLessonReorderDrag } from "@/packages/lesson-reorder/sortable";
import type { PlanningLesson } from "@/packages/planning-diagram/store";
import type { PlanningRuntime } from "./planning-runtime";

const OVERLAY_ATTRIBUTE = "data-tray-lesson-overlay";

interface TrayLessonDragState {
  dropIndicator: LessonDrop | null;
}

const TrayLessonDragContext = createContext<TrayLessonDragState>({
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

  const drag = useLessonReorderDrag<PlanningLesson>({
    sections,
    selectedLessonIds: null,
    onMove: (move) => runtime.moveLessons(move),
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
        value={{ dropIndicator: drag.dropIndicator }}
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
