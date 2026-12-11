import { ANIMATIC_FPS, type AnimaticSegment } from "./animatic-timeline";

/**
 * How the Animatic's sidebar is grouped into the Video's Chapters.
 *
 * A Chapter is a heading, never a segment. It holds no frame and no speech of
 * its own, so nothing here touches the clock in `animatic-timeline.ts`: the
 * frame count, the total run time and the `14 / 61` position badge are the
 * same numbers with Chapters as without them. This module only decides which
 * rows sit under which title, and what the title says about them.
 *
 * Each Clip Mockup names the Chapter above it (ADR 0066), so membership is read off
 * `chapterId`, and the rows of a Chapter keep the order they arrive in.
 */

/** One Chapter as the sidebar needs it: its title and its place. */
export interface AnimaticChapter {
  readonly id: string;
  readonly name: string;
  /** Its timeline key, among the Video's Clips and Chapters. */
  readonly order: string;
}

/** One Clip Mockup row of the sidebar, with the index the player speaks in. */
export interface AnimaticChapterRow {
  readonly segment: AnimaticSegment;
  /**
   * The row's index in `AnimaticTimeline.segments` — what the highlight, the
   * ARROW keys and a seek all use. It counts Clip Mockups only, so a divider
   * never shifts it.
   */
  readonly index: number;
}

/** A Chapter, and the Clip Mockups that fall under it. */
export interface AnimaticChapterSection {
  readonly chapter: AnimaticChapter;
  readonly rows: readonly AnimaticChapterRow[];
  /** Rolled-up count of the rows under this title. Zero for an empty Chapter. */
  readonly mockupCount: number;
  /**
   * Rolled-up run time of those rows, in seconds — read off the frames, so the
   * Chapters' run times add up to the frame count the player really plays.
   */
  readonly runTimeSeconds: number;
  /** The frame the title seeks to, or `null` when the Chapter holds nothing. */
  readonly seekFrame: number | null;
  /** The index that seek selects, or `null` when the Chapter holds nothing. */
  readonly seekIndex: number | null;
}

export interface AnimaticChapterLayout {
  /**
   * The Clip Mockups with no Chapter, which an older app may have written.
   * They are PLAIN ROWS above every Chapter, with no invented heading.
   */
  readonly leadingRows: readonly AnimaticChapterRow[];
  readonly sections: readonly AnimaticChapterSection[];
}

/**
 * Group the timeline's segments under the Video's Chapters, in the order the
 * Chapters are given (timeline order, as the shared Animatic read returns
 * them). `segments` arrive in Animatic order, as `buildAnimaticTimeline`
 * returns them.
 */
export function buildAnimaticChapterLayout(params: {
  readonly segments: readonly AnimaticSegment[];
  readonly chapters: readonly AnimaticChapter[];
}): AnimaticChapterLayout {
  const rowsOf = new Map<string, AnimaticChapterRow[]>(
    params.chapters.map((chapter) => [chapter.id, []])
  );
  const leadingRows: AnimaticChapterRow[] = [];
  for (const [index, segment] of params.segments.entries()) {
    const chapterId = segment.mockup.chapterId;
    const owner = chapterId === null ? undefined : rowsOf.get(chapterId);
    (owner ?? leadingRows).push({ segment, index });
  }

  return {
    leadingRows,
    sections: params.chapters.map((chapter) =>
      rollUp(chapter, rowsOf.get(chapter.id) ?? [])
    ),
  };
}

/** A Chapter's own line in the sidebar: how many rows, and how long they run. */
function rollUp(
  chapter: AnimaticChapter,
  rows: readonly AnimaticChapterRow[]
): AnimaticChapterSection {
  const first = rows[0];
  const frames = rows.reduce(
    (total, row) => total + row.segment.durationInFrames,
    0
  );

  return {
    chapter,
    rows,
    mockupCount: rows.length,
    runTimeSeconds: frames / ANIMATIC_FPS,
    // An empty Chapter has nowhere to send the playhead, so it does not move
    // it. Seeking to the next Chapter's first frame would lie about what the
    // author clicked.
    seekFrame: first ? first.segment.startFrame : null,
    seekIndex: first ? first.index : null,
  };
}
