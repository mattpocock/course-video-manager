import { useState } from "react";
import {
  goalIsInteresting,
  lessonTally,
  type Model,
  type PDep,
  type PGoal,
  type PLesson,
} from "./model";
import {
  Caret,
  Dots,
  GoalDetail,
  LessonDetail,
  Pri,
  SectionDetail,
  STATUS_TEXT,
  StatusBadges,
  SummaryCards,
  TallyText,
  toggle,
} from "./parts";

const SIGN = {
  added: "+",
  archived: "−",
  changed: "~",
  moved: "↕",
  unchanged: "·",
} as const;

function Checks({ model, conflicts }: { model: Model; conflicts: number }) {
  const goals = [...model.goals.values()];
  const newGoals = goals.filter((g) => g.status === "added");
  const homeless = newGoals.filter((g) => g.lessonLineage === null);
  const p1 = newGoals.filter((g) => g.priority === 1);
  const archivedLessons = [...model.lessons.values()].filter(
    (l) => l.status === "archived"
  );
  const takenGoals = archivedLessons.reduce(
    (n, l) => n + l.mainGoals.length,
    0
  );
  const chips: { ok: boolean | null; text: string }[] = [
    conflicts === 0
      ? { ok: true, text: "No Conflicts with main" }
      : {
          ok: false,
          text: `${conflicts} Conflict${conflicts === 1 ? "" : "s"} with main`,
        },
    homeless.length === 0
      ? { ok: true, text: "Every new goal has a Lesson" }
      : {
          ok: false,
          text: `${homeless.length} new goal${homeless.length === 1 ? "" : "s"} in no Lesson`,
        },
  ];
  if (newGoals.length > 0)
    chips.push({
      ok: null,
      text: `${p1.length} of ${newGoals.length} new goals are P1`,
    });
  if (archivedLessons.length > 0)
    chips.push({
      ok: false,
      text: `${archivedLessons.length} Lesson${archivedLessons.length === 1 ? "" : "s"} archived, taking ${takenGoals} goal${takenGoals === 1 ? "" : "s"} with ${archivedLessons.length === 1 ? "it" : "them"}`,
    });
  if (model.counts.deps.removed > 0)
    chips.push({
      ok: false,
      text: `${model.counts.deps.removed} dependenc${model.counts.deps.removed === 1 ? "y" : "ies"} removed`,
    });
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {chips.map((c) => (
        <span
          key={c.text}
          className={`rounded border px-2.5 py-1 text-xs ${c.ok === true ? "border-green-500/50 text-green-500" : c.ok === false ? "border-amber-500/50 text-amber-500" : "border-border"}`}
        >
          {c.ok === true ? "✓ " : c.ok === false ? "! " : ""}
          {c.text}
        </span>
      ))}
    </div>
  );
}

function GoalLine({ goal }: { goal: PGoal }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ml-5">
      <button
        type="button"
        className="w-full py-0.5 text-left text-sm"
        onClick={() => setOpen(!open)}
      >
        <Caret open={open} />
        <span className={`mr-1.5 font-bold ${STATUS_TEXT[goal.status]}`}>
          {SIGN[goal.status]}
        </span>
        <span className={goal.status === "archived" ? "line-through" : ""}>
          {goal.title}
        </span>
        <Pri p={goal.priority} />
        {goal.changed && goal.status !== "added" && (
          <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 text-[11px] font-semibold text-amber-500">
            {goal.fields.map((f) => f.name).join(", ")}
          </span>
        )}
        {goal.moved?.how === "parent" && (
          <span className="ml-1.5 rounded bg-blue-500/15 px-1.5 text-[11px] font-semibold text-blue-500">
            from {goal.moved.from}
          </span>
        )}
      </button>
      {open && (
        <div className="my-2">
          <GoalDetail goal={goal} />
        </div>
      )}
    </div>
  );
}

