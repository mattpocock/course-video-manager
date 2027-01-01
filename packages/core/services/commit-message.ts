const lines = (message: string): string[] =>
  message.replace(/\r\n?/g, "\n").trim().split("\n");

export const commitMessageSummary = (message: string): string =>
  (lines(message)[0] ?? "").trim();

export const commitMessageBody = (message: string): string =>
  lines(message).slice(1).join("\n").trim();

export const commitMessage = (summary: string, body: string): string => {
  const rest = body.replace(/\r\n?/g, "\n").trim();
  return rest === "" ? summary.trim() : `${summary.trim()}\n\n${rest}`;
};

export const normalizedCommitMessage = (message: string): string =>
  commitMessage(commitMessageSummary(message), commitMessageBody(message));
