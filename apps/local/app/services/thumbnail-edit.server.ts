import { Effect, Option, Schema } from "effect";
import type { ThumbnailDiagramSource } from "@cvm/core/lib/thumbnail-diagram-sources";
import type { ThumbnailDiagramDocument } from "@cvm/core/lib/thumbnail-diagram";
import { ThumbnailOperationsService } from "@/services/db-thumbnail-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { videoFileRowPath, writeVideoFile } from "@/services/video-files";

export type ThumbnailEdit = {
  readonly composite: Uint8Array;
  readonly backgroundPhoto: Uint8Array | null;
  readonly diagram: { bytes: Uint8Array; position: number } | null;
  readonly cutout: { bytes: Uint8Array; position: number } | null;
  readonly thumbnailDiagram: ThumbnailDiagramDocument | null;
  readonly diagramSources: readonly ThumbnailDiagramSource[];
};

const StoredBackgroundPhoto = Schema.Struct(
  {
    filePath: Schema.optional(Schema.String),
    horizontalPosition: Schema.optional(Schema.Number),
  },
  Schema.Record({ key: Schema.String, value: Schema.Unknown })
);

const storedBackgroundPhoto = (
  layers: unknown
): typeof StoredBackgroundPhoto.Type =>
  Schema.decodeUnknownOption(
    Schema.Struct({ backgroundPhoto: StoredBackgroundPhoto })
  )(layers).pipe(
    Option.map((stored) => stored.backgroundPhoto),
    Option.getOrElse(() => ({}))
  );

export const saveThumbnailEdit = (thumbnailId: string, edit: ThumbnailEdit) =>
  Effect.gen(function* () {
    const thumbnailOps = yield* ThumbnailOperationsService;
    const videoOps = yield* VideoOperationsService;

    const existing = yield* thumbnailOps.getThumbnailById(thumbnailId);
    const video = yield* videoOps.getVideoDeepById(existing.videoId);
    const backgroundPhoto = storedBackgroundPhoto(existing.layers);

    const editId = crypto.randomUUID();
    const writeLayer = (suffix: string, bytes: Uint8Array) =>
      Effect.gen(function* () {
        const relativePath = `thumbnail-${thumbnailId}-${editId}${suffix}.png`;
        yield* writeVideoFile(video.lineageId, relativePath, bytes);
        return videoFileRowPath(video.lineageId, relativePath);
      });
    const writePositioned = (
      suffix: string,
      layer: { bytes: Uint8Array; position: number } | null
    ) =>
      layer
        ? Effect.map(writeLayer(suffix, layer.bytes), (filePath) => ({
            filePath,
            horizontalPosition: layer.position,
          }))
        : Effect.succeed(null);

    const compositePath = yield* writeLayer("", edit.composite);
    const bgPath = backgroundPhoto.filePath
      ? yield* writeLayer("-bg", edit.backgroundPhoto ?? edit.composite)
      : compositePath;

    const layers = {
      backgroundPhoto: {
        horizontalPosition: 0,
        ...backgroundPhoto,
        filePath: bgPath,
      },
      diagram: yield* writePositioned("-diagram", edit.diagram),
      cutout: yield* writePositioned("-cutout", edit.cutout),
    };

    return yield* thumbnailOps.updateThumbnail(thumbnailId, {
      layers,
      filePath: compositePath,
      thumbnailDiagram: edit.thumbnailDiagram,
      diagramSources: edit.diagramSources,
    });
  });