function LessonLine({ lesson }: { lesson: PLesson }) {
  const [open, setOpen] = useState(false);
  const goals = lesson.goals.filter(goalIsInteresting);
  return (
    <div className="border-t border-border">
      <button
        type="button"
        className="flex w-full items-center px-3 py-2 text-left text-sm hover:bg-muted/50"
        onClick={() => setOpen(!open)}
      >
        <Caret open={open} />
        <span className="mr-2 text-xs text-muted-foreground">lesson</span>
        <span
          className={`font-semibold ${lesson.status === "archived" ? "line-through" : ""}`}
        >
          {lesson.title}
        </span>
        <StatusBadges item={lesson} />
        <span className="ml-2">
          <Dots goals={lesson.goals} />
        </span>
        <span className="ml-auto">
          <TallyText t={lessonTally(lesson)} />
        </span>
      </button>
      {open && (
        <div className="pb-2 pr-3">
          {(lesson.changed || lesson.moved !== null) && (
            <div className="mb-2 ml-5">
              <LessonDetail lesson={lesson} />
            </div>
          )}
          {goals.map((g) => (
            <GoalLine key={g.lineageId} goal={g} />
          ))}
          {goals.length === 0 && (
            <p className="ml-9 text-xs italic text-muted-foreground">
              no goal changes
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function DepPanel({ model }: { model: Model }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const groups = new Map<string, { into: string; deps: PDep[] }>();
  for (const d of model.deps) {
    const k = d.dependent.lessonLineage ?? "";
    const into =
      d.dependent.lessonLineage === null
        ? "no Lesson"
        : (model.lessons.get(k)?.title ?? "?");
    const g = groups.get(k) ?? { into, deps: [] };
    g.deps.push(d);
    groups.set(k, g);
  }
  const lessonTitle = (l: string | null) =>
    l === null ? "no Lesson" : (model.lessons.get(l)?.title ?? "?");
  return (
    <div className="rounded-md border border-border">
      <div className="flex items-center px-3 py-2 text-sm font-semibold">
        Learning Goal Dependencies
        <span className="ml-2 text-xs font-normal text-muted-foreground">
          learned first → then
        </span>
        <span className="ml-auto">
          <TallyText t={model.counts.deps} />
        </span>
      </div>
      {groups.size === 0 && (
        <p className="px-3 pb-3 text-sm text-muted-foreground">
          No dependency changes.
        </p>
      )}
      {[...groups].map(([k, g]) => {
        const from = [
          ...new Set(
            g.deps.map((d) => lessonTitle(d.prerequisite.lessonLineage))
          ),
        ];
        const isOpen = open.has(k);
        return (
          <div key={k} className="border-t border-border">
            <button
              type="button"
              className="flex w-full items-center px-3 py-2 text-left text-sm hover:bg-muted/50"
              onClick={() => setOpen(toggle(open, k))}
            >
              <Caret open={isOpen} />
              <span className="mr-1 text-muted-foreground">into</span>
              <span className="font-semibold">{g.into}</span>
              <span className="ml-2 truncate text-xs text-muted-foreground">
                from {from.join(", ")}
              </span>
              <span className="ml-auto">
                <TallyText
                  t={{
                    added: g.deps.filter((d) => d.change === "added").length,
                    removed: g.deps.filter((d) => d.change === "removed")
                      .length,
                  }}
                />
              </span>
            </button>
            {isOpen && (
              <div className="space-y-1 px-3 pb-3">
                {g.deps.map((d) => (
                  <div
                    key={`${d.prerequisite.lineageId}:${d.dependent.lineageId}`}
                    className={`grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-xs ${d.change === "removed" ? "text-red-400 line-through" : ""}`}
                  >
                    <span className="rounded border border-border px-2 py-1">
                      {d.prerequisite.title}
                      <span className="ml-1 text-muted-foreground">
                        ({lessonTitle(d.prerequisite.lessonLineage)})
                      </span>
                    </span>
                    <span
                      className={
                        d.change === "added" ? "text-green-500" : "text-red-500"
                      }
                    >
                      {d.change === "added" ? "→" : "×"}
                    </span>
                    <span className="rounded border border-border px-2 py-1">
                      {d.dependent.title}
                      <span className="ml-1 text-muted-foreground">
                        ({lessonTitle(d.dependent.lessonLineage)})
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function OptionSummary({
  model,
  conflicts,
}: {
  model: Model;
  conflicts: number;
}) {
  const sections = model.sections.filter(
    (s) =>
      s.status !== "unchanged" ||
      s.lessons.some(
        (l) => l.status !== "unchanged" || l.goals.some(goalIsInteresting)
      )
  );
  const loose = model.unassigned.filter(goalIsInteresting);
  return (
    <div>
      <SummaryCards model={model} />
      <Checks model={model} conflicts={conflicts} />
      <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-4">
        <div className="space-y-3">
          {sections.map((s) => {
            const lessons = s.lessons.filter(
              (l) => l.status !== "unchanged" || l.goals.some(goalIsInteresting)
            );
            const t = { added: 0, archived: 0, changed: 0, moved: 0 };
            for (const l of lessons) {
              for (const g of [l, ...l.goals]) {
                if (g.status === "added") t.added++;
                else if (g.status === "archived") t.archived++;
                else {
                  if (g.changed) t.changed++;
                  if (g.moved !== null) t.moved++;
                }
              }
            }
            return (
              <div
                key={s.lineageId}
                className="rounded-md border border-border"
              >
                <div
                  className="flex items-center gap-2 border-l-4 px-3 py-2 text-sm"
                  style={{ borderLeftColor: s.colour }}
                >
                  <span className="text-xs text-muted-foreground">section</span>
                  <span
                    className={`font-semibold ${s.status === "archived" ? "line-through" : ""}`}
                  >
                    {s.title}
                  </span>
                  <StatusBadges item={s} />
                  <span className="ml-auto">
                    <TallyText t={t} />
                  </span>
                </div>
                {(s.changed || s.moved !== null) && (
                  <div className="p-2">
                    <SectionDetail section={s} />
                  </div>
                )}
                {lessons.map((l) => (
                  <LessonLine key={l.lineageId} lesson={l} />
                ))}
              </div>
            );
          })}
          {loose.length > 0 && (
            <div className="rounded-md border border-border py-2">
              <div className="px-3 pb-1 text-sm font-semibold">
                Goals in no Lesson
              </div>
              {loose.map((g) => (
                <GoalLine key={g.lineageId} goal={g} />
              ))}
            </div>
          )}
          {sections.length === 0 && loose.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No planning changes.
            </p>
          )}
        </div>
        <DepPanel model={model} />
      </div>
    </div>
  );
}
