import { Fragment, useEffect, useRef, useState } from "react";
import { SortableContext, type SortingStrategy } from "@dnd-kit/sortable";
import { useValue } from "tldraw";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  LayoutList,
  Plus,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { AddLessonModal } from "@/components/add-lesson-modal";
import { CreateSectionModal } from "@/components/create-section-modal";
import { ActionMenuContent } from "@/features/action-menu/action-menu";
import { STANDARD_ACTIONS } from "@/features/action-menu/standard-actions";
import { cn } from "@/lib/utils";
import { after } from "@/packages/clock";
import type {
  NewSection,
  PlanningGoal,
} from "@/packages/planning-diagram/store";
import { NO_ORDER_FLAG_CHANGE, orderFlagChange } from "./order-flag-preview";
import type { PlanningRuntime } from "./planning-runtime";
import { NO_LESSON_GROUP, type TrayFolding } from "./tray-folding";
import { TrayGoals } from "./planning-tray-goals";
import { TrayLesson } from "./planning-tray-lessons";
import { trayLessons } from "./tray-lessons";
import { TrayLessonDrag, useTrayLessonDrag } from "./tray-lesson-drag";
import {
  NO_LESSON_COLOUR,
  SECTION_COLOURS,
  SECTION_COLOUR_NAMES,
  type SectionColourName,
} from "./section-colours";

export { GOAL_DRAG_TYPE } from "./planning-tray-goals";
export { LESSON_DRAG_TYPE } from "./planning-tray-lessons";

