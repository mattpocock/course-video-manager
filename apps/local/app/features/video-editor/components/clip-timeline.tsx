import { useMemo, useState } from "react";
import { PauseIndicator } from "./timeline-indicators";
import { ClipItem } from "./clip-item";
import { ChapterItem } from "./chapter-item";
import { PreRecordingChecklist } from "./pre-recording-checklist";
import { InsertionPointWithSession } from "./insertion-point-with-session";
import { isChapter } from "../clip-utils";
import { useContextSelector } from "use-context-selector";
import { VideoEditorContext } from "../video-editor-context";
import { Button } from "@/components/ui/button";
import { ChevronsDownUp, ChevronsUpDown, Plus } from "lucide-react";
import type { FrontendId, TimelineItem } from "../clip-state-reducer";
import {
  getChapters,
  getClipMockupPositions,
  getShownItemAbove,
  getVisibleTimelineItems,
} from "../video-editor-selectors";
import { BrokenClipMockups } from "../section-review/broken-clip-mockups";
import { ClipMockupItem } from "./clip-mockup-item";

const edgeInsertionOf = (
  insertionPointType: string,
  endAnchorIndex: number | "top"
): "top" | "bottom" | null => {
  if (insertionPointType === "start") return "top";
  if (insertionPointType !== "end") return null;
  if (endAnchorIndex === "top") return "top";
  return endAnchorIndex === -1 ? "bottom" : null;
};

