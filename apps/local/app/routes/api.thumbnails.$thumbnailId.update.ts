import { Effect } from "effect";
import { makeAction } from "@/services/route-action.server";
import { saveThumbnailEdit } from "@/services/thumbnail-edit.server";
import { data } from "react-router";
import {
  readDiagramSourcesField,
  readThumbnailDiagramField,
} from "@/features/thumbnail-editor/thumbnail-diagram-payload";

function decodeDataUrl(dataUrl: string): Uint8Array {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match || !match[2]) {
    throw new Error("Invalid base64 data URL format");
  }
  const binaryString = atob(match[2]);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

const isDataUrl = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("data:");

const position = (value: unknown) => (typeof value === "number" ? value : 50);

export const action = makeAction({
  input: "json",
  errors: { NotFoundError: 404, NotDraftError: 409 },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const body = payload as Record<string, unknown>;
      const {
        imageDataUrl,
        backgroundPhotoDataUrl,
        diagramDataUrl,
        diagramPosition,
        cutoutDataUrl,
        cutoutPosition,
        thumbnailDiagram: thumbnailDiagramField,
        diagramSources: diagramSourcesField,
      } = body;

      if (!isDataUrl(imageDataUrl)) {
        return yield* Effect.die(
          data("imageDataUrl is required", { status: 400 })
        );
      }

      const thumbnailDiagram = yield* readThumbnailDiagramField(
        thumbnailDiagramField
      );

      const diagramSources =
        yield* readDiagramSourcesField(diagramSourcesField);

      const updated = yield* saveThumbnailEdit(params.thumbnailId!, {
        composite: decodeDataUrl(imageDataUrl),
        backgroundPhoto: isDataUrl(backgroundPhotoDataUrl)
          ? decodeDataUrl(backgroundPhotoDataUrl)
          : null,
        diagram: isDataUrl(diagramDataUrl)
          ? {
              bytes: decodeDataUrl(diagramDataUrl),
              position: position(diagramPosition),
            }
          : null,
        cutout: isDataUrl(cutoutDataUrl)
          ? {
              bytes: decodeDataUrl(cutoutDataUrl),
              position: position(cutoutPosition),
            }
          : null,
        thumbnailDiagram,
        diagramSources,
      });

      return { success: true, thumbnailId: updated.id };
    }),
});
