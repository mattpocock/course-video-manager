import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { TreeSnapshot } from "@cvm/core/services/tree-diff";
import { cn } from "@/lib/utils";
import { PriorityBadge } from "@/features/course-view/section-learning-goals";
import {
  changeOutline,
  type Letter,
  type OutlineGoal,
  type OutlineLesson,
  type OutlineSection,
} from "./change-outline";
import {
  hasDetail,
  ItemDetail,
  StatusLetter,
  SummaryCards,
} from "./change-outline-parts";

const toggled = (set: ReadonlySet<string>, key: string) => {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function RowLine({
  letter,
  open,
  onClick,
  label,
  className,
  children,
  aside,
}: {
  letter: Letter | null;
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
      <StatusLetter letter={letter} />
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      {aside !== undefined && (
        <span className="shrink-0 text-xs text-muted-foreground">{aside}</span>
      )}
    </>
  );
  const rowClass = cn(
    "flex w-full items-center gap-2 rounded px-1 py-1 text-left transition-colors",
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
  readonly open: ReadonlySet<string>;
  readonly toggle: (key: string) => void;
}

function Title({ letter, title }: { letter: Letter | null; title: string }) {
  return (
    <span className={cn("truncate", letter === "D" && "line-through")}>
      {title}
    </span>
  );
}

function GoalRow({ tree, goal }: { tree: TreeState; goal: OutlineGoal }) {
  const open = tree.open.has(goal.key);
  return (
    <div className="ml-5">
      <RowLine
        letter={goal.letter}
        open={open}
        onClick={() => tree.toggle(goal.key)}
        label={`Learning Goal ${goal.title}`}
        className="text-sm"
      >
        {goal.priority !== null && <PriorityBadge priority={goal.priority} />}
        <Title letter={goal.letter} title={goal.title} />
      </RowLine>
      {open && (
        <div className="my-1 ml-6">
          <ItemDetail item={goal} />
        </div>
      )}
    </div>
  );
}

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
    <div>
      <RowLine
        letter={lesson.letter}
        open={expandable ? open : null}
        onClick={expandable ? () => tree.toggle(lesson.key) : null}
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
        <Title letter={lesson.letter} title={lesson.title} />
      </RowLine>
      {open && (
        <div className="pb-1">
          {hasDetail(lesson) && (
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
  const lessons = section.lessons.filter((l) => l.touched);
  const hidden = section.lessons.length - lessons.length;
  const detail = hasDetail(section);
  const open = tree.open.has(section.key);
  return (
    <section
      aria-label={`Section ${section.title}`}
      className="rounded-lg border bg-card"
    >
      <div className="border-b bg-muted/30 px-3 py-2">
        <RowLine
          letter={section.letter}
          open={detail ? open : null}
          onClick={detail ? () => tree.toggle(section.key) : null}
          label={`Section ${section.title}`}
          className="text-base font-semibold"
          aside={plural(section.lessons.length, "Lesson")}
        >
          <Title letter={section.letter} title={section.title} />
        </RowLine>
        {detail && open && (
          <div className="mt-1 ml-6">
            <ItemDetail item={section} />
          </div>
        )}
      </div>
      <div className="px-3 py-1.5">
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

export function ChangesAgainstMain({
  main,
  merged,
}: {
  main: TreeSnapshot;
  merged: TreeSnapshot;
}) {
  const outline = useMemo(() => changeOutline(main, merged), [main, merged]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const tree: TreeState = {
    open,
    toggle: (key) => setOpen(toggled(open, key)),
  };
  const sections = outline.sections.filter((s) => s.touched);
  const untouched = outline.sections.length - sections.length;
  return (
    <section aria-label="Changes against main" className="mb-6">
      <h2 className="mb-3 text-lg font-semibold">Changes against main</h2>
      <SummaryCards outline={outline} />
      <div className="mt-3 space-y-3">
        {sections.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No changes to Sections, Lessons or Learning Goals.
          </p>
        ) : (
          sections.map((s) => (
            <SectionCard key={s.key} tree={tree} section={s} />
          ))
        )}
        {sections.length > 0 && untouched > 0 && (
          <p className="text-xs text-muted-foreground">
            {plural(untouched, "unchanged Section")}
          </p>
        )}
      </div>
    </section>
  );
}
