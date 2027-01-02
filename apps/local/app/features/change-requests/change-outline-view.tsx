import { useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ChevronRight } from "lucide-react";
import type { TreeSnapshot } from "@cvm/core/services/tree-diff";
import { cn } from "@/lib/utils";
import {
  changeOutline,
  type OutlineDependency,
  type OutlineGoal,
  type OutlineLesson,
  type OutlineSection,
} from "./change-outline";
import {
  hasDetail,
  ItemDetail,
  Legend,
  StatusLetter,
  SummaryCards,
} from "./change-outline-parts";

interface Layout {
  readonly id: string;
  readonly name: string;
  readonly compact: boolean;
  readonly letterAtEnd: boolean;
  readonly context: boolean;
  readonly sidebar: boolean;
  readonly panel: boolean;
}

export const LAYOUTS: readonly Layout[] = [
  {
    id: "1",
    name: "Outline",
    compact: false,
    letterAtEnd: false,
    context: false,
    sidebar: false,
    panel: false,
  },
  {
    id: "2",
    name: "Compact",
    compact: true,
    letterAtEnd: false,
    context: true,
    sidebar: false,
    panel: false,
  },
  {
    id: "3",
    name: "Sidebar",
    compact: false,
    letterAtEnd: true,
    context: false,
    sidebar: true,
    panel: false,
  },
  {
    id: "4",
    name: "Side panel",
    compact: false,
    letterAtEnd: false,
    context: true,
    sidebar: false,
    panel: true,
  },
];

const LAYOUT_PARAM = "layout";

const toggled = (set: ReadonlySet<string>, key: string) => {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
};

function LayoutSwitcher({ current }: { current: Layout }) {
  const [params, setParams] = useSearchParams();
  return (
    <div
      role="radiogroup"
      aria-label="Layout"
      className="inline-flex items-center gap-0.5 rounded-md border p-0.5 text-xs"
    >
      {LAYOUTS.map((l) => (
        <button
          key={l.id}
          type="button"
          role="radio"
          aria-checked={l.id === current.id}
          onClick={() => {
            const next = new URLSearchParams(params);
            next.set(LAYOUT_PARAM, l.id);
            setParams(next, { replace: true, preventScrollReset: true });
          }}
          className={cn(
            "rounded px-2 py-0.5 text-muted-foreground hover:text-foreground",
            l.id === current.id && "bg-muted text-foreground"
          )}
        >
          {l.name}
        </button>
      ))}
    </div>
  );
}

function RowLine({
  layout,
  letter,
  open,
  onClick,
  label,
  className,
  children,
  aside,
}: {
  layout: Layout;
  letter: OutlineGoal["letter"];
  open: boolean | null;
  onClick: (() => void) | null;
  label: string;
  className?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  const body = (
    <>
      {open === null ? (
        <span className="inline-block w-3.5 shrink-0" />
      ) : (
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground/60 transition-transform",
            open && "rotate-90"
          )}
        />
      )}
      {!layout.letterAtEnd && <StatusLetter letter={letter} />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {aside !== undefined && (
        <span className="shrink-0 text-xs text-muted-foreground">{aside}</span>
      )}
      {layout.letterAtEnd && <StatusLetter letter={letter} />}
    </>
  );
  const rowClass = cn(
    "flex w-full items-center gap-2 rounded px-1 text-left transition-colors",
    layout.compact ? "py-0.5" : "py-1",
    onClick !== null && "hover:bg-muted/50",
    className
  );
  if (onClick === null)
    return (
      <div aria-label={label} className={rowClass}>
        {body}
      </div>
    );
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open ?? undefined}
      onClick={onClick}
      className={rowClass}
    >
      {body}
    </button>
  );
}

interface TreeState {
  readonly layout: Layout;
  readonly open: ReadonlySet<string>;
  readonly selected: string | null;
  readonly toggle: (key: string) => void;
  readonly select: (key: string) => void;
}

function DependencyRow({
  tree,
  dep,
}: {
  tree: TreeState;
  dep: OutlineDependency;
}) {
  return (
    <RowLine
      layout={tree.layout}
      letter={dep.letter}
      open={null}
      onClick={null}
      label={`${dep.dependent.title} needs ${dep.prerequisite.title}`}
      className="text-xs text-muted-foreground"
      aside={dep.prerequisite.path}
    >
      needs{" "}
      <span
        className={cn(
          "text-foreground/90",
          dep.letter === "D" && "line-through"
        )}
      >
        {dep.prerequisite.title}
      </span>
    </RowLine>
  );
}

