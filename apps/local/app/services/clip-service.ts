/**
 * ClipService - Deep module with RPC transport for clip operations
 *
 * This service provides a simple, typed, Promise-based interface for all clip
 * and chapter operations. The frontend calls typed methods, and internally
 * these are dispatched through an RPC-style transport.
 *
 * Two transports are available:
 * - HTTP transport (production): Single fetch to /clip-service route
 * - Direct transport (tests): Calls handler directly with PGlite
 */

import { Schema } from "effect";
import type { InferSelectModel } from "drizzle-orm";
import type { clips, chapters, videos } from "@/db/schema";
import { parse409Message } from "@/services/version-not-draft-message";
import type { FootageStats } from "@cvm/core/services/db-footage-stats.server";
import type {
  MicEq,
  RecordingSessionScene,
} from "@cvm/core/features/videos/recorder";
// ============================================================================
// Database Types
// ============================================================================

export type Clip = InferSelectModel<typeof clips>;
export type Chapter = InferSelectModel<typeof chapters>;
export type AutofilledChapter = Chapter & { beforeClipId: string };
export type Video = InferSelectModel<typeof videos>;

// ============================================================================
// Insertion Point Types
// ============================================================================

/**
 * Internal insertion point type for database operations. Browser consumers
 * use FrontendInsertionPoint instead; server-side operations resolve it.
 */
export type InsertionPoint =
  | { type: "start" }
  | { type: "after-clip"; databaseClipId: string }
  | { type: "after-chapter"; chapterId: string };

/**
 * Position for creating chapters relative to a target item.
 * Used by createChapterAtPosition.
 */
export type Position = "before" | "after";
export type TargetItemType = "clip" | "chapter";

// ============================================================================
// Timeline Types
// ============================================================================

/**
 * Unified timeline item - either a clip or a chapter.
 * Returned by getTimeline, sorted by order.
 */
export type TimelineItem =
  { type: "clip"; data: Clip } | { type: "chapter"; data: Chapter };

// ============================================================================
// Direction Types
// ============================================================================

export type ReorderDirection = "up" | "down";

// ============================================================================
// Frontend Insertion Point Types
// ============================================================================

/**
 * Branded string types for frontend vs database IDs.
 * Frontend IDs are temporary (UUID generated on the client).
 * Database IDs come from the database after persistence.
 */
export type FrontendId = string & { readonly __brand: "FrontendId" };
export type DatabaseId = string & { readonly __brand: "DatabaseId" };

/**
 * Frontend insertion point - uses frontend IDs.
 * Used by the video editor reducer to track where new clips should go.
 */
export type FrontendInsertionPoint =
  | { type: "start" }
  | { type: "after-clip"; frontendClipId: FrontendId }
  | { type: "after-chapter"; frontendChapterId: FrontendId }
  | { type: "end" };

/**
 * Frontend timeline item types - items can be optimistic (not yet persisted)
 * or on-database (already saved).
 */
export type FrontendTimelineItem =
  | {
      type: "on-database";
      frontendId: FrontendId;
      databaseId: DatabaseId;
      shouldArchive?: boolean;
    }
  | { type: "optimistically-added"; frontendId: FrontendId }
  | {
      type: "chapter-on-database";
      frontendId: FrontendId;
      databaseId: DatabaseId;
    }
  | { type: "chapter-optimistically-added"; frontendId: FrontendId }
  | { type: "effect-clip-optimistically-added"; frontendId: FrontendId }
  | { type: "clip-mockup"; frontendId: FrontendId };

/**
 * Converts a frontend insertion point to a database insertion point.
 * This resolves optimistic items to their nearest persisted ancestor.
 *
 * Internal to ClipService - consumers pass FrontendInsertionPoint and items
 * to ClipService methods, and the conversion happens automatically.
 */
/** Check if an item is persisted and not pending archival */
const isPersistedAndActive = (
  c: FrontendTimelineItem
): c is
  | Extract<FrontendTimelineItem, { type: "on-database" }>
  | Extract<FrontendTimelineItem, { type: "chapter-on-database" }> =>
  (c.type === "on-database" && !c.shouldArchive) ||
  c.type === "chapter-on-database";

