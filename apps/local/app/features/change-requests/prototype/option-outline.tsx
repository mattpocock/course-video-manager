import { useState } from "react";
import {
  goalIsInteresting,
  lessonDeps,
  lessonTally,
  type Model,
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
  STATUS_BORDER,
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

function GoalRow({
  goal,
  open,
  onToggle,
}: {
  goal: PGoal;
  open: boolean;
  onToggle: () => void;
}) {
  const depChanges = goal.needs.filter((d) => d.change !== null);
  return (
    <div className={`ml-6 border-l-2 ${STATUS_BORDER[goal.status]} py-1 pl-2`}>
      <button
        type="button"
        className="w-full text-left text-sm"
        onClick={onToggle}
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
      {depChanges.length > 0 && (
        <div className="ml-4 mt-0.5 flex flex-wrap gap-1">
          {depChanges.map((d) => (
            <span
              key={d.goal.lineageId}
              className={`rounded-full border px-2 text-[11px] ${d.change === "added" ? "border-green-500/50 text-green-500" : "border-red-500/50 text-red-500"}`}
            >
              {d.change === "added" ? "+" : "−"} needs → {d.goal.title}
            </span>
          ))}
        </div>
      )}
      {open && (
        <div className="mt-2">
          <GoalDetail goal={goal} />
        </div>
      )}
    </div>
  );
}

function LessonRow({ model, lesson }: { model: Model; lesson: PLesson }) {
  const [open, setOpen] = useState(false);
  const [openGoals, setOpenGoals] = useState<ReadonlySet<string>>(new Set());
  const interesting = lesson.goals.filter(goalIsInteresting);
  const quiet = lesson.goals.length - interesting.length;
  const deps = lessonDeps(model, lesson.lineageId);
  const depTally = {
    added: deps.filter((d) => d.change === "added").length,
    removed: deps.filter((d) => d.change === "removed").length,
  };
  const touched =
    lesson.status !== "unchanged" ||
    interesting.length > 0 ||
    lesson.movedOut.length > 0;
  return (
    <div
      className={`border-l-4 ${lesson.status === "unchanged" ? "border-transparent" : STATUS_BORDER[lesson.status]}`}
    >
      <button
        type="button"
        className={`flex w-full items-center px-3 py-1.5 text-left text-sm hover:bg-muted/50 ${touched ? "" : "opacity-60"}`}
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
        <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <Dots goals={lesson.goals} />
          {lesson.goals.length} goals
          <TallyText t={lessonTally(lesson)} />
          {deps.length > 0 && (
            <span>
              deps <TallyText t={depTally} />
            </span>
          )}
        </span>
      </button>
      {open && (
        <div className="pb-2 pr-3">
          {(lesson.changed || lesson.moved !== null) && (
            <div className="my-2 ml-6">
              <LessonDetail lesson={lesson} />
            </div>
          )}
          {interesting.map((g) => (
            <GoalRow
              key={g.lineageId}
              goal={g}
              open={openGoals.has(g.lineageId)}
              onToggle={() => setOpenGoals(toggle(openGoals, g.lineageId))}
            />
          ))}
          {lesson.movedOut.map((g) => (
            <p
              key={g.lineageId}
              className="ml-10 py-1 text-sm text-muted-foreground"
            >
              → {g.title}{" "}
              <span className="rounded bg-blue-500/15 px-1.5 text-[11px] font-semibold text-blue-500">
                moved out to {g.moved?.to ?? g.path}
              </span>
            </p>
          ))}
          {quiet > 0 && (
            <p className="ml-10 py-1 text-xs italic text-muted-foreground">
              {quiet} unchanged goal{quiet === 1 ? "" : "s"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function OptionOutline({ model }: { model: Model }) {
  const [openGoals, setOpenGoals] = useState<ReadonlySet<string>>(new Set());
  const loose = model.unassigned.filter(goalIsInteresting);
  return (
    <div>
      <SummaryCards model={model} bars />
      <p className="mb-3 text-xs text-muted-foreground">
        <span className="text-green-500">+ added</span> ·{" "}
        <span className="text-red-500">− archived / removed</span> ·{" "}
        <span className="text-amber-500">~ changed</span> ·{" "}
        <span className="text-blue-500">↕ moved</span> · click a Lesson or goal
        to open it
      </p>
      <div className="overflow-hidden rounded-md border border-border">
        {model.sections.map((s) => (
          <div key={s.lineageId}>
            <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-sm">
              <span
                className="inline-block size-2.5 rounded-sm"
                style={{ background: s.colour }}
              />
              <span className="text-xs text-muted-foreground">section</span>
              <span
                className={`font-semibold ${s.status === "archived" ? "line-through" : ""}`}
              >
                {s.title}
              </span>
              <StatusBadges item={s} />
              <span className="ml-auto text-xs text-muted-foreground">
                {s.lessons.length} lessons
              </span>
            </div>
            {(s.changed || s.moved !== null) && (
              <div className="p-2">
                <SectionDetail section={s} />
              </div>
            )}
            {s.lessons.map((l) => (
              <LessonRow key={l.lineageId} model={model} lesson={l} />
            ))}
          </div>
        ))}
        {loose.length > 0 && (
          <div>
            <div className="border-b border-border bg-muted/40 px-3 py-2 text-sm font-semibold">
              Goals in no Lesson
            </div>
            {loose.map((g) => (
              <GoalRow
                key={g.lineageId}
                goal={g}
                open={openGoals.has(g.lineageId)}
                onToggle={() => setOpenGoals(toggle(openGoals, g.lineageId))}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
