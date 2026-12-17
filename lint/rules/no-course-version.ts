import type { NodeOf, Rule } from "./rule.ts";

type Name = NodeOf<"Identifier"> | NodeOf<"JSXIdentifier">;

type Text = NodeOf<"Literal"> | NodeOf<"TemplateElement">;

const COURSE_VERSION_NAME = /courseVersion|repoVersion/i;

const COURSE_VERSION_TEXT = new RegExp(
  `${COURSE_VERSION_NAME.source}|course_version`,
  "i"
);

const allowedKeysOf = (options: unknown): ReadonlySet<string> => {
  if (
    typeof options !== "object" ||
    options === null ||
    !("allowedKeys" in options) ||
    !Array.isArray(options.allowedKeys)
  ) {
    return new Set();
  }
  const keys: unknown[] = options.allowedKeys;
  return new Set(keys.filter((key): key is string => typeof key === "string"));
};

const standsAsKey = (node: Name): boolean => {
  const parent = node.parent;
  if (parent.type === "MemberExpression") {
    return parent.property === node && !parent.computed;
  }
  if (parent.type === "Property") {
    return parent.key === node && !parent.computed && !parent.shorthand;
  }
  if (
    parent.type === "TSPropertySignature" ||
    parent.type === "PropertyDefinition"
  ) {
    return parent.key === node && !parent.computed;
  }
  return false;
};

const rule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow the CourseVersion names in identifiers, strings and comments: say Commit or Draft.",
    },
    schema: [
      {
        type: "object",
        properties: {
          allowedKeys: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      identifier:
        "'{{name}}' names a CourseVersion. Say Commit or Draft (GLOSSARY.md, ADR 0059 (mattpocock/personal-wiki#1039)): the Drizzle table is `commits`, its relation `commit`, and the owner key `commitId`.",
      comment:
        "This comment names a CourseVersion ('{{name}}'). Say Commit or Draft (GLOSSARY.md, ADR 0059 (mattpocock/personal-wiki#1039)).",
      string:
        "This string names a CourseVersion ('{{name}}'). Say Commit or Draft (GLOSSARY.md, ADR 0059 (mattpocock/personal-wiki#1039)): the table is `commit`, its owner key `commit_id`.",
    },
  },
  create(context) {
    const allowed = allowedKeysOf(context.options[0]);
    const reported = new Set<number>();

    const check = (node: Name) => {
      if (!COURSE_VERSION_NAME.test(node.name)) return;
      if (allowed.has(node.name) && standsAsKey(node)) return;
      if (reported.has(node.range[0])) return;
      reported.add(node.range[0]);
      context.report({
        node,
        messageId: "identifier",
        data: { name: node.name },
      });
    };

    const withoutAllowed = (text: string): string => {
      let rest = text;
      for (const key of allowed) rest = rest.split(key).join("");
      return rest;
    };

    const checkText = (node: Text, text: string) => {
      const match = COURSE_VERSION_TEXT.exec(withoutAllowed(text));
      if (!match) return;
      context.report({ node, messageId: "string", data: { name: match[0] } });
    };

    return {
      Identifier: check,
      JSXIdentifier: check,
      Literal(node) {
        if (typeof node.value === "string") checkText(node, node.value);
      },
      TemplateElement(node) {
        checkText(node, node.value.raw);
      },
      "Program:exit"() {
        for (const comment of context.sourceCode.getAllComments()) {
          const match = COURSE_VERSION_TEXT.exec(withoutAllowed(comment.value));
          if (match) {
            context.report({
              loc: comment.loc,
              messageId: "comment",
              data: { name: match[0] },
            });
          }
        }
      },
    };
  },
};

export default rule;