export const resolveInsertionPoint = (
  insertionPoint: FrontendInsertionPoint,
  items: FrontendTimelineItem[]
): InsertionPoint => {
  if (insertionPoint.type === "start") {
    return { type: "start" };
  }

  if (insertionPoint.type === "after-clip") {
    const frontendClipIndex = items.findIndex(
      (c) => c.frontendId === insertionPoint.frontendClipId
    );
    if (frontendClipIndex === -1) {
      throw new Error("Clip not found");
    }

    const previousPersistedItem = items
      .slice(0, frontendClipIndex + 1)
      .findLast(isPersistedAndActive);

    if (!previousPersistedItem) {
      return { type: "start" };
    }

    if (previousPersistedItem.type === "chapter-on-database") {
      return {
        type: "after-chapter",
        chapterId: previousPersistedItem.databaseId,
      };
    }

    return {
      type: "after-clip",
      databaseClipId: previousPersistedItem.databaseId,
    };
  }

  if (insertionPoint.type === "after-chapter") {
    const frontendChapterIndex = items.findIndex(
      (c) => c.frontendId === insertionPoint.frontendChapterId
    );
    if (frontendChapterIndex === -1) {
      throw new Error("Chapter not found");
    }

    const section = items[frontendChapterIndex]!;

    // If the section is persisted, use the new after-chapter API type
    if (section.type === "chapter-on-database") {
      return {
        type: "after-chapter",
        chapterId: section.databaseId,
      };
    }

    // Optimistic section (no DB ID yet) — fall back to last persisted item before it
    const previousPersistedItem = items
      .slice(0, frontendChapterIndex + 1)
      .findLast(isPersistedAndActive);

    if (!previousPersistedItem) {
      return { type: "start" };
    }

    if (previousPersistedItem.type === "chapter-on-database") {
      return {
        type: "after-chapter",
        chapterId: previousPersistedItem.databaseId,
      };
    }

    return {
      type: "after-clip",
      databaseClipId: previousPersistedItem.databaseId,
    };
  }

  if (insertionPoint.type === "end") {
    // Find the last persisted item (clip or section)
    const lastPersistedItem = items.findLast(isPersistedAndActive);

    if (!lastPersistedItem) {
      return { type: "start" };
    }

    if (lastPersistedItem.type === "chapter-on-database") {
      return {
        type: "after-chapter",
        chapterId: lastPersistedItem.databaseId,
      };
    }

    return {
      type: "after-clip",
      databaseClipId: lastPersistedItem.databaseId,
    };
  }

  throw new Error("Invalid insertion point");
};

// ============================================================================
// Input Types for Methods (Public - accept FrontendInsertionPoint)
// ============================================================================

export interface AppendClipsInput {
  videoId: string;
  insertionPoint: FrontendInsertionPoint;
  items: FrontendTimelineItem[];
  clips: readonly {
    inputVideo: string;
    startTime: number;
    endTime: number;
  }[];
}

export interface UpdateClipInput {
  id: string;
  scene: string;
  profile: string;
  pauseType: string;
}

export interface CreateChapterAtInsertionPointInput {
  videoId: string;
  name: string;
  insertionPoint: FrontendInsertionPoint;
  items: FrontendTimelineItem[];
}

export interface CreateChapterAtPositionInput {
  videoId: string;
  name: string;
  position: Position;
  targetItemId: string;
  targetItemType: TargetItemType;
}

export interface CreateEffectClipAtPositionInput {
  videoId: string;
  position: Position;
  targetItemId: string;
  targetItemType: TargetItemType;
  videoFilename: string;
  sourceStartTime: number;
  sourceEndTime: number;
  text: string;
  scene: string;
  profile: string;
  pauseType: string;
}

export interface AutofillChaptersInput {
  videoId: string;
  sections: Array<{ beforeClipId: string; title: string }>;
}

// ============================================================================
// Create Video From Selection Types
// ============================================================================

export type CreateVideoFromSelectionMode = "copy" | "move";

