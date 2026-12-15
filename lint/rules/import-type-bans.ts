import { readFileSync } from "node:fs";
import path from "node:path";
import {
  bansFor,
  parseImportBans,
  typeImportBan,
  type ImportBans,
} from "./import-bans.ts";
import type { NodeOf, Rule } from "./rule.ts";

type ImportType = NodeOf<"TSImportType">;
type Qualifier = NonNullable<ImportType["qualifier"]>;

const configs = new Map<string, ImportBans>();

const configAt = (file: string): ImportBans => {
  const cached = configs.get(file);
  if (cached) return cached;
  const parsed = parseImportBans(readFileSync(file, "utf8"));
  configs.set(file, parsed);
  return parsed;
};

const headOf = (qualifier: Qualifier | null): string | undefined => {
  if (qualifier === null) return undefined;
  if (qualifier.type === "Identifier") return qualifier.name;
  if (qualifier.type === "TSQualifiedName") return headOf(qualifier.left);
  return undefined;
};

const configOption = (options: readonly unknown[]): string => {
  const [first] = options;
  if (
    typeof first === "object" &&
    first !== null &&
    "config" in first &&
    typeof first.config === "string"
  ) {
    return first.config;
  }
  throw new Error(
    'local/import-type-bans needs { "config": "<path to .oxlintrc.json>" }'
  );
};

const rule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        'Disallow import("pkg") types of a module no-restricted-imports bans for the file.',
    },
    schema: [
      {
        type: "object",
        properties: { config: { type: "string" } },
        required: ["config"],
        additionalProperties: false,
      },
    ],
    messages: {
      banned:
        "'{{source}}' is banned here, as a type too, by no-restricted-imports in .oxlintrc.json: {{message}}",
    },
  },
  create(context) {
    const config = path.resolve(context.cwd, configOption(context.options));
    const file = path
      .relative(context.cwd, context.filename)
      .split(path.sep)
      .join("/");
    const bans = bansFor(configAt(config), file);
    if (bans.paths.length === 0 && bans.patterns.length === 0) return {};
    return {
      TSImportType(node) {
        const source = node.source.value;
        const message = typeImportBan(bans, source, headOf(node.qualifier));
        if (message === undefined) return;
        context.report({
          node,
          messageId: "banned",
          data: { source, message },
        });
      },
    };
  },
};

export default rule;
