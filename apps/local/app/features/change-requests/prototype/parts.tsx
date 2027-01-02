import type { ReactNode } from "react";
import {
  priorityLabel,
  wordDiff,
  type DepRef,
  type FieldChange,
  type Model,
  type Move,
  type PGoal,
  type PLesson,
  type PSection,
  type Status,
  type Tally,
} from "./model";

export const STATUS_TEXT: Record<Status, string> = {
  added: "text-green-500",
  archived: "text-red-500",
  changed: "text-amber-500",
  moved: "text-blue-500",
  unchanged: "text-muted-foreground",
};

export const STATUS_BORDER: Record<Status, string> = {
  added: "border-green-500/60",
  archived: "border-red-500/60",
  changed: "border-amber-500/60",
  moved: "border-blue-500/60",
  unchanged: "border-border",
};

export const STATUS_BG: Record<Status, string> = {
  added: "bg-green-500",
  archived: "bg-red-500",
  changed: "bg-amber-500",
  moved: "bg-blue-500",
  unchanged: "bg-muted-foreground/40",
};

const BADGE: Record<Exclude<Status, "unchanged">, string> = {
  added: "bg-green-500/15 text-green-500",
  archived: "bg-red-500/15 text-red-500",
  changed: "bg-amber-500/15 text-amber-500",
  moved: "bg-blue-500/15 text-blue-500",
};

export function Badge({
  kind,
  children,
}: {
  kind: Exclude<Status, "unchanged">;
  children?: ReactNode;
}) {
  return (
    <span
      className={`ml-1.5 rounded px-1.5 py-px text-[11px] font-semibold ${BADGE[kind]}`}
    >
      {children ?? kind}
    </span>
  );
}

export function StatusBadges({
  item,
}: {
  item: { status: Status; changed: boolean; moved: Move | null };
}) {
  if (item.status === "added" || item.status === "archived")
    return <Badge kind={item.status} />;
  return (
    <>
      {item.changed && <Badge kind="changed" />}
      {item.moved !== null && <Badge kind="moved" />}
    </>
  );
}

const PRI: Record<number, string> = {
  1: "bg-red-500/20 text-red-400",
  2: "bg-amber-500/20 text-amber-400",
  3: "bg-sky-500/20 text-sky-400",
};

export function Pri({ p }: { p: number | null }) {
  if (p === null) return null;
  return (
    <span
      className={`ml-1.5 rounded px-1 text-[11px] font-semibold ${PRI[p] ?? "bg-muted"}`}
    >
      {priorityLabel(p)}
    </span>
  );
}

export function Dot({ status }: { status: Status }) {
  return (
    <span
      className={`inline-block size-2 rounded-[2px] ${STATUS_BG[status]}`}
    />
  );
}

export function Dots({ goals }: { goals: readonly PGoal[] }) {
  return (
    <span className="inline-flex flex-wrap gap-0.5 align-middle">
      {goals.map((g) => (
        <Dot key={g.lineageId} status={g.status} />
      ))}
    </span>
  );
}

export function TallyText({ t }: { t: Partial<Tally> & { removed?: number } }) {
  return (
    <span className="font-mono text-xs font-semibold">
      {(t.added ?? 0) > 0 && (
        <span className="ml-1.5 text-green-500">+{t.added}</span>
      )}
      {(t.archived ?? 0) > 0 && (
        <span className="ml-1.5 text-red-500">−{t.archived}</span>
      )}
      {(t.removed ?? 0) > 0 && (
        <span className="ml-1.5 text-red-500">−{t.removed}</span>
      )}
      {(t.changed ?? 0) > 0 && (
        <span className="ml-1.5 text-amber-500">~{t.changed}</span>
      )}
      {(t.moved ?? 0) > 0 && (
        <span className="ml-1.5 text-blue-500">↕{t.moved}</span>
      )}
    </span>
  );
}