export interface CreateVideoFromSelectionInput {
  sourceVideoId: string;
  clipIds: string[];
  chapterIds: string[];
  title: string;
  mode: CreateVideoFromSelectionMode;
}

// ============================================================================
// Internal Input Types (for RPC events - use resolved InsertionPoint)
// ============================================================================

interface InternalAppendClipsInput {
  videoId: string;
  insertionPoint: InsertionPoint;
  clips: readonly {
    inputVideo: string;
    startTime: number;
    endTime: number;
    /** A CVM-recorder Clip's Recording Session and starting scene. */
    recordingSessionId?: string | null;
    scene?: string | null;
  }[];
}

interface InternalCreateChapterAtInsertionPointInput {
  videoId: string;
  name: string;
  insertionPoint: InsertionPoint;
}

// ============================================================================
// ClipService Interface
// ============================================================================

/**
 * The main ClipService interface. All methods return Promises.
 * No Effect.ts types are exposed to consumers.
 */
export interface ClipService {
  // Video fixture (primarily for tests)
  createVideo(title: string): Promise<Video>;

  // Timeline
  getTimeline(videoId: string): Promise<TimelineItem[]>;

  /**
   * How much Footage was filmed today and in the last 7 calendar days, and
   * the personal-best day of the last 365 (in `timeZone`, ending at `now`) —
   * see getFootageStats in
   * @cvm/core/services/db-footage-stats.server.
   */
  getFootageStats(input: {
    now: Date;
    timeZone: string;
  }): Promise<FootageStats>;

  // Clip operations
  appendClips(input: AppendClipsInput): Promise<Clip[]>;
  archiveClips(clipIds: string[]): Promise<void>;
  unarchiveClips(clipIds: string[]): Promise<void>;
  updateClips(clips: UpdateClipInput[]): Promise<void>;
  updatePause(clipId: string, pauseType: string): Promise<void>;
  /**
   * Set a Clip's Clip Zoom. Rejects any clip whose effective scene (Scene
   * Override, else recorded scene) is not a camera scene — see canZoomClip.
   */
  updateZoom(clipId: string, zoomType: string): Promise<void>;
  /**
   * Edit a Clip's text by hand. Its Transcript Words are rewritten to match
   * in the same write (`writeClipText`).
   */
  updateClipText(clipId: string, text: string): Promise<void>;
  /**
   * Set (or clear, with null) a CVM-recorder Clip's Scene Override. Refused on
   * an OBS Clip. Drops the Clip Zoom when the effective scene is not a camera
   * scene.
   */
  updateSceneOverride(
    clipId: string,
    sceneOverride: RecordingSessionScene | null
  ): Promise<void>;
  /**
   * Set the mic offset of the Recording Session a CVM-recorder Clip was cut
   * from — every Clip of that Session moves its sound, none moves its
   * picture. Refused on an OBS Clip.
   */
  updateMicOffset(clipId: string, micOffsetMs: number): Promise<void>;
  /**
   * Save the mic EQ every CVM-recorder Video is exported with. Every such
   * Video needs a new export; OBS Videos are untouched.
   */
  updateMicEq(micEq: MicEq): Promise<void>;
  reorderClip(clipId: string, direction: ReorderDirection): Promise<void>;

  archiveClipMockups(clipMockupIds: string[]): Promise<void>;
  unarchiveClipMockups(clipMockupIds: string[]): Promise<void>;
  reorderClipMockup(
    clipMockupId: string,
    direction: ReorderDirection
  ): Promise<void>;

  // Chapter operations
  createChapterAtInsertionPoint(
    input: CreateChapterAtInsertionPointInput
  ): Promise<Chapter>;
  createChapterAtPosition(
    input: CreateChapterAtPositionInput
  ): Promise<Chapter>;
  updateChapter(
    chapterId: string,
    name: string,
    expectedRev: number
  ): Promise<{ rev: number | null }>;
  archiveChapters(chapterIds: string[]): Promise<void>;
  reorderChapter(chapterId: string, direction: ReorderDirection): Promise<void>;

