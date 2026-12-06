import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { REV_TABLES } from "./stale-write-guard.server.js";

type Columns = { readonly bumps: string[]; readonly exempt: string[] };

const NOUN_TABLES = {
  sections: {
    table: schema.sections,
    bumps: ["title", "description"],
    exempt: [
      "id",
      "repoVersionId",
      "previousVersionSectionId",
      "lineageId",
      "archivedAt",
      "rev",
      "createdAt",
      "order",
    ],
  },
  lessons: {
    table: schema.lessons,
    bumps: [
      "title",
      "description",
      "icon",
      "priority",
      "dependencies",
      "authoringStatus",
      "optional",
    ],
    exempt: [
      "id",
      "sectionId",
      "previousVersionLessonId",
      "lineageId",
      "rev",
      "createdAt",
      "order",
      "archived",
    ],
  },
  videos: {
    table: schema.videos,
    bumps: [
      "title",
      "originalFootagePath",
      "body",
      "description",
      "script",
      "setupInstructions",
      "youtubeDraftTitle",
      "youtubeDraftDescription",
      "format",
      "recorder",
    ],
    exempt: [
      "id",
      "lessonId",
      "pitchId",
      "lineageId",
      "archived",
      "rev",
      "createdAt",
      "updatedAt",
    ],
  },
  beats: {
    table: schema.beats,
    bumps: ["kind", "title", "description"],
    exempt: ["id", "videoId", "order", "archived", "rev", "createdAt"],
  },
  clipMockups: {
    table: schema.clipMockups,
    bumps: [
      "line",
      "imagePath",
      "audioPath",
      "durationSeconds",
      "voiceStatus",
      "voiceError",
    ],
    exempt: [
      "id",
      "videoId",
      "chapterId",
      "order",
      "archived",
      "rev",
      "createdAt",
    ],
  },
  chapters: {
    table: schema.chapters,
    bumps: ["name"],
    exempt: ["id", "videoId", "order", "archived", "rev", "createdAt"],
  },
  pitches: {
    table: schema.pitches,
    bumps: [
      "title",
      "description",
      "contentPlan",
      "youtubeTitle",
      "youtubeThumbnailDescription",
      "newsletterTitle",
      "tweet",
      "priority",
      "effort",
    ],
    exempt: ["id", "archived", "rev", "createdAt", "updatedAt"],
  },
  deliverables: {
    table: schema.deliverables,
    bumps: ["title", "notes", "date", "status"],
    exempt: ["id", "archived", "rev", "createdAt", "updatedAt"],
  },
} satisfies Record<string, Columns & { table: object }>;

type NounTable = keyof typeof NOUN_TABLES;

const isNounTable = (name: string): name is NounTable =>
  Object.hasOwn(NOUN_TABLES, name);

type UnbumpedWrite = {
  readonly file: string;
  readonly line: number;
  readonly table: NounTable;
};

const aliasesIn = (source: string): Map<string, NounTable> => {
  const aliases = new Map<string, NounTable>(
    Object.keys(NOUN_TABLES)
      .filter(isNounTable)
      .map((name) => [name, name])
  );
  for (const [, name, alias] of source.matchAll(/\b(\w+) as (\w+)\b/g)) {
    if (name !== undefined && alias !== undefined && isNounTable(name)) {
      aliases.set(alias, name);
    }
  }
  return aliases;
};

const argumentAt = (source: string, open: number): string => {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const char = source[i];
    if (char === "(" || char === "{" || char === "[") depth++;
    if (char === ")" || char === "}" || char === "]") depth--;
    if (depth === 0) return source.slice(open + 1, i);
  }
  return source.slice(open + 1);
};