export function WordDiff({ before, after }: { before: string; after: string }) {
  return (
    <span className="whitespace-pre-wrap">
      {wordDiff(before, after).map((part, i) =>
        part.kind === "same" ? (
          <span key={i}>{part.text}</span>
        ) : part.kind === "added" ? (
          <span key={i} className="bg-green-500/20 text-green-400">
            {part.text}
          </span>
        ) : (
          <span key={i} className="bg-red-500/20 text-red-400 line-through">
            {part.text}
          </span>
        )
      )}
    </span>
  );
}

const SHORT = new Set(["priority", "optional", "icon", "authoringStatus"]);

export function FieldTable({ fields }: { fields: readonly FieldChange[] }) {
  if (fields.length === 0) return null;
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
        Changed fields
      </h4>
      <table className="w-full text-sm">
        <tbody>
          {fields.map((f) => (
            <tr key={f.name} className="border-t border-border align-top">
              <td className="w-32 py-1.5 pr-3 text-muted-foreground">
                {f.name}
              </td>
              <td className="py-1.5">
                {SHORT.has(f.name) ||
                (f.before.length < 40 &&
                  f.after.length < 40 &&
                  !f.before.includes(" ")) ? (
                  <>
                    <span className="text-red-400">
                      {f.before || "(empty)"}
                    </span>
                    <span className="text-muted-foreground"> → </span>
                    <span className="text-green-400">
                      {f.after || "(empty)"}
                    </span>
                  </>
                ) : (
                  <WordDiff before={f.before} after={f.after} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MoveView({ move }: { move: Move | null }) {
  if (move === null || (move.how === "order" && move.from === "")) {
    if (move !== null)
      return (
        <p className="mt-3 text-sm text-blue-500">
          Moved within its Lesson (order).
        </p>
      );
    return null;
  }
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
        Moved {move.how === "order" ? "(order)" : ""}
      </h4>
      <span className="rounded border border-red-500/50 px-2 py-0.5 text-sm">
        {move.from}
      </span>
      <span className="mx-2 text-blue-500">→</span>
      <span className="rounded border border-blue-500/50 px-2 py-0.5 text-sm">
        {move.to}
      </span>
    </div>
  );
}

export function GoalName({
  goal,
  withPath = true,
}: {
  goal: PGoal;
  withPath?: boolean;
}) {
  return (
    <span>
      <span className={goal.status === "archived" ? "line-through" : ""}>
        {goal.title}
      </span>
      <Pri p={goal.priority} />
      {withPath && (
        <span className="ml-1.5 text-muted-foreground">{goal.path}</span>
      )}
    </span>
  );
}

function DepItems({
  refs,
  onPick,
}: {
  refs: readonly DepRef[];
  onPick?: (g: PGoal) => void;
}) {
  if (refs.length === 0)
    return <p className="text-sm text-muted-foreground">nothing</p>;
  return (
    <ul className="space-y-1 text-sm">
      {refs.map((r) => (
        <li
          key={r.goal.lineageId}
          className={`${r.change === "removed" ? "text-red-400 line-through" : ""} ${onPick ? "cursor-pointer hover:underline" : ""}`}
          onClick={onPick === undefined ? undefined : () => onPick(r.goal)}
        >
          <span
            className={`mr-1.5 font-bold ${r.change === "added" ? "text-green-500" : r.change === "removed" ? "text-red-500" : "text-muted-foreground"}`}
          >
            {r.change === "added" ? "+" : r.change === "removed" ? "−" : "·"}
          </span>
          <GoalName goal={r.goal} />
        </li>
      ))}
    </ul>
  );
}

export function NeedsNeededBy({
  goal,
  onPick,
}: {
  goal: PGoal;
  onPick?: (g: PGoal) => void;
}) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-4">
      <div>
        <h4 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
          Needs (learned first) · {goal.needs.length}
        </h4>
        <DepItems refs={goal.needs} onPick={onPick} />
      </div>
      <div>
        <h4 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
          Needed by · {goal.neededBy.length}
        </h4>
        <DepItems refs={goal.neededBy} onPick={onPick} />
      </div>
    </div>
  );
}

export function GoalDetail({
  goal,
  onPick,
}: {
  goal: PGoal;
  onPick?: (g: PGoal) => void;
}) {
  return (
    <div className="rounded-md border border-border bg-card p-3 text-card-foreground">
      <div className="font-semibold">
        {goal.title}
        <Pri p={goal.priority} />
        <StatusBadges item={goal} />
      </div>
      <div className="text-xs text-muted-foreground">
        Learning Goal · {goal.path}
      </div>
      {goal.description !== "" && (
        <p className="mt-2 whitespace-pre-wrap text-sm">{goal.description}</p>
      )}
      <FieldTable fields={goal.fields} />
      <MoveView move={goal.moved} />
      <NeedsNeededBy goal={goal} onPick={onPick} />
    </div>
  );
}

export function LessonDetail({ lesson }: { lesson: PLesson }) {
  return (
    <div className="rounded-md border border-border bg-card p-3 text-card-foreground">
      <div className="font-semibold">
        {lesson.title}
        <Pri p={lesson.priority} />
        <StatusBadges item={lesson} />
      </div>
      <div className="text-xs text-muted-foreground">
        Lesson · {lesson.path} · {lesson.goals.length} goals
      </div>
      {lesson.description !== "" && (
        <p className="mt-2 whitespace-pre-wrap text-sm">{lesson.description}</p>
      )}
      <FieldTable fields={lesson.fields} />
      <MoveView move={lesson.moved} />
    </div>
  );
}

export function SectionDetail({ section }: { section: PSection }) {
  if (section.fields.length === 0 && section.moved === null) return null;
  return (
    <div className="rounded-md border border-border bg-card p-3 text-card-foreground">
      <div className="font-semibold">
        {section.title}
        <StatusBadges item={section} />
      </div>
      <FieldTable fields={section.fields} />
      <MoveView move={section.moved} />
    </div>
  );
}

export function SummaryCards({
  model,
  bars = false,
}: {
  model: Model;
  bars?: boolean;
}) {
  const c = model.counts;
  const cards: {
    label: string;
    total: number;
    t: Partial<Tally> & { removed?: number };
  }[] = [
    { label: "Sections", total: c.sections.total, t: c.sections },
    { label: "Lessons", total: c.lessons.total, t: c.lessons },
    { label: "Learning Goals", total: c.goals.total, t: c.goals },
    { label: "Dependencies", total: c.deps.total, t: c.deps },
  ];
  return (
    <div className="mb-3 grid grid-cols-4 gap-3">
      {cards.map((card) => {
        const sum =
          (card.t.added ?? 0) +
          (card.t.archived ?? 0) +
          (card.t.removed ?? 0) +
          (card.t.changed ?? 0) +
          (card.t.moved ?? 0);
        return (
          <div key={card.label} className="rounded-md border border-border p-3">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">
              {card.label}
            </div>
            <div className="text-2xl font-bold">{card.total}</div>
            <div className="-ml-1.5">
              {sum === 0 ? (
                <span className="ml-1.5 text-xs text-muted-foreground">
                  no change
                </span>
              ) : (
                <TallyText t={card.t} />
              )}
            </div>
            {bars && sum > 0 && (
              <div className="mt-2 flex h-1.5 overflow-hidden rounded bg-muted">
                <div
                  className="bg-green-500"
                  style={{ flex: card.t.added ?? 0 }}
                />
                <div
                  className="bg-red-500"
                  style={{
                    flex: (card.t.archived ?? 0) + (card.t.removed ?? 0),
                  }}
                />
                <div
                  className="bg-amber-500"
                  style={{ flex: card.t.changed ?? 0 }}
                />
                <div
                  className="bg-blue-500"
                  style={{ flex: card.t.moved ?? 0 }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Caret({ open }: { open: boolean }) {
  return (
    <span className="inline-block w-4 text-xs text-muted-foreground">
      {open ? "▾" : "▸"}
    </span>
  );
}

export const toggle = (set: ReadonlySet<string>, key: string) => {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
};
