import { execFileSync } from "node:child_process";
import { z } from "zod";
import { fetchTrustedComments } from "./comments";
import { log } from "./log";

const number = process.argv[2] ?? "";
if (!/^\d+$/.test(number)) {
  log.error("Usage: pnpm exec tsx .sandcastle/read-issue.ts <issue number>");
  process.exit(1);
}

const issue = z
  .object({
    body: z.string().nullable(),
    labels: z.array(z.object({ name: z.string() })),
    state: z.string(),
    title: z.string(),
    user: z.object({ login: z.string() }).nullable(),
  })
  .parse(
    JSON.parse(
      execFileSync("gh", ["api", `repos/{owner}/{repo}/issues/${number}`], {
        encoding: "utf8",
      })
    )
  );
const { comments, omitted } = fetchTrustedComments(number);

const sections = [
  `# #${number}: ${issue.title}`,
  [
    `state: ${issue.state}`,
    `author: ${issue.user?.login ?? "unknown"}`,
    `labels: ${issue.labels.map((l) => l.name).join(", ") || "(none)"}`,
  ].join("\n"),
  issue.body ?? "",
  ...comments.map(
    (c) => `## Comment by ${c.author} (${c.createdAt})\n\n${c.body}`
  ),
];
if (omitted > 0) {
  sections.push(
    `(${omitted} comment(s) left out: written by people without write access to this repo.)`
  );
}
log.info(sections.join("\n\n"));
