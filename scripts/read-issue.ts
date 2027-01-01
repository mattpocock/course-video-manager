import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { z } from "zod";

const WRITE_ACCESS_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];

export const isTrustedAssociation = (association: string): boolean =>
  WRITE_ACCESS_ASSOCIATIONS.includes(association);

const Issue = z.object({
  body: z.string().nullable(),
  labels: z.array(z.object({ name: z.string() })),
  state: z.string(),
  title: z.string(),
  user: z.object({ login: z.string() }).nullable(),
});

const CommentPages = z.array(
  z.array(
    z.object({
      author_association: z.string(),
      body: z.string().nullable(),
      created_at: z.string(),
      user: z.object({ login: z.string() }).nullable(),
    })
  )
);

const gh = (args: readonly string[]): unknown =>
  JSON.parse(
    execFileSync("gh", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
  );

export const readIssue = (number: string): string => {
  const issue = Issue.parse(
    gh(["api", `repos/{owner}/{repo}/issues/${number}`])
  );
  const all = CommentPages.parse(
    gh([
      "api",
      "--paginate",
      "--slurp",
      `repos/{owner}/{repo}/issues/${number}/comments?per_page=100`,
    ])
  ).flat();
  const trusted = all.filter((c) => isTrustedAssociation(c.author_association));
  const sections = [
    `# #${number}: ${issue.title}`,
    [
      `state: ${issue.state}`,
      `author: ${issue.user?.login ?? "unknown"}`,
      `labels: ${issue.labels.map((l) => l.name).join(", ") || "(none)"}`,
    ].join("\n"),
    issue.body ?? "",
    ...trusted.map(
      (c) =>
        `## Comment by ${c.user?.login ?? "unknown"} (${c.created_at})\n\n${c.body ?? ""}`
    ),
  ];
  const omitted = all.length - trusted.length;
  if (omitted > 0) {
    sections.push(
      `(${omitted} comment(s) left out: written by people without write access to this repo.)`
    );
  }
  return sections.join("\n\n");
};

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const number = process.argv[2] ?? "";
  if (!/^\d+$/.test(number)) {
    process.stderr.write("Usage: node scripts/read-issue.ts <issue number>\n");
    process.exit(1);
  }
  process.stdout.write(`${readIssue(number)}\n`);
}
