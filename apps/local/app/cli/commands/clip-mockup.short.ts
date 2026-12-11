import type { ShortScene } from "@/services/short-clip-mockup-frame";

/**
 * THE ORDER OF A SHORT: its first MOMENT — the first Clip or Clip Mockup on
 * its timeline, Chapters aside — is Camera, Matt to camera with the hook, and
 * every Clip Mockup after it is a Code moment. The Camera moment is either
 * the Camera Clip Mockup or, once the hook is filmed, a Clip: a filmed Clip
 * satisfies the rule too, so the author can delete the hook's Clip Mockup as
 * he goes.
 *
 * The scene is not stored on the row. It does not need to be: every write to
 * a Short's Clip Mockups goes through these checks, so a Clip Mockup's scene
 * is its position — Camera when it is the Short's first moment, Code
 * otherwise — and the frame CVM composed for it already shows it. Each check
 * says what the write would do to that order, and a write that would break it
 * is refused with the reason, before anything is captured or written. Clip
 * writes are not checked here.
 *
 * Pure, so each rule is one line of reasoning: the `add`, `update`, `move`
 * and `delete` verbs read the timeline and call these.
 */

export interface ShortTimelineItem {
  readonly type: string;
  readonly id: string;
}

export const momentsOf = <T extends ShortTimelineItem>(
  items: ReadonlyArray<T>
): T[] => items.filter((item) => item.type !== "chapter");

/** The scene the moment at this 1-based position of a Short must be. */
export const shortSceneAt = (position: number): ShortScene =>
  position === 1 ? "camera" : "code";

const SHORT_ORDER =
  "a Short opens with ONE Camera moment — the Camera Clip Mockup, or a filmed Clip — and every Clip Mockup after it is Code";

/**
 * `add`: the moments of the file, in file order, landing after
 * `momentsAbove` of the Short's moments (`mockupsAbove` of them Clip
 * Mockups). Each must name the scene its new position needs: Camera only
 * when it would open the Short.
 */
export const shortAddProblem = (
  above: { readonly moments: number; readonly mockups: number },
  moments: ReadonlyArray<{
    readonly entry: number;
    readonly scene: ShortScene | undefined;
  }>
): string | undefined => {
  for (const [i, moment] of moments.entries()) {
    const needed = shortSceneAt(above.moments + i + 1);
    if (moment.scene === undefined) {
      return `entry ${moment.entry} needs "scene" on a Short: "${needed}" here (${SHORT_ORDER})`;
    }
    if (moment.scene !== needed) {
      return needed === "camera"
        ? `entry ${moment.entry} would open this Short, so it must be "scene": "camera" (${SHORT_ORDER})`
        : `entry ${moment.entry} would be Clip Mockup ${above.mockups + i + 1} of this Short, so it must be "scene": "code" — the Short already opens with its Camera moment (${SHORT_ORDER})`;
    }
  }
  return undefined;
};

export const shortAddAboveCameraProblem = (
  momentsAbove: number,
  momentsTotal: number
): string | undefined =>
  momentsAbove === 0 && momentsTotal > 0
    ? `the run would land above this Short's Camera moment (${SHORT_ORDER}); place it after the Camera moment`
    : undefined;

/** `add` on a Landscape Video: the scenes are a Short's. */
export const landscapeAddProblem = (
  moments: ReadonlyArray<{
    readonly entry: number;
    readonly scene: ShortScene | undefined;
  }>
): string | undefined => {
  const scened = moments.find((m) => m.scene !== undefined);
  return scened === undefined
    ? undefined
    : `entry ${scened.entry} has "scene", which is for a Short's Clip Mockups only; this Video is Landscape`;
};

/**
 * `update`: a new picture for the Clip Mockup at this moment position. The
 * Camera moment has no picture of its own to change: CVM draws it.
 */
export const shortUpdateProblem = (
  entry: number,
  position: number
): string | undefined =>
  shortSceneAt(position) === "camera"
    ? `entry ${entry} gives a picture to this Short's first moment, its Camera moment, which CVM draws — change its "say" only (${SHORT_ORDER})`
    : undefined;

/**
 * `move`: the timeline as it is (Clips, Chapters and Clip Mockups), the
 * row being moved, and the row it will go before (`null`: the end). Refused
 * when a Clip Mockup that is not the Camera moment would open the Short.
 */
export const shortMoveProblem = (
  items: ReadonlyArray<ShortTimelineItem>,
  movedId: string,
  beforeId: string | null
): string | undefined => {
  const moved = items.find((r) => r.id === movedId);
  if (moved === undefined) return undefined;
  const rest = items.filter((r) => r.id !== movedId);
  const at = beforeId === null ? -1 : rest.findIndex((r) => r.id === beforeId);
  const after =
    at === -1
      ? [...rest, moved]
      : [...rest.slice(0, at), moved, ...rest.slice(at)];

  const opener = momentsOf(items)[0];
  const next = momentsOf(after)[0];
  if (next === undefined || next.type !== "clipMockup") return undefined;
  if (opener?.type === "clipMockup" && next.id === opener.id) return undefined;
  return opener?.id === movedId
    ? `Clip Mockup ${movedId} is this Short's Camera moment, so it stays first until a Clip sits before the Code moments (${SHORT_ORDER})`
    : `moving Clip Mockup ${movedId} there would put a Code moment before this Short's Camera moment (${SHORT_ORDER})`;
};

/**
 * `delete`: the Short's timeline, and the Clip Mockups going. The Camera
 * Clip Mockup may go once a Clip sits before every Code moment left, or with
 * every Code moment left; otherwise the next Code moment would open the Short.
 */
export const shortDeleteProblem = (
  items: ReadonlyArray<ShortTimelineItem>,
  deletedIds: ReadonlyArray<string>
): string | undefined => {
  const moments = momentsOf(items);
  const camera = moments[0];
  if (
    camera === undefined ||
    camera.type !== "clipMockup" ||
    !deletedIds.includes(camera.id)
  ) {
    return undefined;
  }
  const left = moments.filter((m) => !deletedIds.includes(m.id));
  const firstClip = left.findIndex((m) => m.type !== "clipMockup");
  const codeFirst = firstClip === -1 ? left.length : firstClip;
  return codeFirst === 0
    ? undefined
    : `Clip Mockup ${camera.id} is this Short's Camera moment; deleting it would leave a Code moment first. Change its "say" with 'update', film the hook as a Clip before the Code moments, or delete the ${codeFirst} after it too, in the same call or first (${SHORT_ORDER})`;
};
