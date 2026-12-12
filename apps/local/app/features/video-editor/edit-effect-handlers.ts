import type { DB } from "@/db/schema";
import type {
  ClipReducerAction,
  ClipReducerEffect,
  ClipReducerState,
  DatabaseId,
} from "@/features/video-editor/clip-state-reducer";
import {
  INSERTION_POINT_ID,
  RECORDING_SESSION_PANELS_ID,
} from "@/features/video-editor/constants";
import type { ClipService } from "@/services/clip-service";
import type { EffectsMap } from "use-effect-reducer";
import { diagramChannel } from "@/lib/diagram-protocol";
import { takesSavedInto, type TakeSaver } from "./take-saver";
import { after } from "@/packages/clock";

export interface EditEffectHandlersDeps {
  videoId: string;
  clipService: ClipService;
  /** The clip state as it is now, for a handler that reads it later. */
  getClipState: () => ClipReducerState;
  revalidate: () => void;
  whiteNoiseAssetPath: string;
  /** The Recorder's `TakeSaver`: how this Video's Takes become Clips. */
  saveTakes: TakeSaver;
  /** `UploadContext.startClipTranscription`: enqueue the Job under its id. */
  startClipTranscription: (
    jobId: string,
    videoId: string,
    clipIds: readonly DatabaseId[]
  ) => void;
}

