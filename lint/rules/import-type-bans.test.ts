import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { RuleTester } from "oxlint/plugins-dev";
import { describe, expect, it } from "vitest";
import { bansFor, parseImportBans } from "./import-bans.ts";
import importTypeBans from "./import-type-bans.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const CONFIG = `{
  // A comment, as .oxlintrc.json has.
  "rules": {
    "no-restricted-imports": [
      "error",
      {
        "paths": [
          { "name": "sonner", "message": "Use the toast wrapper." },
          { "name": "pg", "allowTypeImports": true, "message": "Use a factory." },
          {
            "name": "use-effect-reducer",
            "importNames": ["useEffectReducer"],
            "message": "Use the repo's hook. // not a comment"
          }
        ]
      }
    ]
  },
  "overrides": [
    {
      "files": ["src/owners/**"],
      "excludeFiles": ["**/*.test.ts"],
      "rules": {
        "no-restricted-imports": [
          "error",
          { "paths": [{ "name": "pg", "allowTypeImports": true, "message": "Use a factory." }] }
        ]
      }
    },
    {
      "files": ["src/playground/**"],
      "rules": {
        "no-restricted-imports": [
          "error",
          {
            "paths": [{ "name": "sonner", "message": "Toasts are off here." }],
            "patterns": [{ "group": ["**/ui/toast"], "message": "Toasts are off here." }]
          }
        ]
      }
    },
    {
      "files": ["src/free/**"],
      "rules": { "no-restricted-imports": "off" }
    },
    { "files": ["src/other/**"], "rules": { "complexity": "off" } }
  ]
}`;

const config = path.join(
  mkdtempSync(path.join(tmpdir(), "import-type-bans-")),
  "oxlintrc.json"
);
writeFileSync(config, CONFIG);

const options = [{ config }];
const banned = (source: string, message: string) => ({
  messageId: "banned",
  data: { source, message },
});

describe("bansFor", () => {
  const parsed = parseImportBans(CONFIG);

  it("takes the root bans where no override sets the rule", () => {
    expect(bansFor(parsed, "src/other/a.ts").paths.map((p) => p.name)).toEqual([
      "sonner",
      "pg",
      "use-effect-reducer",
    ]);
  });

  it("lets a matching override replace the root list", () => {
    expect(bansFor(parsed, "src/owners/a.ts").paths.map((p) => p.name)).toEqual(
      ["pg"]
    );
  });

  it("skips an override whose excludeFiles match", () => {
    expect(
      bansFor(parsed, "src/owners/a.test.ts").paths.map((p) => p.name)
    ).toEqual(["sonner", "pg", "use-effect-reducer"]);
  });

  it("has no bans where an override turns the rule off", () => {
    expect(bansFor(parsed, "src/free/a.ts")).toEqual({
      paths: [],
      patterns: [],
    });
  });

  it("fails loudly on an option it does not mirror", () => {
    expect(() =>
      parseImportBans(
        '{ "rules": { "no-restricted-imports": ["error", { "paths": [{ "name": "x", "allowImportNames": ["y"] }] }] } }'
      )
    ).toThrow(/allowImportNames/);
  });
});

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("import-type-bans", importTypeBans, {
  valid: [
    { code: 'type Pool = import("pg").Pool;', options },
    { code: 'type Client = typeof import("pg").Client;', options },
    {
      code: 'type State = import("use-effect-reducer").EffectReducer<string>;',
      options,
    },
    { code: 'type Lesson = import("./types").Lesson;', options },
    { code: 'type Toast = import("sonner-like").Toast;', options },
    {
      code: 'type Toast = typeof import("sonner").toast;',
      options,
      filename: "src/owners/toast.ts",
    },
    {
      code: 'type Toast = typeof import("sonner").toast;',
      options,
      filename: "src/free/toast.ts",
    },
    {
      code: 'import { toast } from "sonner";',
      options,
    },
  ],
  invalid: [
    {
      code: 'type Toast = typeof import("sonner").toast;',
      options,
      errors: [banned("sonner", "Use the toast wrapper.")],
    },
    {
      code: 'type Sonner = typeof import("sonner");',
      options,
      errors: [banned("sonner", "Use the toast wrapper.")],
    },
    {
      code: 'type Success = typeof import("sonner").toast.success;',
      options,
      filename: "src/owners/a.test.ts",
      errors: [banned("sonner", "Use the toast wrapper.")],
    },
    {
      code: 'type Hook = typeof import("use-effect-reducer").useEffectReducer;',
      options,
      errors: [
        banned("use-effect-reducer", "Use the repo's hook. // not a comment"),
      ],
    },
    {
      code: 'type Module = typeof import("use-effect-reducer");',
      options,
      errors: [
        banned("use-effect-reducer", "Use the repo's hook. // not a comment"),
      ],
    },
    {
      code: 'type Toast = typeof import("sonner").toast;',
      options,
      filename: "src/playground/a.ts",
      errors: [banned("sonner", "Toasts are off here.")],
    },
    {
      code: 'type Toast = typeof import("@/components/ui/toast").toast;',
      options,
      filename: "src/playground/a.ts",
      errors: [banned("@/components/ui/toast", "Toasts are off here.")],
    },
  ],
});
