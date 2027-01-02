import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  depBundles,
  lessonDeps,
  lessonTally,
  type Model,
  type PGoal,
  type PLesson,
  type PSection,
  type Status,
} from "./model";
import {
  Caret,
  Dots,
  GoalDetail,
  LessonDetail,
  Pri,
  SectionDetail,
  STATUS_BORDER,
  StatusBadges,
  TallyText,
  toggle,
} from "./parts";

type Side = "L" | "R";

const LINE: Record<Status, string> = {
  unchanged: "#71717a",
  changed: "#f59e0b",
  moved: "#3b82f6",
  added: "#22c55e",
  archived: "#ef4444",
};

function Row({
  side,
  id,
  status,
  indent,
  onClick,
  children,
  register,
  active,
}: {
  side: Side;
  id: string;
  status: Status;
  indent: number;
  onClick: () => void;
  children: ReactNode;
  register: (id: string) => (el: HTMLElement | null) => void;
  active: boolean;
}) {
  return (
    <button
      type="button"
      ref={register(`${side}:${id}`)}
      onClick={onClick}
      style={{
        marginLeft: indent * 16,
        width: `calc(100% - ${indent * 16}px)`,
      }}
      className={`my-0.5 flex items-center rounded border px-2 py-1 text-left text-sm ${status === "unchanged" ? "border-transparent" : STATUS_BORDER[status]} ${active ? "ring-2 ring-foreground" : ""} hover:bg-muted/50`}
    >
      {children}
    </button>
  );
}

