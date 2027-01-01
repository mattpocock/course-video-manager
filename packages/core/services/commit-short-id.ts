export const SHORT_COMMIT_ID_LENGTH = 7;

export const MIN_COMMIT_ID_PREFIX = 4;

export const shortCommitId = (id: string): string =>
  id.slice(0, SHORT_COMMIT_ID_LENGTH);