export function PlanningTray({
  runtime,
  folding,
}: {
  runtime: PlanningRuntime;
  folding: TrayFolding;
}) {
  const folded = useValue(
    "planning-diagram: tray folding",
    () => folding.folded.get(),
    [folding]
  );
  const view = useValue(
    "planning-diagram: tray",
    () => {
      const { sections, goals } = runtime.state.get();
      const drift = runtime.drift.get();
      const unplaced = drift.unplacedGoals;
      return {
        unplacedCount: unplaced.length,
        noLesson: {
          total: goals.filter((g) => g.lessonId === null).length,
          unplaced: unplaced.filter((g) => g.lessonId === null),
        },
        sections: sections.map((section) => ({
          section,
          colourName: runtime.colourOf(section.id) ?? "slate",
          total: goals.filter((g) => g.sectionId === section.id).length,
          unplaced: unplaced.filter((g) => g.sectionId === section.id),
        })),
      };
    },
    [runtime]
  );
  const [placeOfSectionBeingNamed, setNewSection] = useState<Omit<
    NewSection,
    "title"
  > | null>(null);
  const [renamingSectionId, setRenamingSectionId] = useState<string | null>(
    null
  );
  const [addingLessonTo, setAddingLessonTo] = useState<string | null>(null);
  const lastSectionId = view.sections.at(-1)?.section.id;

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 text-zinc-200">
      <div className="flex items-center gap-2 border-b border-zinc-800 px-4 py-3">
        <h2 className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">
          Unplaced goals
        </h2>
        {view.unplacedCount > 0 && (
          <button
            type="button"
            onClick={() => runtime.placeMissingGoals()}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
            title="Place every unplaced goal in a tidy column"
          >
            <LayoutList className="size-3.5" />
            Place all
          </button>
        )}
      </div>
      <TrayLessonDrag runtime={runtime}>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pt-3 pb-20 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-zinc-700">
          <NoLessonGroup
            runtime={runtime}
            folding={folding}
            folded={folded.has(NO_LESSON_GROUP)}
            total={view.noLesson.total}
            unplaced={view.noLesson.unplaced}
          />
          {view.sections.map(
            ({ section, colourName, total, unplaced }, index) => {
              const isFolded = folded.has(section.id);
              const sectionName = section.title || "Untitled Section";
              return (
                <section
                  key={section.id}
                  aria-label={sectionName}
                  className="space-y-1.5"
                >
                  <ContextMenu>
                    <ContextMenuTrigger asChild>
                      <div
                        className="flex cursor-pointer items-center gap-2 px-1"
                        onClick={(e) => {
                          if (isFromAControl(e.target)) return;
                          folding.toggle(section.id);
                        }}
                      >
                        <button
                          type="button"
                          aria-label={`${isFolded ? "Unfold" : "Fold"} ${sectionName}`}
                          aria-expanded={!isFolded}
                          onClick={() => folding.toggle(section.id)}
                          className="-mr-1 rounded text-zinc-500 hover:text-zinc-200"
                        >
                          {isFolded ? (
                            <ChevronRight className="size-3.5" />
                          ) : (
                            <ChevronDown className="size-3.5" />
                          )}
                        </button>
                        <ColourSwatch
                          colourName={colourName}
                          onPick={(colour) =>
                            runtime.setSectionColour(section.id, colour)
                          }
                        />
                        {renamingSectionId === section.id ? (
                          <SectionTitleInput
                            title={section.title}
                            onDone={(title) => {
                              setRenamingSectionId(null);
                              if (title !== null && title !== section.title)
                                runtime.renameSection(section.id, title);
                            }}
                          />
                        ) : (
                          <h3
                            className="min-w-0 flex-1 text-sm font-medium break-words text-zinc-100"
                            onDoubleClick={() =>
                              setRenamingSectionId(section.id)
                            }
                          >
                            {sectionName}
                          </h3>
                        )}
                        <span className="text-[11px] text-zinc-500 tabular-nums">
                          {total - unplaced.length}/{total}
                        </span>
                      </div>
                    </ContextMenuTrigger>
                    <ActionMenuContent
                      menu="context"
                      groups={{
                        open: [
                          {
                            label: "Fold All",
                            icon: ChevronsDownUp,
                            onSelect: () =>
                              folding.foldAll([
                                NO_LESSON_GROUP,
                                ...view.sections.map(
                                  ({ section }) => section.id
                                ),
                              ]),
                          },
                          {
                            label: "Unfold All",
                            icon: ChevronsUpDown,
                            onSelect: () => folding.unfoldAll(),
                          },
                        ],
                        edit: [
                          {
                            ...STANDARD_ACTIONS.rename,
                            label: "Rename Section",
                            onSelect: () => setRenamingSectionId(section.id),
                          },
                        ],
                        create: [
                          {
                            ...STANDARD_ACTIONS.add,
                            label: "Add Lesson",
                            onSelect: () => setAddingLessonTo(section.id),
                          },
                          {
                            ...STANDARD_ACTIONS.add,
                            label: "Add Section Before",
                            onSelect: () =>
                              setNewSection({
                                adjacentSectionId: section.id,
                                position: "before",
                              }),
                          },
                          {
                            ...STANDARD_ACTIONS.add,
                            label: "Add Section After",
                            onSelect: () =>
                              setNewSection({
                                adjacentSectionId: section.id,
                                position: "after",
                              }),
                          },
                        ],
                        move: [
                          {
                            ...STANDARD_ACTIONS.moveUp,
                            disabled: index === 0,
                            onSelect: () =>
                              runtime.moveSection(section.id, "up"),
                          },
                          {
                            ...STANDARD_ACTIONS.moveDown,
                            disabled: index === view.sections.length - 1,
                            onSelect: () =>
                              runtime.moveSection(section.id, "down"),
                          },
                        ],
                      }}
                    />
                  </ContextMenu>
                  {!isFolded && (
                    <TraySectionLessons
                      runtime={runtime}
                      sectionId={section.id}
                      colourName={colourName}
                    />
                  )}
                </section>
              );
            }
          )}
          <button
            type="button"
            onClick={() =>
              setNewSection(
                lastSectionId === undefined
                  ? {}
                  : { adjacentSectionId: lastSectionId, position: "after" }
              )
            }
            className="inline-flex items-center gap-1 rounded-md px-1 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <Plus className="size-3.5" />
            Add Section
          </button>
        </div>
      </TrayLessonDrag>
      <AddLessonModal
        sectionId={addingLessonTo ?? ""}
        open={addingLessonTo !== null}
        onOpenChange={(open) => {
          if (!open) setAddingLessonTo(null);
        }}
        onAddLesson={({ title }) => {
          if (addingLessonTo === null) return;
          if (folded.has(addingLessonTo)) folding.toggle(addingLessonTo);
          runtime.addLesson(addingLessonTo, title);
        }}
      />
      <CreateSectionModal
        open={placeOfSectionBeingNamed !== null}
        onOpenChange={(open) => {
          if (!open) setNewSection(null);
        }}
        onCreateSection={(title) => {
          if (placeOfSectionBeingNamed)
            runtime.addSection({ ...placeOfSectionBeingNamed, title });
        }}
      />
    </aside>
  );
}

function TraySectionLessons({
  runtime,
  sectionId,
  colourName,
}: {
  runtime: PlanningRuntime;
  sectionId: string;
  colourName: SectionColourName;
}) {
  const { dragging, dropIndicator } = useTrayLessonDrag();
  const rows = useValue(
    "planning-diagram: tray lessons",
    () =>
      trayLessons(sectionId, runtime.state.get().lessons, runtime.drift.get(), {
        everyLesson: dragging,
      }),
    [runtime, sectionId, dragging]
  );
  const lineBefore = (lessonId: string | null) =>
    dropIndicator?.targetSectionId === sectionId &&
    dropIndicator.beforeLessonId === lessonId ? (
      <DropLine runtime={runtime} colourName={colourName} />
    ) : null;
  return (
    <SortableContext
      items={rows.map((row) => row.lesson.id)}
      strategy={rowsStayPutUnderTheDropLine}
    >
      {rows.map(({ lesson, placed, goals }) => (
        <Fragment key={lesson.id}>
          {lineBefore(lesson.id)}
          <TrayLesson
            runtime={runtime}
            lesson={lesson}
            placed={placed}
            goals={goals}
          />
        </Fragment>
      ))}
      {lineBefore(null)}
    </SortableContext>
  );
}

