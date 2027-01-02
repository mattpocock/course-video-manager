import {
  compareOrder,
  diffTrees,
  entityKey,
  liveByKey,
  liveRelations,
  type TreeEntity,
  type TreeSnapshot,
} from "@cvm/core/services/tree-diff";

export type Letter = "A" | "M" | "D" | "R";

export const LEGEND: readonly { letter: Letter; meaning: string }[] = [
  { letter: "A", meaning: "added" },
  { letter: "M", meaning: "modified" },
  { letter: "D", meaning: "archived or removed" },
  { letter: "R", meaning: "renamed or moved" },
];

export interface FieldChange {
  readonly name: string;
  readonly before: string;
  readonly after: string;
}

export interface Move {
  readonly from: string;
  readonly to: string;
}

interface Row {
  readonly key: string;
  readonly lineageId: string;
  readonly title: string;
  readonly description: string;
  readonly priority: number | null;
  readonly letter: Letter | null;
  readonly fields: readonly FieldChange[];
  readonly move: Move | null;
}

export interface GoalName {
  readonly title: string;
  readonly path: string;
}

export interface OutlineDependency {
  readonly key: string;
  readonly letter: "A" | "D";
  readonly dependent: GoalName;
  readonly prerequisite: GoalName;
}

export interface GoalLink extends GoalName {
  readonly letter: "A" | "D" | null;
}

export interface OutlineGoal extends Row {
  readonly kind: "learningGoal";
  readonly path: string;
  readonly touched: boolean;
  readonly dependencies: readonly OutlineDependency[];
  readonly needs: readonly GoalLink[];
  readonly neededBy: readonly GoalLink[];
}

export interface OutlineLesson extends Row {
  readonly kind: "lesson";
  readonly touched: boolean;
  readonly goals: readonly OutlineGoal[];
  readonly unchangedGoals: number;
}

export interface OutlineSection extends Row {
  readonly kind: "section";
  readonly touched: boolean;
  readonly lessons: readonly OutlineLesson[];
}

export type Tally = Record<Letter, number> & { readonly total: number };

export interface ChangeOutline {
  readonly sections: readonly OutlineSection[];
  readonly unassigned: readonly OutlineGoal[];
  readonly counts: {
    readonly sections: Tally;
    readonly lessons: Tally;
    readonly goals: Tally;
    readonly dependencies: Tally;
  };
}

const parse = (raw: string | undefined): unknown => {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value;
  } catch {
    return raw;
  }
};

const text = (raw: string | undefined) => {
  const v = parse(raw);
  if (v === null || v === undefined) return "";
  return typeof v === "string" ? v : JSON.stringify(v);
};

const num = (raw: string | undefined) => {
  const v = parse(raw);
  return typeof v === "number" ? v : null;
};

const priorityLabel = (p: number | null) => (p === null ? "" : `P${p}`);

const HIDDEN_FIELDS = new Set(["courseId", "commitId", "sectionId"]);

const shownValue = (name: string, raw: string | undefined) =>
  name === "priority" ? priorityLabel(num(raw)) : text(raw);

const fieldChanges = (
  before: TreeEntity | undefined,
  after: TreeEntity | undefined
): FieldChange[] => {
  if (before === undefined || after === undefined) return [];
  const names = new Set([
    ...Object.keys(before.fields),
    ...Object.keys(after.fields),
  ]);
  return [...names]
    .filter((n) => !HIDDEN_FIELDS.has(n))
    .filter((n) => before.fields[n] !== after.fields[n])
    .sort((a, b) => (a === "title" ? -1 : b === "title" ? 1 : a < b ? -1 : 1))
    .map((name) => ({
      name,
      before: shownValue(name, before.fields[name]),
      after: shownValue(name, after.fields[name]),
    }));
};

const letterOf = (
  added: boolean,
  archived: boolean,
  fields: readonly FieldChange[],
  move: Move | null
): Letter | null => {
  if (added) return "A";
  if (archived) return "D";
  if (move !== null || fields.some((f) => f.name === "title")) return "R";
  if (fields.length > 0) return "M";
  return null;
};

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

