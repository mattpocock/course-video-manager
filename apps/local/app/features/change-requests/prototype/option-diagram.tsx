import { Info } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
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
  STATUS_BORDER,
  StatusBadges,
  TallyText,
  toggle,
} from "./parts";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Arrow {
  key: string;
  from: Box;
  to: Box;
  added: number;
  removed: number;
  same: number;
}

const edgePoint = (box: Box, toward: { x: number; y: number }) => {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const sx = box.w / 2 / Math.abs(dx || 1e-9);
  const sy = box.h / 2 / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
};

const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

function LessonBox({
  model,
  lesson,
  open,
  selected,
  onToggle,
  onSelectGoal,
  onSelectLesson,
  register,
}: {
  model: Model;
  lesson: PLesson;
  open: boolean;
  selected: string | null;
  onToggle: () => void;
  onSelectGoal: (g: PGoal) => void;
  onSelectLesson: (l: PLesson) => void;
  register: (id: string) => (el: HTMLElement | null) => void;
}) {
  const inside = lessonDeps(model, lesson.lineageId).filter(
    (d) => d.prerequisite.lessonLineage === lesson.lineageId
  );
  const touched =
    lesson.status !== "unchanged" || lesson.goals.some(goalIsInteresting);
  return (
    <div
      ref={register(`lesson:${lesson.lineageId}`)}
      className={`w-64 rounded-lg border-2 bg-card p-2 text-card-foreground ${STATUS_BORDER[lesson.status]} ${lesson.status === "archived" ? "border-dashed" : ""} ${touched ? "" : "opacity-50"} ${selected === `lesson:${lesson.lineageId}` ? "ring-2 ring-foreground" : ""}`}
    >
      <div className="flex items-start text-sm">
        <button
          type="button"
          className="flex-1 text-left font-semibold"
          onClick={onToggle}
        >
          <Caret open={open} />
          <span className={lesson.status === "archived" ? "line-through" : ""}>
            {lesson.title}
          </span>
        </button>
        <button
          type="button"
          className="shrink-0"
          onClick={() => onSelectLesson(lesson)}
          title="Inspect this Lesson"
        >
          <StatusBadges item={lesson} />
          {lesson.status === "unchanged" && (
            <Info className="size-3.5 text-muted-foreground" />
          )}
        </button>
      </div>
      <div className="text-xs text-muted-foreground">
        {lesson.goals.length} goals <TallyText t={lessonTally(lesson)} />
        {inside.length > 0 && <span> · {inside.length} deps inside</span>}
      </div>
      {!open && (
        <div className="mt-1.5">
          <Dots goals={lesson.goals} />
        </div>
      )}
      {open && (
        <div className="mt-2 space-y-1.5">
          {lesson.goals.map((g) => (
            <button
              type="button"
              key={g.lineageId}
              ref={register(`goal:${g.lineageId}`)}
              onClick={() => onSelectGoal(g)}
              className={`block w-full rounded border-l-4 border bg-background p-1.5 text-left text-xs ${STATUS_BORDER[g.status]} ${selected === `goal:${g.lineageId}` ? "ring-2 ring-foreground" : ""}`}
            >
              <span className={g.status === "archived" ? "line-through" : ""}>
                {g.title}
              </span>
              <div className="mt-0.5">
                <Pri p={g.priority} />
                <StatusBadges item={g} />
                {g.changed && g.status !== "added" && (
                  <span className="ml-1 text-[10px] text-amber-500">
                    {g.fields.map((f) => f.name).join(", ")}
                  </span>
                )}
                {g.moved?.how === "parent" && (
                  <span className="ml-1 text-[10px] text-blue-500">
                    from {g.moved.from}
                  </span>
                )}
              </div>
            </button>
          ))}
          {lesson.movedOut.map((g) => (
            <div
              key={g.lineageId}
              className="rounded border border-dashed border-blue-500/60 p-1.5 text-xs text-muted-foreground"
            >
              {g.title}
              <div className="text-[10px] text-blue-500">
                moved to {g.moved?.to ?? g.path} →
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const NONE = "__no-lesson__";

const noLesson = (goals: PGoal[]): PLesson => ({
  kind: "lesson",
  lineageId: NONE,
  title: "Goals in no Lesson",
  description: "",
  priority: null,
  status: "unchanged",
  changed: false,
  moved: null,
  fields: [],
  sectionLineage: null,
  path: "",
  goals,
  mainGoals: [],
  movedOut: [],
});

export function OptionDiagram({ model }: { model: Model }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [filters, setFilters] = useState({
    showSame: false,
    onlyChanged: false,
  });
  const { showSame, onlyChanged } = filters;
  const canvas = useRef<HTMLDivElement | null>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const [drawing, setDrawing] = useState<{
    arrows: Arrow[];
    size: { w: number; h: number };
  }>({
    arrows: [],
    size: { w: 0, h: 0 },
  });
  const { arrows, size } = drawing;

  const register = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (el === null) els.current.delete(id);
      else els.current.set(id, el);
    },
    []
  );

  const measure = useCallback(() => {
    const root = canvas.current;
    if (root === null) return;
    const base = root.getBoundingClientRect();
    const boxOf = (id: string): Box | null => {
      const el = els.current.get(id);
      if (el === undefined) return null;
      const r = el.getBoundingClientRect();
      return {
        x: r.left - base.left,
        y: r.top - base.top,
        w: r.width,
        h: r.height,
      };
    };
    const anchor = (g: PGoal) =>
      open.has(g.lessonLineage ?? NONE)
        ? `goal:${g.lineageId}`
        : `lesson:${g.lessonLineage ?? NONE}`;
    const byPair = new Map<
      string,
      { from: string; to: string; added: number; removed: number; same: number }
    >();
    const add = (
      pre: PGoal,
      dep: PGoal,
      change: "added" | "removed" | null
    ) => {
      const from = anchor(pre);
      const to = anchor(dep);
      if (from === null || to === null || from === to) return;
      const k = `${from}>${to}`;
      const a = byPair.get(k) ?? { from, to, added: 0, removed: 0, same: 0 };
      if (change === "added") a.added++;
      else if (change === "removed") a.removed++;
      else a.same++;
      byPair.set(k, a);
    };
    for (const d of model.deps) add(d.prerequisite, d.dependent, d.change);
    if (showSame) {
      for (const g of model.goals.values())
        for (const n of g.needs) if (n.change === null) add(n.goal, g, null);
    }
    const next: Arrow[] = [];
    for (const [k, a] of byPair) {
      const from = boxOf(a.from);
      const to = boxOf(a.to);
      if (from === null || to === null) continue;
      next.push({
        key: k,
        from,
        to,
        added: a.added,
        removed: a.removed,
        same: a.same,
      });
    }
    setDrawing({
      arrows: next,
      size: { w: root.scrollWidth, h: root.scrollHeight },
    });
  }, [model, open, showSame]);

  useLayoutEffect(() => {
    measure();
    const root = canvas.current;
    if (root === null) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(root);
    return () => ro.disconnect();
  }, [measure, onlyChanged]);

  const selectedGoal = selected?.startsWith("goal:")
    ? model.goals.get(selected.slice(5))
    : undefined;
  const selectedLesson = selected?.startsWith("lesson:")
    ? model.lessons.get(selected.slice(7))
    : undefined;
  const c = model.counts;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_22rem] items-start gap-4">
      <div>
        <div className="mb-2 flex gap-4 text-xs text-muted-foreground">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={showSame}
              onChange={(e) =>
                setFilters({ ...filters, showSame: e.target.checked })
              }
            />{" "}
            show unchanged dependencies
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={onlyChanged}
              onChange={(e) =>
                setFilters({ ...filters, onlyChanged: e.target.checked })
              }
            />{" "}
            only changed Lessons
          </label>
        </div>
        <div
          ref={canvas}
          className="relative overflow-hidden rounded-md border border-border p-4"
        >
          <svg
            className="pointer-events-none absolute left-0 top-0"
            width={size.w}
            height={size.h}
            style={{ zIndex: 1 }}
          >
            <defs>
              {(["green", "red", "amber", "grey"] as const).map((k) => (
                <marker
                  key={k}
                  id={`proto-arrow-${k}`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path
                    d="M 0 0 L 10 5 L 0 10 z"
                    fill={
                      {
                        green: "#22c55e",
                        red: "#ef4444",
                        amber: "#f59e0b",
                        grey: "#71717a",
                      }[k]
                    }
                  />
                </marker>
              ))}
            </defs>
            {arrows.map((a) => {
              const p = edgePoint(a.from, center(a.to));
              const q = edgePoint(a.to, center(a.from));
              const colour =
                a.added > 0 && a.removed === 0
                  ? "green"
                  : a.removed > 0 && a.added === 0
                    ? "red"
                    : a.added + a.removed === 0
                      ? "grey"
                      : "amber";
              const stroke = {
                green: "#22c55e",
                red: "#ef4444",
                amber: "#f59e0b",
                grey: "#71717a",
              }[colour];
              const mx = (p.x + q.x) / 2;
              const my = (p.y + q.y) / 2;
              const n = a.added + a.removed + a.same;
              return (
                <g key={a.key}>
                  <path
                    d={`M ${p.x} ${p.y} Q ${mx + (q.y - p.y) * 0.15} ${my - (q.x - p.x) * 0.15} ${q.x} ${q.y}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={Math.min(1.5 + n * 0.5, 5)}
                    strokeDasharray={colour === "red" ? "5 4" : undefined}
                    opacity={colour === "grey" ? 0.5 : 0.9}
                    markerEnd={`url(#proto-arrow-${colour})`}
                  />
                  {n > 1 && (
                    <text
                      x={mx + (q.y - p.y) * 0.08}
                      y={my - (q.x - p.x) * 0.08}
                      fill={stroke}
                      fontSize="11"
                      fontWeight="bold"
                    >
                      {n}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {model.unassigned.some(goalIsInteresting) && (
            <div className="mb-6">
              <div className="mb-2 text-sm font-semibold">No Lesson</div>
              <div className="relative" style={{ zIndex: 2 }}>
                <LessonBox
                  model={model}
                  lesson={noLesson(model.unassigned)}
                  open={open.has(NONE)}
                  selected={selected}
                  onToggle={() => setOpen(toggle(open, NONE))}
                  onSelectGoal={(g) => setSelected(`goal:${g.lineageId}`)}
                  onSelectLesson={() => undefined}
                  register={register}
                />
              </div>
            </div>
          )}
          {model.sections.map((s) => {
            const lessons = onlyChanged
              ? s.lessons.filter(
                  (l) =>
                    l.status !== "unchanged" || l.goals.some(goalIsInteresting)
                )
              : s.lessons;
            if (onlyChanged && lessons.length === 0 && s.status === "unchanged")
              return null;
            return (
              <div key={s.lineageId} className="mb-6">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <span
                    className="inline-block size-3 rounded-sm"
                    style={{ background: s.colour }}
                  />
                  <span
                    className={s.status === "archived" ? "line-through" : ""}
                  >
                    {s.title}
                  </span>
                  <StatusBadges item={s} />
                </div>
                <div
                  className="relative flex flex-wrap items-start gap-6"
                  style={{ zIndex: 2 }}
                >
                  {lessons.map((l) => (
                    <LessonBox
                      key={l.lineageId}
                      model={model}
                      lesson={l}
                      open={open.has(l.lineageId)}
                      selected={selected}
                      onToggle={() => setOpen(toggle(open, l.lineageId))}
                      onSelectGoal={(g) => setSelected(`goal:${g.lineageId}`)}
                      onSelectLesson={(x) =>
                        setSelected(`lesson:${x.lineageId}`)
                      }
                      register={register}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <aside className="sticky top-4 space-y-4 rounded-md border border-border p-3">
        <div>
          <h3 className="mb-2 text-sm font-semibold">At a glance</h3>
          {(
            [
              ["Sections", c.sections],
              ["Lessons", c.lessons],
              ["Learning Goals", c.goals],
              ["Dependencies", c.deps],
            ] as const
          ).map(([label, t]) => (
            <div key={label} className="flex justify-between text-sm">
              <span className="text-muted-foreground">{label}</span>
              <TallyText t={t} />
            </div>
          ))}
          <div className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span className="text-green-500">■ added</span>
            <span className="text-red-500">■ archived / removed</span>
            <span className="text-amber-500">■ changed</span>
            <span className="text-blue-500">■ moved</span>
          </div>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">Inspector</h3>
          {selectedGoal !== undefined ? (
            <GoalDetail
              goal={selectedGoal}
              onPick={(g) => setSelected(`goal:${g.lineageId}`)}
            />
          ) : selectedLesson !== undefined ? (
            <LessonDetail lesson={selectedLesson} />
          ) : (
            <p className="text-sm text-muted-foreground">
              Open a Lesson and click a goal, or click a Lesson's badge.
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
