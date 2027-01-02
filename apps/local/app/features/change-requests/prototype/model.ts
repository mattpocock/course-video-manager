import {
  compareOrder,
  diffTrees,
  entityKey,
  liveByKey,
  liveRelations,
  type TreeEntity,
  type TreeSnapshot,
} from "@cvm/core/services/tree-diff";

export type Status = "added" | "archived" | "changed" | "moved" | "unchanged";

export interface FieldChange {
  readonly name: string;
  readonly before: string;
  readonly after: string;
}

export interface Move {
  readonly how: "parent" | "order";
  readonly from: string;
  readonly to: string;
}

export interface DepRef {
  readonly goal: PGoal;
  readonly change: "added" | "removed" | null;
}

export interface PGoal {
  readonly kind: "learningGoal";
  readonly lineageId: string;
  readonly title: string;
  readonly description: string;
  readonly priority: number | null;
  readonly status: Status;
  readonly changed: boolean;
  readonly moved: Move | null;
  readonly fields: readonly FieldChange[];
  readonly lessonLineage: string | null;
  readonly path: string;
  needs: DepRef[];
  neededBy: DepRef[];
}

export interface PLesson {
  readonly kind: "lesson";
  readonly lineageId: string;
  readonly title: string;
  readonly description: string;
  readonly priority: number | null;
  readonly status: Status;
  readonly changed: boolean;
  readonly moved: Move | null;
  readonly fields: readonly FieldChange[];
  readonly sectionLineage: string | null;
  readonly path: string;
  goals: PGoal[];
  mainGoals: PGoal[];
  movedOut: PGoal[];
}

export interface PSection {
  readonly kind: "section";
  readonly lineageId: string;
  readonly title: string;
  readonly status: Status;
  readonly changed: boolean;
  readonly moved: Move | null;
  readonly fields: readonly FieldChange[];
  readonly colour: string;
  lessons: PLesson[];
  mainLessons: PLesson[];
}

export interface PDep {
  readonly dependent: PGoal;
  readonly prerequisite: PGoal;
  readonly change: "added" | "removed";
}

export interface Tally {
  added: number;
  archived: number;
  changed: number;
  moved: number;
}

export interface Model {
  readonly sections: PSection[];
  readonly mainSections: PSection[];
  readonly unassigned: PGoal[];
  readonly goals: Map<string, PGoal>;
  readonly lessons: Map<string, PLesson>;
  readonly deps: PDep[];
  readonly counts: {
    readonly sections: Tally & { total: number };
    readonly lessons: Tally & { total: number };
    readonly goals: Tally & { total: number };
    readonly deps: { added: number; removed: number; total: number };
  };
}

const PALETTE = [
  "#2dd4bf",
  "#a78bfa",
  "#f472b6",
  "#fbbf24",
  "#60a5fa",
  "#4ade80",
  "#fb923c",
  "#f87171",
];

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

const HIDDEN_FIELDS = new Set(["courseId", "commitId", "sectionId"]);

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
      before:
        name === "priority"
          ? priorityLabel(num(before.fields[name]))
          : text(before.fields[name]),
      after:
        name === "priority"
          ? priorityLabel(num(after.fields[name]))
          : text(after.fields[name]),
    }));
};

export const priorityLabel = (p: number | null) => (p === null ? "" : `P${p}`);

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