export const ClipTimeline = () => {
  const items = useContextSelector(VideoEditorContext, (ctx) => ctx.items);
  const clips = useContextSelector(VideoEditorContext, (ctx) => ctx.clips);
  const insertionPoint = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.insertionPoint
  );
  const clipComputedProps = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.clipComputedProps
  );
  const generateDefaultChapterName = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.generateDefaultChapterName
  );
  const onEditChapter = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onEditChapter
  );
  const onAddChapterBefore = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onAddChapterBefore
  );
  const onAddChapterAfter = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onAddChapterAfter
  );
  const sessions = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.sessions
  );
  const allItems = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.allItems
  );
  const onOpenCreateChapterModal = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onOpenCreateChapterModal
  );
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const chapters = useMemo(() => getChapters(items), [items]);
  const visibleItems = useMemo(
    () => getVisibleTimelineItems(items, collapsed),
    [items, collapsed]
  );
  const clipMockupPositions = useMemo(
    () => getClipMockupPositions(items),
    [items]
  );
  const endAnchorIndex = useMemo((): number | "top" => {
    if (items.at(-1)?.type !== "clip-mockup") return -1;
    const at = items.findLastIndex((item) => item.type !== "clip-mockup");
    return at === -1 ? "top" : at;
  }, [items]);
  const chapterIds = useMemo(
    () => chapters.map((ch) => ch.frontendId),
    [chapters]
  );
  const allCollapsed =
    chapterIds.length > 0 && chapterIds.every((id) => collapsed[id as string]);

  const toggleCollapsed = (chapterId: FrontendId) =>
    setCollapsed((prev) => ({
      ...prev,
      [chapterId as string]: !prev[chapterId as string],
    }));

  const toggleAll = () => {
    setCollapsed((prev) => {
      const next = { ...prev };
      for (const id of chapterIds) next[id as string] = !allCollapsed;
      return next;
    });
  };

  // A FOLD IS OPENED BY HAND ALONE. Playback runs straight through a folded
  // Chapter and leaves it folded — the bar filling across its title says it is
  // playing (see `getChapterPercentComplete`). It used to spring open at the
  // Clip boundary, which undid the fold every few seconds on exactly the settled
  // stretch that was folded away to stop looking at. The Animatic's sidebar made
  // the same change.

  const visualAnchorId = useMemo((): FrontendId | null => {
    if (insertionPoint.type !== "after-clip") return null;
    return getShownItemAbove(items, allItems, insertionPoint.frontendClipId);
  }, [insertionPoint, items, allItems]);

  const edgeInsertion = edgeInsertionOf(insertionPoint.type, endAnchorIndex);

  const showsInsertionAfter = (item: TimelineItem, itemIndex: number) =>
    (insertionPoint.type === "end" && itemIndex === endAnchorIndex) ||
    visualAnchorId === item.frontendId ||
    (insertionPoint.type === "after-clip" &&
      insertionPoint.frontendClipId === item.frontendId &&
      !isChapter(item)) ||
    (insertionPoint.type === "after-clip-mockup" &&
      insertionPoint.frontendClipMockupId === item.frontendId);

  const computedPropsOf = (frontendId: FrontendId) => {
    const computedProps = clipComputedProps.get(frontendId);
    return {
      timecode: computedProps?.timecode ?? "",
      nextLevenshtein: computedProps?.nextLevenshtein ?? 0,
    };
  };

  return (
    <div className="lg:flex-1 flex gap-2 h-full order-2 lg:order-1 overflow-y-auto">
      <div className="grid gap-4 w-full p-2 content-start">
        <BrokenClipMockups />
        {clips.length === 0 && sessions.length === 0 && (
          <>
            <PreRecordingChecklist />
            <Button
              variant="outline"
              className="w-full"
              onClick={onOpenCreateChapterModal}
            >
              <Plus className="size-4 mr-2" />
              Add Chapter
            </Button>
          </>
        )}

        {items.length > 0 && (
          <>
            {chapterIds.length > 0 && (
              <div className="flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  className="size-6 p-0"
                  onClick={toggleAll}
                  aria-label={
                    allCollapsed
                      ? "Expand all chapters"
                      : "Collapse all chapters"
                  }
                >
                  {allCollapsed ? (
                    <ChevronsUpDown className="size-3" />
                  ) : (
                    <ChevronsDownUp className="size-3" />
                  )}
                </Button>
              </div>
            )}
            {edgeInsertion === "top" && <InsertionPointWithSession />}
            {visibleItems.map((item) => {
              const itemIndex = items.indexOf(item);
              const isFirstItem = itemIndex === 0;
              const isLastItem = itemIndex === items.length - 1;
              const insertionAfter = showsInsertionAfter(item, itemIndex);

              if (item.type === "clip-mockup") {
                return (
                  <div key={item.frontendId}>
                    <ClipMockupItem
                      clipMockup={item}
                      position={clipMockupPositions.get(item.frontendId) ?? 0}
                      timecode={computedPropsOf(item.frontendId).timecode}
                      isFirstItem={isFirstItem}
                      isLastItem={isLastItem}
                      onAddChapter={(position) =>
                        (position === "before"
                          ? onAddChapterBefore
                          : onAddChapterAfter)(
                          item.frontendId,
                          generateDefaultChapterName()
                        )
                      }
                    />
                    {insertionAfter && <InsertionPointWithSession />}
                  </div>
                );
              }

              if (isChapter(item)) {
                return (
                  <div key={item.frontendId}>
                    <ChapterItem
                      chapter={item}
                      isFirstItem={isFirstItem}
                      isLastItem={isLastItem}
                      isCollapsed={
                        collapsed[item.frontendId as string] ?? false
                      }
                      onToggleCollapse={() => toggleCollapsed(item.frontendId)}
                      onEditChapter={() => {
                        onEditChapter(item.frontendId, item.name);
                      }}
                      onAddChapterBefore={() => {
                        onAddChapterBefore(
                          item.frontendId,
                          generateDefaultChapterName()
                        );
                      }}
                      onAddChapterAfter={() => {
                        onAddChapterAfter(
                          item.frontendId,
                          generateDefaultChapterName()
                        );
                      }}
                    />
                    {insertionAfter && <InsertionPointWithSession />}
                  </div>
                );
              }

              const clip = item;
              const { timecode, nextLevenshtein } = computedPropsOf(
                clip.frontendId
              );

              return (
                <div key={clip.frontendId}>
                  <ClipItem
                    clip={clip}
                    isFirstItem={isFirstItem}
                    isLastItem={isLastItem}
                    timecode={timecode}
                    nextLevenshtein={nextLevenshtein}
                    onAddChapterBefore={() => {
                      onAddChapterBefore(
                        clip.frontendId,
                        generateDefaultChapterName()
                      );
                    }}
                    onAddChapterAfter={() => {
                      onAddChapterAfter(
                        clip.frontendId,
                        generateDefaultChapterName()
                      );
                    }}
                  />
                  {clip.pauseType === "long" && <PauseIndicator />}
                  {insertionAfter && <InsertionPointWithSession />}
                </div>
              );
            })}

            {insertionPoint.type === "after-clip" &&
              !items.some(
                (item) => item.frontendId === insertionPoint.frontendClipId
              ) &&
              visualAnchorId === null && <InsertionPointWithSession />}

            {edgeInsertion === "bottom" && <InsertionPointWithSession />}
          </>
        )}

        {items.length === 0 && sessions.length > 0 && (
          <InsertionPointWithSession />
        )}
      </div>
    </div>
  );
};