  // Effect clip operations
  createEffectClipAtPosition(
    input: CreateEffectClipAtPositionInput
  ): Promise<Clip>;

  // Video creation from selection
  createVideoFromSelection(
    input: CreateVideoFromSelectionInput
  ): Promise<Video>;

  // AI-driven bulk replace of all Chapters on a Video
  autofillChapters(input: AutofillChaptersInput): Promise<AutofilledChapter[]>;
}

// ============================================================================
// RPC Event Types (Internal)
// ============================================================================

/**
 * Discriminated union of all ClipService operations.
 * This is an internal implementation detail - not exported to consumers.
 */
export type ClipServiceEvent =
  | { type: "create-video"; title: string }
  | { type: "get-timeline"; videoId: string }
  | { type: "get-footage-stats"; now: string; timeZone: string }
  | { type: "append-clips"; input: InternalAppendClipsInput }
  | { type: "archive-clips"; clipIds: readonly string[] }
  | { type: "unarchive-clips"; clipIds: readonly string[] }
  | { type: "update-clips"; clips: readonly UpdateClipInput[] }
  | { type: "update-pause"; clipId: string; pauseType: string }
  | { type: "update-zoom"; clipId: string; zoomType: string }
  | { type: "update-clip-text"; clipId: string; text: string }
  | {
      type: "update-scene-override";
      clipId: string;
      sceneOverride: RecordingSessionScene | null;
    }
  | { type: "update-mic-offset"; clipId: string; micOffsetMs: number }
  | { type: "update-mic-eq"; micEq: MicEq }
  | { type: "reorder-clip"; clipId: string; direction: ReorderDirection }
  | { type: "archive-clip-mockups"; clipMockupIds: string[] }
  | { type: "unarchive-clip-mockups"; clipMockupIds: string[] }
  | {
      type: "reorder-clip-mockup";
      clipMockupId: string;
      direction: ReorderDirection;
    }
  | {
      type: "create-chapter-at-insertion-point";
      input: InternalCreateChapterAtInsertionPointInput;
    }
  | {
      type: "create-chapter-at-position";
      input: CreateChapterAtPositionInput;
    }
  | {
      type: "update-chapter";
      chapterId: string;
      name: string;
      expectedRev: number;
    }
  | { type: "archive-chapters"; chapterIds: readonly string[] }
  | {
      type: "reorder-chapter";
      chapterId: string;
      direction: ReorderDirection;
    }
  | {
      type: "create-effect-clip-at-position";
      input: CreateEffectClipAtPositionInput;
    }
  | {
      type: "create-video-from-selection";
      input: CreateVideoFromSelectionInput;
    }
  | {
      type: "autofill-chapters";
      input: AutofillChaptersInput;
    };

/** The one ClipServiceEvent of type `T`, the shape its handler takes. */
export type ClipServiceEventOf<T extends ClipServiceEvent["type"]> = Extract<
  ClipServiceEvent,
  { type: T }
>;

// ============================================================================
// Transport Type
// ============================================================================

/**
 * Transport function signature. Takes an event, returns a Promise of the result.
 * HTTP transport sends to /clip-service route.
 * Direct transport calls handler directly.
 */
export type ClipServiceTransport = (
  event: ClipServiceEvent
) => Promise<unknown>;

// ============================================================================
// Factory Function
// ============================================================================

const ChapterRevSchema = Schema.Struct({ rev: Schema.NullOr(Schema.Number) });

/**
 * Creates a ClipService instance using the provided transport.
 * This is the internal factory - consumers use createHttpClipService() or
 * createDirectClipService() (in test-utils, for tests) instead.
 */