export const buildModel = (
  mainTree: TreeSnapshot,
  mergedTree: TreeSnapshot
): Model => {
  const was = liveByKey(mainTree);
  const now = liveByKey(mergedTree);
  const key = entityKey;

  const moves = new Map<string, { how: "parent" | "order" }>();
  for (const c of diffTrees(mainTree, mergedTree)) {
    if ("entity" in c && c.change === "moved") {
      const k = key(c.entity, c.lineageId);
      if (!moves.has(k) || c.how === "parent") moves.set(k, { how: c.how });
    }
  }

  const titleOf = (
    kind: string,
    lineage: string | null,
    tree: Map<string, TreeEntity>
  ) => {
    if (lineage === null) return "no Lesson";
    const e = tree.get(key(kind, lineage));
    return e === undefined ? "?" : text(e.fields.title) || e.label;
  };

  const childrenOf = (
    tree: Map<string, TreeEntity>,
    kind: string,
    parent: string | null
  ) =>
    [...tree.values()]
      .filter((e) => e.kind === kind && e.parent === parent)
      .sort(compareOrder);

  const sectionOrder = (tree: Map<string, TreeEntity>) =>
    [...tree.values()].filter((e) => e.kind === "section").sort(compareOrder);

  const colourOf = new Map<string, string>();
  [...sectionOrder(now), ...sectionOrder(was)].forEach((s) => {
    if (!colourOf.has(s.lineageId))
      colourOf.set(
        s.lineageId,
        PALETTE[colourOf.size % PALETTE.length] ?? "#888"
      );
  });

  const statusOf = (k: string, changed: boolean, moved: boolean): Status => {
    if (!was.has(k)) return "added";
    if (!now.has(k)) return "archived";
    if (changed) return "changed";
    if (moved) return "moved";
    return "unchanged";
  };

  const moveOf = (
    k: string,
    kind: "section" | "lesson" | "learningGoal"
  ): Move | null => {
    const m = moves.get(k);
    const before = was.get(k);
    const after = now.get(k);
    if (m === undefined || before === undefined || after === undefined)
      return null;
    if (kind === "learningGoal") {
      const lessonPath = (
        lineage: string | null,
        tree: Map<string, TreeEntity>
      ) => {
        if (lineage === null) return "no Lesson";
        const l = tree.get(key("lesson", lineage));
        const s =
          l?.parent == null ? undefined : tree.get(key("section", l.parent));
        return `${s === undefined ? "?" : text(s.fields.title)} › ${titleOf("lesson", lineage, tree)}`;
      };
      if (m.how === "parent")
        return {
          how: "parent",
          from: lessonPath(before.parent, was),
          to: lessonPath(after.parent, now),
        };
      return { how: "order", from: "", to: "" };
    }
    const parentKind = kind === "lesson" ? "section" : null;
    const siblings = (tree: Map<string, TreeEntity>, e: TreeEntity) =>
      kind === "section"
        ? sectionOrder(tree)
        : childrenOf(tree, kind, e.parent);
    const place = (tree: Map<string, TreeEntity>, e: TreeEntity) => {
      const list = siblings(tree, e);
      const i = list.findIndex((x) => x.lineageId === e.lineageId);
      const prev = i > 0 ? list[i - 1] : undefined;
      const where =
        parentKind === null
          ? "the Course"
          : titleOf(parentKind, e.parent, tree);
      return `${ordinal(i + 1)} in ${where}${prev === undefined ? "" : `, after ${text(prev.fields.title)}`}`;
    };
    return { how: m.how, from: place(was, before), to: place(now, after) };
  };

  const goals = new Map<string, PGoal>();
  const makeGoal = (e: TreeEntity): PGoal => {
    const k = key("learningGoal", e.lineageId);
    const known = goals.get(e.lineageId);
    if (known !== undefined) return known;
    const before = was.get(k);
    const after = now.get(k);
    const shown = after ?? before ?? e;
    const tree = after !== undefined ? now : was;
    const fields = fieldChanges(before, after);
    const moved = moveOf(k, "learningGoal");
    const lesson =
      shown.parent === null ? undefined : tree.get(key("lesson", shown.parent));
    const section =
      lesson?.parent == null
        ? undefined
        : tree.get(key("section", lesson.parent));
    const goal: PGoal = {
      kind: "learningGoal",
      lineageId: e.lineageId,
      title: text(shown.fields.title) || shown.label,
      description: text(shown.fields.description),
      priority: num(shown.fields.priority),
      status: statusOf(k, fields.length > 0, moved !== null),
      changed: fields.length > 0,
      moved,
      fields,
      lessonLineage: shown.parent,
      path:
        lesson === undefined
          ? "no Lesson"
          : `${section === undefined ? "?" : text(section.fields.title)} › ${text(lesson.fields.title)}`,
      needs: [],
      neededBy: [],
    };
    goals.set(e.lineageId, goal);
    return goal;
  };

  const lessons = new Map<string, PLesson>();
  const makeLesson = (e: TreeEntity): PLesson => {
    const known = lessons.get(e.lineageId);
    if (known !== undefined) return known;
    const k = key("lesson", e.lineageId);
    const before = was.get(k);
    const after = now.get(k);
    const shown = after ?? before ?? e;
    const tree = after !== undefined ? now : was;
    const fields = fieldChanges(before, after);
    const moved = moveOf(k, "lesson");
    const section =
      shown.parent === null
        ? undefined
        : tree.get(key("section", shown.parent));
    const lesson: PLesson = {
      kind: "lesson",
      lineageId: e.lineageId,
      title: text(shown.fields.title) || shown.label,
      description: text(shown.fields.description),
      priority: num(shown.fields.priority),
      status: statusOf(k, fields.length > 0, moved !== null),
      changed: fields.length > 0,
      moved,
      fields,
      sectionLineage: shown.parent,
      path: section === undefined ? "?" : text(section.fields.title),
      goals: [],
      mainGoals: [],
      movedOut: [],
    };
    lessons.set(e.lineageId, lesson);
    return lesson;
  };

  const sectionsByLineage = new Map<string, PSection>();
  const makeSection = (e: TreeEntity): PSection => {
    const known = sectionsByLineage.get(e.lineageId);
    if (known !== undefined) return known;
    const k = key("section", e.lineageId);
    const before = was.get(k);
    const after = now.get(k);
    const shown = after ?? before ?? e;
    const fields = fieldChanges(before, after);
    const moved = moveOf(k, "section");
    const section: PSection = {
      kind: "section",
      lineageId: e.lineageId,
      title: text(shown.fields.title) || shown.label,
      status: statusOf(k, fields.length > 0, moved !== null),
      changed: fields.length > 0,
      moved,
      fields,
      colour: colourOf.get(e.lineageId) ?? "#888",
      lessons: [],
      mainLessons: [],
    };
    sectionsByLineage.set(e.lineageId, section);
    return section;
  };

  const interleave = (mergedList: TreeEntity[], mainList: TreeEntity[]) => {
    const out = [...mergedList];
    mainList.forEach((e, i) => {
      if (now.has(key(e.kind, e.lineageId))) return;
      const prev = mainList[i - 1];
      const at =
        prev === undefined
          ? -1
          : out.findIndex((x) => x.lineageId === prev.lineageId);
      out.splice(at + 1, 0, e);
    });
    return out;
  };

  const sections = interleave(sectionOrder(now), sectionOrder(was)).map((s) => {
    const section = makeSection(s);
    const merged = now.has(key("section", s.lineageId))
      ? childrenOf(now, "lesson", s.lineageId)
      : [];
    section.lessons = interleave(
      merged,
      childrenOf(was, "lesson", s.lineageId)
    ).map((l) => {
      const lesson = makeLesson(l);
      const mergedGoals = now.has(key("lesson", l.lineageId))
        ? childrenOf(now, "learningGoal", l.lineageId)
        : [];
      lesson.goals = interleave(
        mergedGoals,
        childrenOf(was, "learningGoal", l.lineageId)
      ).map(makeGoal);
      lesson.movedOut = childrenOf(was, "learningGoal", l.lineageId)
        .filter((g) => {
          const n = now.get(key("learningGoal", g.lineageId));
          return n !== undefined && n.parent !== l.lineageId;
        })
        .map(makeGoal);
      return lesson;
    });
    return section;
  });

  const mainSections = sectionOrder(was).map((s) => {
    const section = makeSection(s);
    section.mainLessons = childrenOf(was, "lesson", s.lineageId).map((l) => {
      const lesson = makeLesson(l);
      lesson.mainGoals = childrenOf(was, "learningGoal", l.lineageId).map(
        makeGoal
      );
      return lesson;
    });
    return section;
  });

  const unassigned = [
    ...childrenOf(now, "learningGoal", null),
    ...childrenOf(was, "learningGoal", null).filter(
      (g) => !now.has(key("learningGoal", g.lineageId))
    ),
  ].map(makeGoal);
  for (const e of [...was.values(), ...now.values()]) {
    if (e.kind === "learningGoal") makeGoal(e);
  }

  const wasRel = liveRelations(mainTree.relations, was);
  const nowRel = liveRelations(mergedTree.relations, now);
  const deps: PDep[] = [];
  const allRel = new Map([...wasRel, ...nowRel]);
  for (const [k, r] of allRel) {
    if (r.kind !== "learningGoalDependency") continue;
    const dependent = goals.get(r.from);
    const prerequisite = goals.get(r.to);
    if (dependent === undefined || prerequisite === undefined) continue;
    const change = !wasRel.has(k) ? "added" : !nowRel.has(k) ? "removed" : null;
    dependent.needs.push({ goal: prerequisite, change });
    prerequisite.neededBy.push({ goal: dependent, change });
    if (change !== null) deps.push({ dependent, prerequisite, change });
  }

  const tally = (
    items: { status: Status; changed: boolean; moved: Move | null }[],
    total: number
  ) => {
    const t = { added: 0, archived: 0, changed: 0, moved: 0, total };
    for (const i of items) {
      if (i.status === "added") t.added++;
      else if (i.status === "archived") t.archived++;
      else {
        if (i.changed) t.changed++;
        if (i.moved !== null) t.moved++;
      }
    }
    return t;
  };
  const countLive = (kind: string) =>
    [...now.values()].filter((e) => e.kind === kind).length;

  return {
    sections,
    mainSections,
    unassigned,
    goals,
    lessons,
    deps,
    counts: {
      sections: tally([...sectionsByLineage.values()], countLive("section")),
      lessons: tally([...lessons.values()], countLive("lesson")),
      goals: tally([...goals.values()], countLive("learningGoal")),
      deps: {
        added: deps.filter((d) => d.change === "added").length,
        removed: deps.filter((d) => d.change === "removed").length,
        total: nowRel.size,
      },
    },
  };
};