const rowsStayPutUnderTheDropLine: SortingStrategy = () => null;

function DropLine({
  runtime,
  colourName,
}: {
  runtime: PlanningRuntime;
  colourName: SectionColourName;
}) {
  const delta = useValue(
    "planning-diagram: drop line flags",
    () => runtime.orderFlagPreview.get()?.delta ?? NO_ORDER_FLAG_CHANGE,
    [runtime]
  );
  return (
    <div
      role="separator"
      aria-label="Drop here"
      className="relative my-0.5 h-0.5 rounded-full"
      style={{ backgroundColor: SECTION_COLOURS[colourName] }}
    >
      <span
        className={cn(
          "pointer-events-none absolute top-1 right-0 z-10 rounded-md border px-2 py-0.5 text-[11px] whitespace-nowrap",
          delta.added.length > 0
            ? "border-amber-400 bg-amber-950 text-amber-200"
            : delta.cleared.length > 0
              ? "border-green-500 bg-green-950 text-green-200"
              : "border-zinc-700 bg-zinc-800 text-zinc-200"
        )}
      >
        {orderFlagChange(delta)}
      </span>
    </div>
  );
}

function NoLessonGroup({
  runtime,
  folding,
  folded,
  total,
  unplaced,
}: {
  runtime: PlanningRuntime;
  folding: TrayFolding;
  folded: boolean;
  total: number;
  unplaced: readonly PlanningGoal[];
}) {
  return (
    <section aria-label="No Lesson" className="space-y-1.5">
      <div
        className="flex cursor-pointer items-center gap-2 px-1"
        onClick={(e) => {
          if (isFromAControl(e.target)) return;
          folding.toggle(NO_LESSON_GROUP);
        }}
      >
        <button
          type="button"
          aria-label={`${folded ? "Unfold" : "Fold"} No Lesson`}
          aria-expanded={!folded}
          onClick={() => folding.toggle(NO_LESSON_GROUP)}
          className="-mr-1 rounded text-zinc-500 hover:text-zinc-200"
        >
          {folded ? (
            <ChevronRight className="size-3.5" />
          ) : (
            <ChevronDown className="size-3.5" />
          )}
        </button>
        <span
          className="size-3.5 shrink-0 rounded-full"
          style={{ backgroundColor: NO_LESSON_COLOUR }}
        />
        <h3 className="min-w-0 flex-1 text-sm font-medium text-zinc-100">
          No Lesson
        </h3>
        <span className="text-[11px] text-zinc-500 tabular-nums">
          {total - unplaced.length}/{total}
        </span>
        <button
          type="button"
          title="New learning goal"
          onClick={() => runtime.createGoal()}
          className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
        >
          <Plus className="size-4" />
        </button>
      </div>
      {!folded && <TrayGoals runtime={runtime} goals={unplaced} />}
    </section>
  );
}

const isFromAControl = (target: EventTarget) =>
  target instanceof Element && target.closest("button, input") !== null;

function SectionTitleInput({
  title,
  onDone,
}: {
  title: string;
  onDone: (title: string | null) => void;
}) {
  const [value, setValue] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(
    () =>
      after(50, () => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }),
    []
  );
  useEffect(() => {
    const takeKeyBeforeTheCanvas = (e: KeyboardEvent) => {
      const input = inputRef.current;
      if (!input || e.target !== input) return;
      if (e.key !== "Escape" && e.key !== "Enter") return;
      e.stopPropagation();
      e.preventDefault();
      onDoneRef.current(e.key === "Enter" ? input.value.trim() || null : null);
    };
    window.addEventListener("keydown", takeKeyBeforeTheCanvas, {
      capture: true,
    });
    return () =>
      window.removeEventListener("keydown", takeKeyBeforeTheCanvas, {
        capture: true,
      });
  }, []);
  return (
    <input
      ref={inputRef}
      aria-label="Section title"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => e.stopPropagation()}
      className="min-w-0 flex-1 rounded border border-zinc-600 bg-zinc-900 px-1 text-sm font-medium text-zinc-100 outline-none focus:border-zinc-400"
    />
  );
}

function ColourSwatch({
  colourName,
  onPick,
}: {
  colourName: SectionColourName;
  onPick: (colour: SectionColourName) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Change this Section's colour"
          className="size-3.5 shrink-0 rounded-full ring-2 ring-zinc-950 ring-offset-1 ring-offset-zinc-700 hover:ring-offset-zinc-400"
          style={{ backgroundColor: SECTION_COLOURS[colourName] }}
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto border-zinc-700 bg-zinc-900 p-2"
      >
        <div className="grid grid-cols-5 gap-1.5">
          {SECTION_COLOUR_NAMES.map((name) => (
            <button
              key={name}
              type="button"
              title={name}
              onClick={() => onPick(name)}
              className={cn(
                "size-6 rounded-full",
                name === colourName &&
                  "ring-2 ring-white ring-offset-2 ring-offset-zinc-900"
              )}
              style={{ backgroundColor: SECTION_COLOURS[name] }}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
