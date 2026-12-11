import path from "node:path";
import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { STORAGE_FOLDERS, type StorageRoots } from "@/packages/storage";
import { resolveStoragePath } from "@/packages/storage/server";
import { locateClipMockupFile } from "./clip-mockup-files";
import { clipMockupSpeechOnsetSeconds } from "./clip-mockup-speech-onset.server";
import type { ClipMockupSegment } from "./clip-segment-args";
import { ExportError } from "./course-publish-errors";

const findClipMockupFile = (
  lineageId: string,
  relativePath: string,
  roots: StorageRoots,
  what: string
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const located = yield* locateClipMockupFile(lineageId, relativePath);
    if (yield* fs.exists(located)) return located;
    return yield* resolveStoragePath(
      path.posix.join(STORAGE_FOLDERS.clipMockups, lineageId, relativePath),
      roots,
      what
    );
  });

export const clipMockupRenderSegment = (
  lineageId: string,
  mockup: {
    readonly imagePath: string;
    readonly audioPath: string | null;
    readonly position: number;
    readonly holdSeconds: number;
  },
  roots: StorageRoots
) =>
  Effect.gen(function* () {
    const { position, audioPath } = mockup;
    if (audioPath === null) {
      return yield* new ExportError({
        message: `Clip Mockup ${position}: no voice yet`,
      });
    }
    const imageFile = yield* findClipMockupFile(
      lineageId,
      mockup.imagePath,
      roots,
      `Clip Mockup ${position}'s frame`
    );
    const audioFile = yield* findClipMockupFile(
      lineageId,
      audioPath,
      roots,
      `Clip Mockup ${position}'s voice`
    );
    return {
      kind: "clipMockup",
      imageFile,
      audioFile,
      speechStartSeconds: yield* clipMockupSpeechOnsetSeconds(
        lineageId,
        audioPath
      ),
      duration: mockup.holdSeconds,
    } satisfies ClipMockupSegment;
  });
