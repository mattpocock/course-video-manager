export const editorUrlOfOldAnimaticLink = (
  videoId: string,
  requestUrl: string
): string =>
  `/videos/${encodeURIComponent(videoId)}/edit${new URL(requestUrl).search}`;
