import path from "node:path";

export interface PathBan {
  name: string;
  message: string;
  importNames?: string[];
  allowTypeImports?: boolean;
}

export interface PatternBan {
  group: string[];
  message: string;
  allowTypeImports?: boolean;
}

export interface Bans {
  paths: PathBan[];
  patterns: PatternBan[];
}

interface Override {
  files: string[];
  excludeFiles: string[];
  bans: Bans;
}

export interface ImportBans {
  root: Bans;
  overrides: Override[];
}

const NONE: Bans = { paths: [], patterns: [] };

const PATH_KEYS = new Set([
  "name",
  "message",
  "importNames",
  "allowTypeImports",
]);
const PATTERN_KEYS = new Set(["group", "message", "allowTypeImports"]);
const OPTION_KEYS = new Set(["paths", "patterns"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const fail = (message: string): never => {
  throw new Error(`local/import-type-bans: ${message}`);
};

const checkKeys = (
  value: Record<string, unknown>,
  known: Set<string>,
  where: string
) => {
  for (const key of Object.keys(value)) {
    if (!known.has(key)) {
      fail(
        `${where} sets "${key}", which this rule does not mirror. Teach lint/rules/import-bans.ts what it means for import("pkg") types before using it.`
      );
    }
  }
};

const pathBan = (entry: unknown): PathBan => {
  if (!isRecord(entry) || typeof entry.name !== "string") {
    return fail("every paths entry needs a name");
  }
  checkKeys(entry, PATH_KEYS, `the paths entry for "${entry.name}"`);
  const { name, message, importNames, allowTypeImports } = entry;
  return {
    name,
    message: typeof message === "string" ? message : "",
    ...(isStrings(importNames) ? { importNames } : {}),
    ...(allowTypeImports === true ? { allowTypeImports } : {}),
  };
};

const patternBan = (entry: unknown): PatternBan => {
  if (!isRecord(entry) || !isStrings(entry.group)) {
    return fail("every patterns entry needs a group of strings");
  }
  checkKeys(entry, PATTERN_KEYS, "a patterns entry");
  const { group, message, allowTypeImports } = entry;
  return {
    group,
    message: typeof message === "string" ? message : "",
    ...(allowTypeImports === true ? { allowTypeImports } : {}),
  };
};

const bansOf = (setting: unknown): Bans => {
  if (!Array.isArray(setting)) return NONE;
  const severity: unknown = setting[0];
  const options: unknown = setting[1];
  if (severity === "off" || !isRecord(options)) return NONE;
  checkKeys(options, OPTION_KEYS, "no-restricted-imports");
  const { paths, patterns } = options;
  return {
    paths: Array.isArray(paths) ? paths.map(pathBan) : [],
    patterns: Array.isArray(patterns) ? patterns.map(patternBan) : [],
  };
};

const stripComments = (source: string) =>
  source.replace(
    /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (_, string: string | undefined) => string ?? ""
  );

export const parseImportBans = (source: string): ImportBans => {
  const config: unknown = JSON.parse(stripComments(source));
  if (!isRecord(config)) return fail("the config is not an object");
  const rules = isRecord(config.rules) ? config.rules : {};
  const overrides = Array.isArray(config.overrides) ? config.overrides : [];
  return {
    root: bansOf(rules["no-restricted-imports"]),
    overrides: overrides.flatMap((override: unknown) => {
      if (!isRecord(override) || !isRecord(override.rules)) return [];
      if (!("no-restricted-imports" in override.rules)) return [];
      return [
        {
          files: isStrings(override.files) ? override.files : [],
          excludeFiles: isStrings(override.excludeFiles)
            ? override.excludeFiles
            : [],
          bans: bansOf(override.rules["no-restricted-imports"]),
        },
      ];
    }),
  };
};

const matches = (file: string, globs: string[]) =>
  globs.some((glob) => path.matchesGlob(file, glob));

export const bansFor = (bans: ImportBans, file: string): Bans =>
  bans.overrides.reduce(
    (current, override) =>
      matches(file, override.files) && !matches(file, override.excludeFiles)
        ? override.bans
        : current,
    bans.root
  );

export const typeImportBan = (
  bans: Bans,
  source: string,
  head: string | undefined
): string | undefined => {
  const byPath = bans.paths.find(
    (ban) =>
      ban.name === source &&
      ban.allowTypeImports !== true &&
      (ban.importNames === undefined ||
        head === undefined ||
        ban.importNames.includes(head))
  );
  if (byPath) return byPath.message;
  return bans.patterns.find(
    (ban) => ban.allowTypeImports !== true && matches(source, ban.group)
  )?.message;
};
