import { animaticExportBlocker } from "@/features/animatic/animatic-export";
import type { VideoAction } from "@/features/video-menu/video-menu";
import type { TimelineItem } from "./clip-state-reducer.types";

export const editorExportAction = (
  items: readonly TimelineItem[],
  onExport: () => void
): VideoAction => {
  const clipMockups = items.flatMap((item) =>
    item.type === "clip-mockup" ? [item] : []
  );
  if (clipMockups.length === 0) return onExport;
  const blocker = animaticExportBlocker(
    clipMockups.map((mockup) => ({
      voiceStatus: mockup.voiceStatus,
      imageMissing: mockup.imageMissing,
      audioMissing: false,
    }))
  );
  return blocker === null
    ? onExport
    : {
        onSelect: onExport,
        disabled: true,
        description: `Cannot export yet: ${blocker}`,
      };
};