export function createEditEffectHandlers(
  deps: EditEffectHandlersDeps
): EffectsMap<ClipReducerState, ClipReducerAction, ClipReducerEffect> {
  const {
    videoId,
    clipService,
    getClipState,
    revalidate,
    whiteNoiseAssetPath,
    saveTakes,
    startClipTranscription,
  } = deps;

  const clipMockupsWritten =
    (dispatch: (event: ClipReducerAction) => void) => () => {
      dispatch({ type: "clip-mockups-written" });
      revalidate();
    };

  return {
    "archive-clips": (_state, effect, dispatch) => {
      clipService.archiveClips(effect.clipIds).catch((error) => {
        dispatch({
          type: "effect-failed",
          effectType: "archive-clips",
          message:
            error instanceof Error ? error.message : "Failed to archive clips",
        });
      });
    },
    "unarchive-clips": (_state, effect, dispatch) => {
      clipService.unarchiveClips(effect.clipIds).catch((error) => {
        dispatch({
          type: "clip-restore-failed",
          clipIds: effect.clipIds,
          message:
            error instanceof Error
              ? error.message
              : "Failed to unarchive clips",
        });
      });
    },
    "archive-clip-mockups": (_state, effect, dispatch) => {
      clipService
        .archiveClipMockups(effect.clipMockupIds)
        .then(clipMockupsWritten(dispatch), (error) => {
          dispatch({
            type: "clip-mockups-write-failed",
            effectType: "archive-clip-mockups",
            clipMockupIds: effect.clipMockupIds,
            message:
              error instanceof Error
                ? error.message
                : "Failed to delete the Clip Mockup",
          });
        });
    },
    "unarchive-clip-mockups": (_state, effect, dispatch) => {
      clipService
        .unarchiveClipMockups(effect.clipMockupIds)
        .then(clipMockupsWritten(dispatch), (error) => {
          dispatch({
            type: "clip-mockups-write-failed",
            effectType: "unarchive-clip-mockups",
            clipMockupIds: effect.clipMockupIds,
            message:
              error instanceof Error
                ? error.message
                : "Failed to restore the Clip Mockup",
          });
        });
    },
    "reorder-clip-mockup": (_state, effect, dispatch) => {
      clipService
        .reorderClipMockup(effect.clipMockupId, effect.direction)
        .then(clipMockupsWritten(dispatch), (error) => {
          dispatch({
            type: "clip-mockup-move-failed",
            message:
              error instanceof Error
                ? error.message
                : "Failed to move the Clip Mockup",
          });
        });
    },
    "transcribe-clips": (_state, effect) => {
      // The Sidecar runs it as a Job; its Job Events bring each Clip back
      // (`use-clip-transcription-jobs.ts`), even to a tab opened later.
      startClipTranscription(effect.jobId, videoId, effect.clipIds);
    },
    "scroll-to-insertion-point": () => {
      // The clip store starts an effect before React renders its event, and
      // the panel to scroll to may be new in it (a Session that just began
      // recording): scroll once that render is on screen.
      const frame = requestAnimationFrame(scrollToInsertionPoint);
      return () => cancelAnimationFrame(frame);
    },
    "update-clips": (_state, effect, dispatch) => {
      // Transform tuple format [id, { scene, profile, pauseType }] to UpdateClipInput
      const clipsInput = effect.clips.map(([id, data]) => ({
        id,
        scene: data.scene,
        profile: data.profile,
        pauseType: data.pauseType,
      }));
      clipService.updateClips(clipsInput).catch((error) => {
        dispatch({
          type: "effect-failed",
          effectType: "update-clips",
          message:
            error instanceof Error ? error.message : "Failed to update clips",
        });
      });
    },
    "update-zoom": (_state, effect, dispatch) => {
      clipService.updateZoom(effect.clipId, effect.zoomType).catch((error) => {
        dispatch({
          type: "effect-failed",
          effectType: "update-zoom",
          message:
            error instanceof Error ? error.message : "Failed to update zoom",
        });
      });
    },
    "update-clip-text": (_state, effect, dispatch) => {
      clipService.updateClipText(effect.clipId, effect.text).catch((error) => {
        dispatch({
          type: "effect-failed",
          effectType: "update-clip-text",
          message:
            error instanceof Error
              ? error.message
              : "Failed to save the Clip's transcript",
        });
      });
    },
    "update-scene-override": (_state, effect, dispatch) => {
      clipService
        .updateSceneOverride(effect.clipId, effect.sceneOverride)
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "update-scene-override",
            message:
              error instanceof Error
                ? error.message
                : "Failed to update the Scene Override",
          });
        });
    },
    "update-mic-offset": (_state, effect, dispatch) => {
      clipService
        .updateMicOffset(effect.clipId, effect.micOffsetMs)
        .catch((error) => {
          dispatch({
            type: "mic-offset-save-failed",
            effect,
            message:
              error instanceof Error
                ? error.message
                : "Failed to update the mic offset",
          });
        });
    },
    "update-mic-eq": (_state, effect, dispatch) => {
      clipService.updateMicEq(effect.micEq).catch((error) => {
        dispatch({
          type: "effect-failed",
          effectType: "update-mic-eq",
          message:
            error instanceof Error
              ? error.message
              : "Failed to update the mic EQ",
        });
      });
    },
    "update-pause": (_state, effect, dispatch) => {
      clipService
        .updatePause(effect.clipId, effect.pauseType)
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "update-pause",
            message:
              error instanceof Error ? error.message : "Failed to update pause",
          });
        });
    },
    "reorder-clip": (_state, effect, dispatch) => {
      clipService
        .reorderClip(effect.clipId, effect.direction)
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "reorder-clip",
            message:
              error instanceof Error ? error.message : "Failed to reorder clip",
          });
        });
    },
    "reorder-chapter": (_state, effect, dispatch) => {
      clipService
        .reorderChapter(effect.chapterId, effect.direction)
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "reorder-chapter",
            message:
              error instanceof Error
                ? error.message
                : "Failed to reorder chapter",
          });
        });
    },
    "archive-chapters": (_state, effect, dispatch) => {
      clipService.archiveChapters(effect.chapterIds).catch((error) => {
        dispatch({
          type: "effect-failed",
          effectType: "archive-chapters",
          message:
            error instanceof Error
              ? error.message
              : "Failed to archive chapters",
        });
      });
    },
    "create-chapter": (state, effect, dispatch) => {
      clipService
        .createChapterAtInsertionPoint({
          videoId,
          name: effect.name,
          insertionPoint: effect.insertionPoint,
          items: state.items,
        })
        .then((chapter) => {
          dispatch({
            type: "chapter-created",
            frontendId: effect.frontendId,
            databaseId: chapter.id as DatabaseId,
          });
        })
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "create-chapter",
            message:
              error instanceof Error
                ? error.message
                : "Failed to create chapter",
          });
        });
    },
    "update-chapter": (_state, effect, dispatch) => {
      clipService
        .updateChapter(effect.chapterId, effect.name, effect.expectedRev)
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "update-chapter",
            message:
              error instanceof Error
                ? error.message
                : "Failed to update chapter",
          });
        });
    },
    "start-session-timeout": (_state, effect, dispatch) => {
      const cancelTimer = after(10_000, () => {
        dispatch({
          type: "session-polling-complete",
          sessionId: effect.sessionId,
        });
      });

      return cancelTimer;
    },
    "save-takes": (_state, { type: _, ...session }, dispatch) => {
      // The Diagram Playground actually creates auto-pin snapshots — it has
      // the tldraw editor and can render a thumbnail. We just tell it which
      // clip to pin and, on the ack, push the new pin into reducer state so
      // the clip's pin indicator updates without waiting for a reload.
      const unsubAck = diagramChannel.subscribeParent((msg) => {
        if (msg.type !== "snapshotForClipDone" || !msg.ok) return;
        const item = getClipState().items.find(
          (i) => i.type === "on-database" && i.databaseId === msg.clipId
        );
        if (item && item.type === "on-database") {
          dispatch({
            type: "update-clip-diagram-pin",
            clipId: item.frontendId,
            diagramSnapshotId: msg.snapshotId,
            diagramName: msg.diagramName,
          });
        }
        revalidate();
      });

      // Whichever Recorder made the Session saves its Takes.
      const stopSaving = saveTakes(
        session,
        takesSavedInto(session, getClipState, dispatch)
      );

      return () => {
        stopSaving();
        unsubAck();
      };
    },
    "snapshot-for-clip": (_state, effect) => {
      diagramChannel.sendToChild({
        type: "snapshotForClip",
        diagramId: effect.diagramId,
        clipId: effect.clipId,
      });
    },
    "persist-web-links": (_state, effect, dispatch) => {
      fetch(`/api/clips/${effect.clipId}/web-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ links: effect.links }),
      })
        .then((res) => {
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}: ${res.statusText}`);
          }
          return res.json();
        })
        .then((body: { webLinks: DB.ClipWebLink[] }) => {
          dispatch({
            type: "set-clip-web-links",
            clipId: effect.clipId,
            webLinks: body.webLinks,
          });
        })
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "persist-web-links",
            message:
              error instanceof Error
                ? error.message
                : "Failed to persist web links",
          });
        });
    },
    "delete-web-link": (_state, effect, dispatch) => {
      const clip = getClipState().items.find(
        (i) => i.type === "on-database" && i.frontendId === effect.clipId
      );
      const databaseClipId =
        clip?.type === "on-database" ? clip.databaseId : null;
      if (!databaseClipId) return;
      fetch(`/api/clips/${databaseClipId}/web-links`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ linkId: effect.linkId }),
      }).catch((error) => {
        dispatch({
          type: "effect-failed",
          effectType: "delete-web-link",
          message:
            error instanceof Error
              ? error.message
              : "Failed to delete web link",
        });
      });
    },
    "create-chapter-at": (_state, effect, dispatch) => {
      clipService
        .createChapterAtPosition({
          videoId,
          name: effect.name,
          position: effect.position,
          targetItemId: effect.targetItemId,
          targetItemType: effect.targetItemType,
        })
        .then((chapter) => {
          dispatch({
            type: "chapter-created",
            frontendId: effect.frontendId,
            databaseId: chapter.id as DatabaseId,
          });
        })
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "create-chapter-at",
            message:
              error instanceof Error
                ? error.message
                : "Failed to create chapter at position",
          });
        });
    },
    "create-effect-clip-at": (_state, effect, dispatch) => {
      clipService
        .createEffectClipAtPosition({
          videoId,
          position: effect.position,
          targetItemId: effect.targetItemId,
          targetItemType: effect.targetItemType,
          videoFilename: whiteNoiseAssetPath,
          sourceStartTime: effect.sourceStartTime,
          sourceEndTime: effect.sourceEndTime,
          text: effect.text,
          scene: effect.scene,
          profile: effect.profile,
          pauseType: effect.pauseType,
        })
        .then((clip) => {
          dispatch({
            type: "effect-clip-created",
            frontendId: effect.frontendId,
            databaseId: clip.id as DatabaseId,
          });
        })
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "create-effect-clip-at",
            message:
              error instanceof Error
                ? error.message
                : "Failed to create effect clip",
          });
        });
    },
    "revalidate-loader": () => {
      revalidate();
    },
  };
}

/**
 * Brings the insertion point into view: the recording Session's panel when
 * one is recording, else the Session panels, else the insertion point.
 */
const scrollToInsertionPoint = () => {
  const recordingPanel = document.querySelector("[data-session-recording]");
  if (recordingPanel) {
    recordingPanel.scrollIntoView({ behavior: "smooth", block: "end" });
    return;
  }
  const sessionPanels = document.getElementById(RECORDING_SESSION_PANELS_ID);
  if (sessionPanels) {
    sessionPanels.scrollIntoView({ behavior: "smooth", block: "end" });
    return;
  }
  const insertionPoint = document.getElementById(INSERTION_POINT_ID);
  if (insertionPoint) {
    insertionPoint.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }
};