function GoalRow({ tree, goal }: { tree: TreeState; goal: OutlineGoal }) {
  const open = tree.layout.panel
    ? tree.selected === goal.key
    : tree.open.has(goal.key);
  return (
    <div className="ml-5">
      <RowLine
        layout={tree.layout}
        letter={goal.letter}
        open={open}
        onClick={() =>
          tree.layout.panel ? tree.select(goal.key) : tree.toggle(goal.key)
        }
        label={`Learning Goal ${goal.title}`}
        className={cn("text-sm", tree.layout.panel && open && "bg-muted/60")}
        aside={goal.priority === null ? undefined : `P${goal.priority}`}
      >
        <span className={cn(goal.letter === "D" && "line-through")}>
          {goal.title}
        </span>
      </RowLine>
      {!tree.layout.panel && open && (
        <div className="my-1 ml-6">
          <ItemDetail item={goal} />
        </div>
      )}
      {goal.dependencies.length > 0 && (
        <div className="ml-5">
          {goal.dependencies.map((d) => (
            <DependencyRow key={d.key} tree={tree} dep={d} />
          ))}
        </div>
      )}
    </div>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function LessonRow({
  tree,
  lesson,
}: {
  tree: TreeState;
  lesson: OutlineLesson;
}) {
  const open = tree.open.has(lesson.key);
  const expandable = lesson.goals.length > 0 || hasDetail(lesson);
  const changed = lesson.goals.length;
  return (
    <div className={cn(!lesson.touched && "opacity-60")}>
      <RowLine
        layout={tree.layout}
        letter={lesson.letter}
        open={expandable ? open : null}
        onClick={
          expandable
            ? () => {
                tree.toggle(lesson.key);
                if (tree.layout.panel && hasDetail(lesson))
                  tree.select(lesson.key);
              }
            : null
        }
        label={`Lesson ${lesson.title}`}
        className="text-sm text-foreground/90"
        aside={
          changed > 0
            ? `${plural(changed, "goal")} changed`
            : lesson.unchangedGoals > 0
              ? plural(lesson.unchangedGoals, "goal")
              : undefined
        }
      >
        <span className={cn(lesson.letter === "D" && "line-through")}>
          {lesson.title}
        </span>
      </RowLine>
      {open && (
        <div className={tree.layout.compact ? "pb-0.5" : "pb-1"}>
          {!tree.layout.panel && hasDetail(lesson) && (
            <div className="my-1 ml-6">
              <ItemDetail item={lesson} />
            </div>
          )}
          {lesson.goals.map((g) => (
            <GoalRow key={g.key} tree={tree} goal={g} />
          ))}
          {lesson.goals.length > 0 && lesson.unchangedGoals > 0 && (
            <p className="ml-14 py-0.5 text-xs text-muted-foreground">
              and {plural(lesson.unchangedGoals, "unchanged goal")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function SectionCard({
  tree,
  section,
}: {
  tree: TreeState;
  section: OutlineSection;
}) {
  const { layout } = tree;
  const lessons = layout.context
    ? section.lessons
    : section.lessons.filter((l) => l.touched);
  const hidden = section.lessons.length - lessons.length;
  const detail = hasDetail(section);
  const open = tree.open.has(section.key);
  return (
    <section
      aria-label={`Section ${section.title}`}
      className={cn(
        "rounded-lg border bg-card",
        !section.touched && "opacity-60"
      )}
    >
      <div
        className={cn(
          "border-b bg-muted/30",
          layout.compact ? "px-2 py-1" : "px-3 py-2"
        )}
      >
        <RowLine
          layout={layout}
          letter={section.letter}
          open={detail ? open : null}
          onClick={
            detail
              ? () =>
                  layout.panel
                    ? tree.select(section.key)
                    : tree.toggle(section.key)
              : null
          }
          label={`Section ${section.title}`}
          className={
            layout.compact ? "text-sm font-semibold" : "text-base font-semibold"
          }
          aside={plural(section.lessons.length, "Lesson")}
        >
          <span className={cn(section.letter === "D" && "line-through")}>
            {section.title}
          </span>
        </RowLine>
        {!layout.panel && detail && open && (
          <div className="mt-1 ml-6">
            <ItemDetail item={section} />
          </div>
        )}
      </div>
      <div className={layout.compact ? "px-2 py-0.5" : "px-3 py-1.5"}>
        {lessons.map((l) => (
          <LessonRow key={l.key} tree={tree} lesson={l} />
        ))}
        {hidden > 0 && (
          <p className="py-0.5 pl-[3.25rem] text-xs text-muted-foreground">
            {plural(hidden, "unchanged Lesson")}
          </p>
        )}
      </div>
    </section>
  );
}

const findItem = (
  sections: readonly OutlineSection[],
  unassigned: readonly OutlineGoal[],
  key: string | null
) => {
  if (key === null) return undefined;
  for (const s of sections) {
    if (s.key === key) return s;
    for (const l of s.lessons) {
      if (l.key === key) return l;
      const g = l.goals.find((x) => x.key === key);
      if (g !== undefined) return g;
    }
  }
  return unassigned.find((g) => g.key === key);
};

export function ChangesAgainstMain({
  main,
  merged,
}: {
  main: TreeSnapshot;
  merged: TreeSnapshot;
}) {
  const [params] = useSearchParams();
  const layout =
    LAYOUTS.find((l) => l.id === params.get(LAYOUT_PARAM)) ?? LAYOUTS[0];
  const outline = useMemo(() => changeOutline(main, merged), [main, merged]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  if (layout === undefined) return null;
  const tree: TreeState = {
    layout,
    open,
    selected,
    toggle: (key) => setOpen(toggled(open, key)),
    select: setSelected,
  };
  const sections = layout.context
    ? outline.sections
    : outline.sections.filter((s) => s.touched);
  const loose = outline.unassigned.filter((g) => layout.context || g.touched);
  const untouched = outline.sections.length - sections.length;
  const nothing =
    !outline.sections.some((s) => s.touched) &&
    !outline.unassigned.some((g) => g.touched);
  const picked = findItem(outline.sections, outline.unassigned, selected);

  const treeView = nothing ? (
    <p className="text-sm text-muted-foreground">
      No changes to Sections, Lessons, Learning Goals or Dependencies.
    </p>
  ) : (
    <div className={layout.compact ? "space-y-2" : "space-y-3"}>
      {sections.map((s) => (
        <SectionCard key={s.key} tree={tree} section={s} />
      ))}
      {untouched > 0 && (
        <p className="text-xs text-muted-foreground">
          {plural(untouched, "unchanged Section")}
        </p>
      )}
      {loose.length > 0 && (
        <section
          aria-label="Learning Goals in no Lesson"
          className="rounded-lg border bg-card"
        >
          <div className="border-b bg-muted/30 px-3 py-2 text-sm font-semibold">
            Learning Goals in no Lesson
          </div>
          <div className="px-3 py-1.5">
            {loose.map((g) => (
              <GoalRow key={g.key} tree={tree} goal={g} />
            ))}
          </div>
        </section>
      )}
    </div>
  );

  return (
    <section aria-label="Changes against main" className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Changes against main</h2>
        <LayoutSwitcher current={layout} />
      </div>
      {layout.sidebar ? (
        <div className="grid grid-cols-[13rem_1fr] items-start gap-4">
          <aside className="sticky top-0 space-y-3">
            <SummaryCards outline={outline} stacked />
            <Legend className="flex-col" />
          </aside>
          {treeView}
        </div>
      ) : (
        <>
          <SummaryCards outline={outline} />
          <Legend className="mb-3 mt-2" />
          {layout.panel ? (
            <div className="grid grid-cols-[1fr_22rem] items-start gap-4">
              {treeView}
              <aside aria-label="Detail" className="sticky top-0">
                {picked === undefined ? (
                  <p className="rounded-md border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
                    Pick a changed row to see its detail.
                  </p>
                ) : (
                  <ItemDetail item={picked} heading />
                )}
              </aside>
            </div>
          ) : (
            treeView
          )}
        </>
      )}
    </section>
  );
}