export function OptionSideBySide({ model }: { model: Model }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [detail, setDetail] = useState<string | null>(null);
  const [cell, setCell] = useState<string | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const [drawing, setDrawing] = useState<{
    lines: { key: string; d: string; colour: string; dash: boolean }[];
    size: { w: number; h: number };
  }>({ lines: [], size: { w: 0, h: 0 } });
  const { lines, size } = drawing;

  const register = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (el === null) els.current.delete(id);
      else els.current.set(id, el);
    },
    []
  );

  const statusOf = useCallback(
    (key: string): Status => {
      const [kind, lin] = [
        key.slice(0, key.indexOf(":")),
        key.slice(key.indexOf(":") + 1),
      ];
      if (kind === "goal") return model.goals.get(lin)?.status ?? "unchanged";
      if (kind === "lesson")
        return model.lessons.get(lin)?.status ?? "unchanged";
      return (
        [...model.sections, ...model.mainSections].find(
          (s) => s.lineageId === lin
        )?.status ?? "unchanged"
      );
    },
    [model]
  );

  const measure = useCallback(() => {
    const r = root.current;
    if (r === null) return;
    const base = r.getBoundingClientRect();
    const keys = new Set([...els.current.keys()].map((k) => k.slice(2)));
    const next: { key: string; d: string; colour: string; dash: boolean }[] =
      [];
    for (const k of keys) {
      const l = els.current.get(`L:${k}`)?.getBoundingClientRect();
      const rr = els.current.get(`R:${k}`)?.getBoundingClientRect();
      const status = statusOf(k);
      const colour = LINE[status];
      if (l !== undefined && rr !== undefined) {
        const x1 = l.right - base.left;
        const y1 = l.top + l.height / 2 - base.top;
        const x2 = rr.left - base.left;
        const y2 = rr.top + rr.height / 2 - base.top;
        const mx = (x1 + x2) / 2;
        next.push({
          key: k,
          d: `M ${x1} ${y1} C ${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`,
          colour,
          dash: status === "moved",
        });
      } else if (rr !== undefined) {
        const x2 = rr.left - base.left;
        const y = rr.top + rr.height / 2 - base.top;
        next.push({
          key: k,
          d: `M ${x2 - 40} ${y} L ${x2} ${y}`,
          colour: LINE.added,
          dash: false,
        });
      } else if (l !== undefined) {
        const x1 = l.right - base.left;
        const y = l.top + l.height / 2 - base.top;
        next.push({
          key: k,
          d: `M ${x1} ${y} L ${x1 + 40} ${y} M ${x1 + 34} ${y - 5} L ${x1 + 44} ${y + 5} M ${x1 + 44} ${y - 5} L ${x1 + 34} ${y + 5}`,
          colour: LINE.archived,
          dash: false,
        });
      }
    }
    setDrawing({ lines: next, size: { w: r.scrollWidth, h: r.scrollHeight } });
  }, [statusOf]);

  useLayoutEffect(() => {
    measure();
    const r = root.current;
    if (r === null) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(r);
    return () => ro.disconnect();
  }, [measure, open, detail]);

  const detailFor = (key: string) => {
    if (detail !== key) return null;
    const lin = key.slice(key.indexOf(":") + 1);
    if (key.startsWith("goal:")) {
      const g = model.goals.get(lin);
      return g === undefined ? null : (
        <div className="my-1 ml-8">
          <GoalDetail goal={g} />
        </div>
      );
    }
    if (key.startsWith("lesson:")) {
      const l = model.lessons.get(lin);
      return l === undefined ? null : (
        <div className="my-1 ml-4">
          <LessonDetail lesson={l} />
        </div>
      );
    }
    const s = [...model.sections, ...model.mainSections].find(
      (x) => x.lineageId === lin
    );
    return s === undefined ? null : <SectionDetail section={s} />;
  };

  const pick = (key: string) => setDetail(detail === key ? null : key);

  const goalRow = (side: Side, g: PGoal) => (
    <div key={g.lineageId}>
      <Row
        side={side}
        id={`goal:${g.lineageId}`}
        status={g.status}
        indent={2}
        onClick={() => pick(`goal:${g.lineageId}`)}
        register={register}
        active={detail === `goal:${g.lineageId}`}
      >
        <span className="mr-2 inline-block size-2 rounded-full bg-muted-foreground/60" />
        <span
          className={`flex-1 ${g.status === "archived" ? "line-through" : ""}`}
        >
          {g.title}
        </span>
        <StatusBadges item={g} />
        <Pri p={g.priority} />
        {side === "R" && g.needs.some((n) => n.change !== null) && (
          <span className="ml-2 text-xs text-muted-foreground">
            needs{" "}
            <TallyText
              t={{
                added: g.needs.filter((n) => n.change === "added").length,
                removed: g.needs.filter((n) => n.change === "removed").length,
              }}
            />
          </span>
        )}
      </Row>
      {side === "R" || g.status === "archived"
        ? detailFor(`goal:${g.lineageId}`)
        : null}
    </div>
  );

  const lessonRow = (side: Side, l: PLesson, goals: PGoal[]) => {
    const deps = lessonDeps(model, l.lineageId);
    return (
      <div key={l.lineageId}>
        <Row
          side={side}
          id={`lesson:${l.lineageId}`}
          status={l.status}
          indent={1}
          onClick={() => {
            setOpen(toggle(open, l.lineageId));
            pick(`lesson:${l.lineageId}`);
          }}
          register={register}
          active={detail === `lesson:${l.lineageId}`}
        >
          <Caret open={open.has(l.lineageId)} />
          <span
            className={`font-semibold ${l.status === "archived" ? "line-through" : ""}`}
          >
            {l.title}
          </span>
          <StatusBadges item={l} />
          <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            {side === "R" && <Dots goals={goals} />}
            {side === "R" ? (
              <TallyText t={lessonTally(l)} />
            ) : (
              <span>{goals.length} goals</span>
            )}
            {side === "R" && deps.length > 0 && (
              <span>
                deps{" "}
                <TallyText
                  t={{
                    added: deps.filter((d) => d.change === "added").length,
                    removed: deps.filter((d) => d.change === "removed").length,
                  }}
                />
              </span>
            )}
          </span>
        </Row>
        {(side === "R" || l.status === "archived") &&
        (l.changed || l.moved !== null || l.status === "archived")
          ? detailFor(`lesson:${l.lineageId}`)
          : null}
        {open.has(l.lineageId) && goals.map((g) => goalRow(side, g))}
      </div>
    );
  };

  const sectionBlock = (side: Side, s: PSection, lessons: PLesson[]) => (
    <div key={s.lineageId} className="mb-2">
      <Row
        side={side}
        id={`section:${s.lineageId}`}
        status={s.status}
        indent={0}
        onClick={() => pick(`section:${s.lineageId}`)}
        register={register}
        active={detail === `section:${s.lineageId}`}
      >
        <span
          className="mr-2 inline-block size-2.5 rounded-sm"
          style={{ background: s.colour }}
        />
        <span
          className={`font-semibold ${s.status === "archived" ? "line-through" : ""}`}
        >
          {s.title}
        </span>
        <StatusBadges item={s} />
        <span className="ml-auto text-xs text-muted-foreground">
          {lessons.length} lessons
        </span>
      </Row>
      {side === "R" ? detailFor(`section:${s.lineageId}`) : null}
      {lessons.map((l) =>
        lessonRow(
          side,
          l,
          side === "L"
            ? l.mainGoals
            : l.goals.filter((g) => g.status !== "archived")
        )
      )}
    </div>
  );

  const bundles = depBundles(model);
  const involved = new Set<string>();
  for (const b of bundles) {
    if (b.from !== null) involved.add(b.from);
    if (b.to !== null) involved.add(b.to);
  }
  const ordered = model.sections
    .flatMap((s) => s.lessons)
    .filter((l) => involved.has(l.lineageId));
  const cellKey = (from: string, to: string) => `${from}→${to}`;
  const byCell = new Map(
    bundles.map((b) => [cellKey(b.from ?? "", b.to ?? ""), b])
  );
  const chosen = cell === null ? undefined : byCell.get(cell);

  return (
    <div>
      <div className="mb-1 grid grid-cols-[1fr_9rem_1fr] text-sm font-semibold">
        <span>main (head)</span>
        <span className="text-center text-xs font-normal text-muted-foreground">
          matched by Lineage
        </span>
        <span>after merge</span>
      </div>
      <div
        ref={root}
        className="relative grid grid-cols-[1fr_9rem_1fr] rounded-md border border-border p-3"
      >
        <svg
          className="pointer-events-none absolute left-0 top-0"
          width={size.w}
          height={size.h}
        >
          {lines.map((l) => (
            <path
              key={l.key}
              d={l.d}
              fill="none"
              stroke={l.colour}
              strokeWidth={1.5}
              strokeDasharray={l.dash ? "5 4" : undefined}
              opacity={0.85}
            />
          ))}
        </svg>
        <div>
          {model.mainSections.map((s) => sectionBlock("L", s, s.mainLessons))}
        </div>
        <div />
        <div>
          {model.sections
            .filter((s) => s.status !== "archived")
            .map((s) =>
              sectionBlock(
                "R",
                s,
                s.lessons.filter((l) => l.status !== "archived")
              )
            )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-4">
        <div className="rounded-md border border-border p-3">
          <h3 className="mb-2 text-sm font-semibold">
            Dependency changes, Lesson to Lesson{" "}
            <TallyText t={model.counts.deps} />
          </h3>
          {ordered.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No dependency changes.
            </p>
          ) : (
            <table className="border-collapse text-xs">
              <thead>
                <tr>
                  <th className="p-1 text-left font-normal text-muted-foreground">
                    learned first ↓ / then →
                  </th>
                  {ordered.map((l) => (
                    <th
                      key={l.lineageId}
                      className="h-32 w-7 border border-border p-0 align-bottom"
                    >
                      <div
                        className="mx-auto w-5 whitespace-nowrap pb-1 [writing-mode:vertical-rl] rotate-180"
                        style={{
                          color: model.sections.find(
                            (s) => s.lineageId === l.sectionLineage
                          )?.colour,
                        }}
                      >
                        {l.title}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ordered.map((from) => (
                  <tr key={from.lineageId}>
                    <th
                      className="border border-border px-1 text-right font-semibold"
                      style={{
                        color: model.sections.find(
                          (s) => s.lineageId === from.sectionLineage
                        )?.colour,
                      }}
                    >
                      {from.title}
                    </th>
                    {ordered.map((to) => {
                      const k = cellKey(from.lineageId, to.lineageId);
                      const b = byCell.get(k);
                      const added =
                        b?.deps.filter((d) => d.change === "added").length ?? 0;
                      const removed =
                        b?.deps.filter((d) => d.change === "removed").length ??
                        0;
                      return (
                        <td
                          key={to.lineageId}
                          onClick={
                            b === undefined ? undefined : () => setCell(k)
                          }
                          className={`h-6 w-7 border border-border text-center font-semibold ${b === undefined ? "" : "cursor-pointer"} ${removed > 0 && added === 0 ? "bg-red-500/20 text-red-400" : added > 0 ? "bg-green-500/20 text-green-400" : ""} ${cell === k ? "outline outline-2 outline-foreground" : ""}`}
                        >
                          {added > 0 && `+${added}`}
                          {removed > 0 && `−${removed}`}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="rounded-md border border-border p-3">
          <h3 className="mb-2 text-sm font-semibold">Selected cell</h3>
          {chosen === undefined ? (
            <p className="text-sm text-muted-foreground">
              Click a cell for its goal pairs.
            </p>
          ) : (
            <>
              <p className="mb-2 text-sm font-semibold">
                {model.lessons.get(chosen.from ?? "")?.title ?? "no Lesson"} →{" "}
                {model.lessons.get(chosen.to ?? "")?.title ?? "no Lesson"}
              </p>
              <ul className="space-y-1 text-sm">
                {chosen.deps.map((d) => (
                  <li
                    key={`${d.prerequisite.lineageId}:${d.dependent.lineageId}`}
                    className={
                      d.change === "removed" ? "text-red-400 line-through" : ""
                    }
                  >
                    <span
                      className={
                        d.change === "added" ? "text-green-500" : "text-red-500"
                      }
                    >
                      {d.change === "added" ? "+ " : "− "}
                    </span>
                    {d.prerequisite.title}
                    <Pri p={d.prerequisite.priority} />{" "}
                    <span className="text-muted-foreground">→</span>{" "}
                    {d.dependent.title}
                    <Pri p={d.dependent.priority} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
