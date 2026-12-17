import type { NodeOf, Rule } from "./rule.ts";

type Name = NodeOf<"Identifier"> | NodeOf<"JSXIdentifier">;

type Text = NodeOf<"Literal"> | NodeOf<"TemplateElement">;

const wordsOf = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_$]+/g, " ")
    .toLowerCase();

const RETIRED_WORDS = /\bbeats?\b|\bclip mockup chapters?\b/;

const RETIRED_TEXT =
  /clip[_-]mockup[_-]chapter(?!_id_idx\b)|\bbeat_(?:learning_goal|id)\b|^beats?$/i;

const rule: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow the retired planning names in identifiers and strings: Beat and Clip Mockup Chapter are gone, a Video is planned as its Chapters.",
    },
    schema: [],
    messages: {
      identifier:
        "'{{name}}' names a retired planning noun. Beats and Clip Mockup Chapters are gone (ADR 0065, mattpocock/personal-wiki#1046): a Video is planned as its real Chapters, and each Clip Mockup lives inside one.",
      string:
        "This string names a retired planning noun ('{{name}}'). Beats and Clip Mockup Chapters are gone (ADR 0065, mattpocock/personal-wiki#1046): a Video is planned as its real Chapters.",
    },
  },
  create(context) {
    const reported = new Set<number>();

    const check = (node: Name) => {
      if (!RETIRED_WORDS.test(wordsOf(node.name))) return;
      if (reported.has(node.range[0])) return;
      reported.add(node.range[0]);
      context.report({
        node,
        messageId: "identifier",
        data: { name: node.name },
      });
    };

    const checkText = (node: Text, text: string) => {
      const match = RETIRED_TEXT.exec(text);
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
    };
  },
};

export default rule;