export const isTouched = (x: { status: Status }) => x.status !== "unchanged";

export const depTouches = (goal: PGoal) =>
  goal.needs.some((d) => d.change !== null) ||
  goal.neededBy.some((d) => d.change !== null);

export const goalIsInteresting = (g: PGoal) => isTouched(g) || depTouches(g);

export const lessonTally = (lesson: PLesson) => {
  const t = { added: 0, archived: 0, changed: 0, moved: 0 };
  for (const g of lesson.goals) {
    if (g.status === "added") t.added++;
    else if (g.status === "archived") t.archived++;
    else {
      if (g.changed) t.changed++;
      if (g.moved !== null) t.moved++;
    }
  }
  return t;
};

export const lessonDeps = (model: Model, lessonLineage: string) =>
  model.deps.filter((d) => d.dependent.lessonLineage === lessonLineage);

export interface DepBundle {
  readonly from: string | null;
  readonly to: string | null;
  readonly deps: PDep[];
}

export const depBundles = (model: Model): DepBundle[] => {
  const byPair = new Map<string, DepBundle>();
  for (const d of model.deps) {
    const from = d.prerequisite.lessonLineage;
    const to = d.dependent.lessonLineage;
    const k = `${from ?? ""}→${to ?? ""}`;
    const b = byPair.get(k) ?? { from, to, deps: [] };
    b.deps.push(d);
    byPair.set(k, b);
  }
  return [...byPair.values()];
};

