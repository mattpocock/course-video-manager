import { execFileSync } from "node:child_process";
import { z } from "zod";

export interface CommentAuthor {
  readonly association: string;
  readonly login: string | undefined;
  readonly type: string | undefined;
}

const WRITE_ACCESS_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];
const REVIEW_AGENT_LOGINS = ["github-actions", "github-actions[bot]"];

export const isTrustedAuthor = (author: CommentAuthor): boolean =>
  WRITE_ACCESS_ASSOCIATIONS.includes(author.association) ||
  (author.type === "Bot" && REVIEW_AGENT_LOGINS.includes(author.login ?? ""));

const RestComments = z.array(
  z.object({
    author_association: z.string(),
    body: z.string().nullable(),
    created_at: z.string(),
    user: z.object({ login: z.string(), type: z.string() }).nullable(),
  })
);

export interface IssueComment {
  readonly author: string;
  readonly body: string;
  readonly createdAt: string;
}

export const fetchTrustedComments = (
  number: string
): { comments: IssueComment[]; omitted: number } => {
  const pages = execFileSync(
    "gh",
    [
      "api",
      "--paginate",
      "--slurp",
      `repos/{owner}/{repo}/issues/${number}/comments?per_page=100`,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  const all = z.array(RestComments).parse(JSON.parse(pages)).flat();
  const comments = all
    .filter((c) =>
      isTrustedAuthor({
        association: c.author_association,
        login: c.user?.login,
        type: c.user?.type,
      })
    )
    .map((c) => ({
      author: c.user?.login ?? "unknown",
      body: c.body ?? "",
      createdAt: c.created_at,
    }));
  return { comments, omitted: all.length - comments.length };
};
