import { useEffect, useRef, useState } from "react";
import { useValue } from "tldraw";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  GripVertical,
  LayoutList,
  Plus,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { CreateSectionModal } from "@/components/create-section-modal";
import { ActionMenuContent } from "@/features/action-menu/action-menu";
import { STANDARD_ACTIONS } from "@/features/action-menu/standard-actions";
import { cn } from "@/lib/utils";
import { after } from "@/packages/clock";
import type { NewSection } from "@/packages/planning-diagram/store";
import type { PlanningRuntime } from "./planning-runtime";
import { PriorityBadge } from "./priority-badge";
import { GoalDescriptionInput } from "./goal-description-input";
import type { TrayFolding } from "./tray-folding";
import {
  SECTION_COLOURS,
  SECTION_COLOUR_NAMES,
  type SectionColourName,
} from "./section-colours";

export const GOAL_DRAG_TYPE = "application/x-cvm-learning-goal";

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
      const unplaced = runtime.drift.get().unplacedGoals;
      return {
        unplacedCount: unplaced.length,
        sections: sections.map((section) => ({
          section,
          colourName: runtime.colourOf(section.id),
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
  const [describingGoalId, setDescribingGoalId] = useState<string | null>(null);
  const describingFromMenu = useRef(false);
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
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pt-3 pb-20 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-zinc-700">
        {view.sections.map(
          ({ section, colourName, total, unplaced }, index) => {
            const isFolded = folded.has(section.id);
            const sectionName = section.title || "Untitled Section";
            return (
              <section key={section.id} className="space-y-1.5">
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
                          className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-100"
                          onDoubleClick={() => setRenamingSectionId(section.id)}
                        >
                          {sectionName}
                        </h3>
                      )}
                      <span className="text-[11px] text-zinc-500 tabular-nums">
                        {total - unplaced.length}/{total}
                      </span>
                      <button
                        type="button"
                        title="New learning goal in this Section"
                        onClick={() => runtime.createGoal(section.id)}
                        className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                      >
                        <Plus className="size-4" />
                      </button>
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
                            folding.foldAll(
                              view.sections.map(({ section }) => section.id)
                            ),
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
                          label: "Add Section Before",
                          opensDialog: true,
                          onSelect: () =>
                            setNewSection({
                              adjacentSectionId: section.id,
                              position: "before",
                            }),
                        },
                        {
                          ...STANDARD_ACTIONS.add,
                          label: "Add Section After",
                          opensDialog: true,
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
                          onSelect: () => runtime.moveSection(section.id, "up"),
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
                {!isFolded &&
                  unplaced.map((goal) => (
                    <div key={goal.id} className="space-y-1">
                      <ContextMenu>
                        <ContextMenuTrigger asChild>
                          <button
                            type="button"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(GOAL_DRAG_TYPE, goal.id);
                              e.dataTransfer.effectAllowed = "copy";
                            }}
                            onClick={() => runtime.placeGoal(goal.id)}
                            title="Click to place in view, or drag onto the canvas"
                            className="group flex w-full cursor-grab items-start gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-left text-[13px] leading-snug text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800 active:cursor-grabbing"
                          >
                            <GripVertical className="mt-0.5 size-3.5 shrink-0 text-zinc-600 group-hover:text-zinc-400" />
                            <span className="min-w-0 flex-1 break-words">
                              {goal.title || "Untitled goal"}
                            </span>
                            <PriorityBadge priority={goal.priority} />
                          </button>
                        </ContextMenuTrigger>
                        <ActionMenuContent
                          menu="context"
                          onCloseAutoFocus={(e) => {
                            if (!describingFromMenu.current) return;
                            describingFromMenu.current = false;
                            e.preventDefault();
                          }}
                          groups={{
                            edit: [
                              {
                                ...STANDARD_ACTIONS.edit,
                                label: "Edit Description",
                                opensDialog: true,
                                onSelect: () => {
                                  describingFromMenu.current = true;
                                  setDescribingGoalId(goal.id);
                                },
                              },
                            ],
                            danger: [
                              {
                                ...STANDARD_ACTIONS.delete,
                                label: "Delete Learning Goal",
                                opensDialog: true,
                                onSelect: () =>
                                  runtime.requestUnplacedDeletion([goal.id]),
                              },
                            ],
                          }}
                        />
                      </ContextMenu>
                      {describingGoalId === goal.id && (
                        <GoalDescriptionInput
                          description={goal.description ?? ""}
                          onSave={(value) =>
                            runtime.setDescription(goal.id, value)
                          }
                          onDone={() => setDescribingGoalId(null)}
                        />
                      )}
                    </div>
                  ))}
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