const emptyTally = (total: number) => ({ A: 0, M: 0, D: 0, R: 0, total });

const tally = (
  rows: readonly { letter: Letter | null }[],
  total: number
): Tally => {
  const t = emptyTally(total);
  for (const r of rows) if (r.letter !== null) t[r.letter]++;
  return t;
};

type Kind = "section" | "lesson" | "learningGoal";

export const changeOutline = (
  mainTree: TreeSnapshot,
  mergedTree: TreeSnapshot
): ChangeOutline => {
  const was = liveByKey(mainTree);
  const now = liveByKey(mergedTree);

  const moves = new Map<string, "parent" | "order">();
  for (const c of diffTrees(mainTree, mergedTree)) {
    if ("entity" in c && c.change === "moved") {
      const k = entityKey(c.entity, c.lineageId);
      if (!moves.has(k) || c.how === "parent") moves.set(k, c.how);
    }
  }

  const titleIn = (
    tree: Map<string, TreeEntity>,
    kind: Kind,
    lineage: string | null
  ) => {
    if (lineage === null) return "?";
    const e = tree.get(entityKey(kind, lineage));
    return e === undefined ? "?" : text(e.fields.title) || e.label;
  };

  const lessonPath = (
    tree: Map<string, TreeEntity>,
    lineage: string | null
  ) => {
    if (lineage === null) return "no Lesson";
    const l = tree.get(entityKey("lesson", lineage));
    return `${titleIn(tree, "section", l?.parent ?? null)} › ${titleIn(tree, "lesson", lineage)}`;
  };

  const childrenOf = (
    tree: Map<string, TreeEntity>,
    kind: Kind,
    parent: string | null
  ) =>
    [...tree.values()]
      .filter((e) => e.kind === kind && e.parent === parent)
      .sort(compareOrder);

  const place = (kind: Kind, tree: Map<string, TreeEntity>, e: TreeEntity) => {
    const list = childrenOf(tree, kind, e.parent);
    const i = list.findIndex((x) => x.lineageId === e.lineageId);
    const where =
      kind === "section"
        ? "the Course"
        : kind === "lesson"
          ? titleIn(tree, "section", e.parent)
          : lessonPath(tree, e.parent);
    return `${ordinal(i + 1)} in ${where}`;
  };

  const moveOf = (kind: Kind, k: string): Move | null => {
    const how = moves.get(k);
    const before = was.get(k);
    const after = now.get(k);
    if (how === undefined || before === undefined || after === undefined)
      return null;
    if (how === "order")
      return { from: place(kind, was, before), to: place(kind, now, after) };
    if (kind === "learningGoal")
      return {
        from: lessonPath(was, before.parent),
        to: lessonPath(now, after.parent),
      };
    return {
      from: titleIn(was, "section", before.parent),
      to: titleIn(now, "section", after.parent),
    };
  };

  const rowOf = (
    kind: Kind,
    lineageId: string
  ): Row & { shown: TreeEntity } => {
    const k = entityKey(kind, lineageId);
    const before = was.get(k);
    const after = now.get(k);
    const shown = after ?? before;
    if (shown === undefined) throw new Error(`no ${kind} ${lineageId}`);
    const fields = fieldChanges(before, after);
    const move = moveOf(kind, k);
    return {
      key: k,
      lineageId,
      shown,
      title: text(shown.fields.title) || shown.label,
      description: text(shown.fields.description),
      priority: num(shown.fields.priority),
      letter: letterOf(before === undefined, after === undefined, fields, move),
      fields,
      move,
    };
  };

  const goalName = (lineageId: string): GoalName => {
    const k = entityKey("learningGoal", lineageId);
    const e = now.get(k) ?? was.get(k);
    const tree = now.has(k) ? now : was;
    return {
      title: e === undefined ? "?" : text(e.fields.title) || e.label,
      path: lessonPath(tree, e?.parent ?? null),
    };
  };

  const wasRel = liveRelations(mainTree.relations, was);
  const nowRel = liveRelations(mergedTree.relations, now);
  const depChanges: OutlineDependency[] = [];
  const needs = new Map<string, GoalLink[]>();
  const neededBy = new Map<string, GoalLink[]>();
  const push = (m: Map<string, GoalLink[]>, id: string, link: GoalLink) =>
    m.set(id, [...(m.get(id) ?? []), link]);
  for (const [k, r] of new Map([...wasRel, ...nowRel])) {
    if (r.kind !== "learningGoalDependency") continue;
    const letter = !wasRel.has(k) ? "A" : !nowRel.has(k) ? "D" : null;
    const dependent = goalName(r.from);
    const prerequisite = goalName(r.to);
    push(needs, r.from, { ...prerequisite, letter });
    push(neededBy, r.to, { ...dependent, letter });
    if (letter !== null)
      depChanges.push({
        key: `${r.from}→${r.to}`,
        letter,
        dependent,
        prerequisite,
      });
  }

  const goalOf = (lineageId: string): OutlineGoal => {
    const { shown, ...row } = rowOf("learningGoal", lineageId);
    const dependencies = depChanges.filter(
      (d) => d.key.split("→")[0] === lineageId
    );
    return {
      ...row,
      kind: "learningGoal",
      path: lessonPath(now.has(row.key) ? now : was, shown.parent),
      touched: row.letter !== null || dependencies.length > 0,
      dependencies,
      needs: needs.get(lineageId) ?? [],
      neededBy: neededBy.get(lineageId) ?? [],
    };
  };

  const interleave = (merged: TreeEntity[], main: TreeEntity[]) => {
    const out = [...merged];
    main.forEach((e, i) => {
      if (out.some((x) => x.lineageId === e.lineageId)) return;
      if (now.has(entityKey(e.kind, e.lineageId))) return;
      const prev = main[i - 1];
      const at =
        prev === undefined
          ? -1
          : out.findIndex((x) => x.lineageId === prev.lineageId);
      out.splice(at + 1, 0, e);
    });
    return out;
  };

  const lessonOf = (lineageId: string): OutlineLesson => {
    const { shown: _shown, ...row } = rowOf("lesson", lineageId);
    const all = interleave(
      childrenOf(now, "learningGoal", lineageId),
      childrenOf(was, "learningGoal", lineageId)
    ).map((g) => goalOf(g.lineageId));
    const goals = all.filter((g) => g.touched);
    return {
      ...row,
      kind: "lesson",
      touched: row.letter !== null || goals.length > 0,
      goals,
      unchangedGoals: all.length - goals.length,
    };
  };

  const sections = interleave(
    childrenOf(now, "section", null),
    childrenOf(was, "section", null)
  ).map((s): OutlineSection => {
    const { shown: _shown, ...row } = rowOf("section", s.lineageId);
    const lessons = interleave(
      childrenOf(now, "lesson", s.lineageId),
      childrenOf(was, "lesson", s.lineageId)
    ).map((l) => lessonOf(l.lineageId));
    return {
      ...row,
      kind: "section",
      touched: row.letter !== null || lessons.some((l) => l.touched),
      lessons,
    };
  });

  const unassigned = interleave(
    childrenOf(now, "learningGoal", null),
    childrenOf(was, "learningGoal", null)
  ).map((g) => goalOf(g.lineageId));

  const everyLesson = sections.flatMap((s) => s.lessons);
  const goalLineages = new Set(
    [...was.values(), ...now.values()]
      .filter((e) => e.kind === "learningGoal")
      .map((e) => e.lineageId)
  );
  const liveOf = (kind: Kind) =>
    [...now.values()].filter((e) => e.kind === kind).length;

  return {
    sections,
    unassigned,
    counts: {
      sections: tally(sections, liveOf("section")),
      lessons: tally(everyLesson, liveOf("lesson")),
      goals: tally(
        [...goalLineages].map((id) => rowOf("learningGoal", id)),
        liveOf("learningGoal")
      ),
      dependencies: tally(
        depChanges,
        [...nowRel.values()].filter((r) => r.kind === "learningGoalDependency")
          .length
      ),
    },
  };
};