export type DiffPart = {
  readonly kind: "same" | "added" | "removed";
  readonly text: string;
};

const lcsTable = (a: readonly string[], b: readonly string[]) => {
  const w = b.length + 1;
  const L = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      L[i * w + j] =
        a[i] === b[j]
          ? (L[(i + 1) * w + j + 1] ?? 0) + 1
          : Math.max(L[(i + 1) * w + j] ?? 0, L[i * w + j + 1] ?? 0);
  return L;
};

export const wordDiff = (before: string, after: string): DiffPart[] => {
  const a = before.split(/(\s+)/).filter((t) => t !== "");
  const b = after.split(/(\s+)/).filter((t) => t !== "");
  if (a.length * b.length > 250_000) {
    return [
      { kind: "removed", text: before },
      { kind: "added", text: after },
    ];
  }
  const w = b.length + 1;
  const L = lcsTable(a, b);
  const out: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], t: string) => {
    const last = out[out.length - 1];
    if (last !== undefined && last.kind === kind)
      out[out.length - 1] = { kind, text: last.text + t };
    else out.push({ kind, text: t });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("same", a[i] ?? "");
      i++;
      j++;
    } else if ((L[(i + 1) * w + j] ?? 0) >= (L[i * w + j + 1] ?? 0))
      push("removed", a[i++] ?? "");
    else push("added", b[j++] ?? "");
  }
  while (i < a.length) push("removed", a[i++] ?? "");
  while (j < b.length) push("added", b[j++] ?? "");
  return out;
};