const topLevelParts = (object: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let inTemplate = false;
  let start = 0;
  for (let i = 0; i < object.length; i++) {
    const char = object[i];
    if (char === "`") inTemplate = !inTemplate;
    if (inTemplate) continue;
    if (char === "(" || char === "{" || char === "[") depth++;
    if (char === ")" || char === "}" || char === "]") depth--;
    if (char === "," && depth === 0) {
      parts.push(object.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(object.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== "");
};

const keysSet = (argument: string): string[] | "unreadable" => {
  const trimmed = argument.trim();
  if (!trimmed.startsWith("{")) return "unreadable";
  const keys: string[] = [];
  for (const part of topLevelParts(trimmed.slice(1, -1))) {
    const key = /^(\w+)\s*(?::|$)/.exec(part)?.[1];
    if (key === undefined) return "unreadable";
    keys.push(key);
  }
  return keys;
};

const writesAField = (table: NounTable, keys: string[] | "unreadable") => {
  if (keys === "unreadable") return true;
  const exempt: readonly string[] = NOUN_TABLES[table].exempt;
  return keys.some((key) => !exempt.includes(key));
};

const FUNCTION_START =
  /^\s*(export\s+(default\s+)?)?((const|let)\s+\w+\s*(:[^=]*)?=\s*(async\s+)?(\(|\w+\s*=>|function\b|Effect\.(fn|gen)\b)|(async\s+)?function\b|(async\s+)?\*?(?!(if|for|while|switch|catch)\b)\w+\s*\([^)]*\)\s*(:[^{]*)?\{\s*$)/;

const enclosingFunction = (lines: string[], line: number): string => {
  let start = line - 1;
  while (start > 0 && !FUNCTION_START.test(lines[start] ?? "")) start--;
  return lines.slice(start, line).join("\n");
};

const bumpsRevOf = (table: NounTable, body: string) =>
  [...body.matchAll(/bumpRev\(\s*\w+\s*,\s*(?:"(\w+)"|\w+)/g)].some(
    ([, noun]) =>
      noun === undefined ||
      Object.entries(REV_TABLES).some(
        ([key, spec]) => key === noun && spec.table === NOUN_TABLES[table].table
      )
  );

const findUnbumpedWrites = (file: string, source: string): UnbumpedWrite[] => {
  const aliases = aliasesIn(source);
  const lines = source.split("\n");
  const found: UnbumpedWrite[] = [];
  for (const match of source.matchAll(
    /\.update\(\s*(?:schema\.)?(\w+)\s*\)\s*\.set\(/g
  )) {
    const table = aliases.get(match[1] ?? "");
    if (table === undefined) continue;
    const keys = keysSet(argumentAt(source, match.index + match[0].length - 1));
    if (keys !== "unreadable" && keys.includes("rev")) continue;
    if (!writesAField(table, keys)) continue;
    const line = source.slice(0, match.index).split("\n").length;
    if (bumpsRevOf(table, enclosingFunction(lines, line))) continue;
    found.push({ file, line, table });
  }
  return found;
};

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const SCANNED = ["packages/core", "apps/local", "apps/remote"];
const isScanned = (file: string) =>
  /\.tsx?$/.test(file) &&
  !/\.test\.tsx?$/.test(file) &&
  !file.includes("node_modules") &&
  !file.includes("/dist/") &&
  !/(^|[/-])test-(utils|harness|setup)[/.-]/.test(file);

const sourceFiles = () =>
  SCANNED.flatMap((dir) =>
    readdirSync(path.join(REPO, dir), { recursive: true, encoding: "utf8" })
      .map((file) => path.join(dir, file))
      .filter(isScanned)
  );

describe("every column of the eight nouns is classified", () => {
  it("covers every table the guard knows", () => {
    expect(
      new Set(Object.values(NOUN_TABLES).map((spec) => spec.table))
    ).toEqual(new Set(Object.values(REV_TABLES).map((noun) => noun.table)));
  });

  it.each(Object.entries(NOUN_TABLES))("%s", (_name, spec) => {
    expect(Object.keys(getTableColumns(spec.table)).toSorted()).toEqual(
      [...spec.bumps, ...spec.exempt].toSorted()
    );
  });
});

describe("findUnbumpedWrites", () => {
  it("finds a field write that never bumps the Rev", () => {
    const source = `
const renameVideo = (db, id, title) =>
  db.update(videos).set({ title }).where(eq(videos.id, id));
`;
    expect(findUnbumpedWrites("x.ts", source)).toEqual([
      { file: "x.ts", line: 3, table: "videos" },
    ]);
  });

  it("passes a write that bumps the Rev in its own set", () => {
    const source = `
const markReady = (db, id) =>
  db.update(clipMockups).set({ voiceStatus: "ready", rev: nextRev(r) });
`;
    expect(findUnbumpedWrites("x.ts", source)).toEqual([]);
  });

  it("passes a write whose function runs the guard first", () => {
    const source = `
  const updateBeat = Effect.fn("updateBeat")(function* (id, columns, rev) {
    yield* bumpRev(db, "beat", id, rev);
    yield* makeDbCall(() => db.update(beats).set(columns));
  });
`;
    expect(findUnbumpedWrites("x.ts", source)).toEqual([]);
  });

  it("passes a move, a reorder, an archive and an updatedAt touch", () => {
    const source = `
const a = () => db.update(beats).set({ videoId, order });
const b = () => db.update(lessons).set({ archived: true });
const c = () => db.update(videos).set({ updatedAt: new Date() });
`;
    expect(findUnbumpedWrites("x.ts", source)).toEqual([]);
  });

  it("reads past a template literal holding a comma", () => {
    const source = `
const a = () => db.update(videos).set({ updatedAt: sql\`now(), x\`, archived });
`;
    expect(findUnbumpedWrites("x.ts", source)).toEqual([]);
  });

  it("does not count a bumpRev for another noun", () => {
    const source = `
const a = Effect.fn("a")(function* (db, id) {
  yield* bumpRev(db, "lesson", id, 0);
  yield* db.update(videos).set({ title: "x" });
});
`;
    expect(findUnbumpedWrites("x.ts", source)).toMatchObject([
      { table: "videos" },
    ]);
  });

  it("does not borrow the previous method's bumpRev", () => {
    const source = `
const ops = {
  rename(db, id) {
    return bumpRev(db, "video", id, 0);
  },
  retitle(db, id) {
    return db.update(videos).set({ title: "x" });
  },
};
`;
    expect(findUnbumpedWrites("x.ts", source)).toMatchObject([
      { table: "videos" },
    ]);
  });

  it("treats a set it cannot read as a field write", () => {
    const source = `
const save = (db, set) => db.update(pitches).set({ ...set, updatedAt });
`;
    expect(findUnbumpedWrites("x.ts", source)).toEqual([
      { file: "x.ts", line: 2, table: "pitches" },
    ]);
  });

  it("sees a table imported under another name", () => {
    const source = `
import { videos as videosTable } from "@/db/schema";
const save = (db, script) => db.update(videosTable).set({ script });
`;
    expect(findUnbumpedWrites("x.ts", source)).toEqual([
      { file: "x.ts", line: 3, table: "videos" },
    ]);
  });
});

describe("no write to the eight nouns skips the Rev", () => {
  it("bumps, or runs the guard, wherever it writes one of their fields", () => {
    const unbumped = sourceFiles().flatMap((file) =>
      findUnbumpedWrites(file, readFileSync(path.join(REPO, file), "utf8"))
    );

    expect(unbumped).toEqual([]);
  });
});