export function createClipService(send: ClipServiceTransport): ClipService {
  return {
    async createVideo(title) {
      return send({ type: "create-video", title }) as Promise<Video>;
    },

    async getTimeline(videoId) {
      return send({ type: "get-timeline", videoId }) as Promise<TimelineItem[]>;
    },

    async getFootageStats({ now, timeZone }) {
      return send({
        type: "get-footage-stats",
        now: now.toISOString(),
        timeZone,
      }) as Promise<FootageStats>;
    },

    async appendClips(input) {
      const resolved = resolveInsertionPoint(input.insertionPoint, input.items);
      return send({
        type: "append-clips",
        input: {
          videoId: input.videoId,
          insertionPoint: resolved,
          clips: input.clips,
        },
      }) as Promise<Clip[]>;
    },

    async archiveClips(clipIds) {
      await send({ type: "archive-clips", clipIds });
    },

    async unarchiveClips(clipIds) {
      await send({ type: "unarchive-clips", clipIds });
    },

    async updateClips(clips) {
      await send({ type: "update-clips", clips });
    },

    async updatePause(clipId, pauseType) {
      await send({ type: "update-pause", clipId, pauseType });
    },

    async updateZoom(clipId, zoomType) {
      await send({ type: "update-zoom", clipId, zoomType });
    },

    async updateClipText(clipId, text) {
      await send({ type: "update-clip-text", clipId, text });
    },

    async updateSceneOverride(clipId, sceneOverride) {
      await send({ type: "update-scene-override", clipId, sceneOverride });
    },

    async updateMicOffset(clipId, micOffsetMs) {
      await send({ type: "update-mic-offset", clipId, micOffsetMs });
    },

    async updateMicEq(micEq) {
      await send({ type: "update-mic-eq", micEq });
    },

    async reorderClip(clipId, direction) {
      await send({ type: "reorder-clip", clipId, direction });
    },

    async archiveClipMockups(clipMockupIds) {
      await send({ type: "archive-clip-mockups", clipMockupIds });
    },

    async unarchiveClipMockups(clipMockupIds) {
      await send({ type: "unarchive-clip-mockups", clipMockupIds });
    },

    async reorderClipMockup(clipMockupId, direction) {
      await send({ type: "reorder-clip-mockup", clipMockupId, direction });
    },

    async createChapterAtInsertionPoint(input) {
      const resolved = resolveInsertionPoint(input.insertionPoint, input.items);
      return send({
        type: "create-chapter-at-insertion-point",
        input: {
          videoId: input.videoId,
          name: input.name,
          insertionPoint: resolved,
        },
      }) as Promise<Chapter>;
    },

    async createChapterAtPosition(input) {
      return send({
        type: "create-chapter-at-position",
        input,
      }) as Promise<Chapter>;
    },

    async updateChapter(chapterId, name, expectedRev) {
      return Schema.decodeUnknownSync(ChapterRevSchema)(
        await send({ type: "update-chapter", chapterId, name, expectedRev })
      );
    },

    async archiveChapters(chapterIds) {
      await send({ type: "archive-chapters", chapterIds });
    },

    async reorderChapter(chapterId, direction) {
      await send({ type: "reorder-chapter", chapterId, direction });
    },

    async createEffectClipAtPosition(input) {
      return send({
        type: "create-effect-clip-at-position",
        input,
      }) as Promise<Clip>;
    },

    async createVideoFromSelection(input) {
      return send({
        type: "create-video-from-selection",
        input,
      }) as Promise<Video>;
    },

    async autofillChapters(input) {
      return send({
        type: "autofill-chapters",
        input,
      }) as Promise<AutofilledChapter[]>;
    },
  };
}

// ============================================================================
// HTTP Transport Factory (for frontend)
// ============================================================================

/**
 * Creates a ClipService that sends events to the /api/clip-service route.
 * This is the transport used in production by the frontend.
 */
export function createHttpClipService(): ClipService {
  const send = async (event: ClipServiceEvent): Promise<unknown> => {
    const response = await fetch("/api/clip-service", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(event),
    });

    if (!response.ok) {
      const text = await response.text();
      // A 409 body is the server error's message (e.g. NotDraftError's
      // terminal "reload into the new Draft" message, #1403) — surface it
      // verbatim so the error overlay reads as guidance, not a status dump.
      if (response.status === 409) {
        throw new Error(parse409Message(text));
      }
      throw new Error(`ClipService request failed: ${response.status} ${text}`);
    }

    return response.json();
  };

  return createClipService(send);
}
