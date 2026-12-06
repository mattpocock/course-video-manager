import { describe, it, expect } from "vitest";
import { asc, eq } from "drizzle-orm";
import * as schema from "@/db/schema";

import {
  setupClipServiceTests,
  clipService,
  testDb,
  getItems,
  afterClip,
  afterSection,
  start,
} from "./clip-service-test-setup";

setupClipServiceTests();

describe("ClipService", () => {
  describe("createChapterAtInsertionPoint", () => {
    it("creates a section at the start", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      const section = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Intro Section",
        insertionPoint: start,
        items: [],
      });

      expect(section).toMatchObject({
        id: expect.any(String),
        videoId: video.id,
        name: "Intro Section",
      });

      const timeline = await clipService.getTimeline(video.id);
      expect(timeline).toHaveLength(1);
      expect(timeline[0]).toMatchObject({ type: "chapter" });
    });

    it("creates a section after a clip", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      const [clip] = await clipService.appendClips({
        videoId: video.id,
        insertionPoint: start,
        items: [],
        clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
      });

      const section = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "After Clip Chapter",
        insertionPoint: afterClip(clip!.id),
        items: await getItems(clipService, video.id),
      });

      const timeline = await clipService.getTimeline(video.id);
      expect(timeline.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "clip", id: clip!.id },
        { type: "chapter", id: section.id },
      ]);
    });
  });

  describe("createChapterAtPosition", () => {
    it("creates a section before a clip", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      const [clip] = await clipService.appendClips({
        videoId: video.id,
        insertionPoint: start,
        items: [],
        clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
      });

      const section = await clipService.createChapterAtPosition({
        videoId: video.id,
        name: "Before Clip",
        position: "before",
        targetItemId: clip!.id,
        targetItemType: "clip",
      });

      const timeline = await clipService.getTimeline(video.id);
      expect(timeline.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "chapter", id: section.id },
        { type: "clip", id: clip!.id },
      ]);
    });

    it("creates a section after a clip", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      const [clip] = await clipService.appendClips({
        videoId: video.id,
        insertionPoint: start,
        items: [],
        clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
      });

      const section = await clipService.createChapterAtPosition({
        videoId: video.id,
        name: "After Clip",
        position: "after",
        targetItemId: clip!.id,
        targetItemType: "clip",
      });

      const timeline = await clipService.getTimeline(video.id);
      expect(timeline.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "clip", id: clip!.id },
        { type: "chapter", id: section.id },
      ]);
    });
  });
  describe("updateChapter", () => {
    it("updates the name of a chapter", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      const section = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Original Name",
        insertionPoint: start,
        items: [],
      });

      await clipService.updateChapter(section.id, "Updated Name", 0);

      const timeline = await clipService.getTimeline(video.id);
      const updatedSection = timeline[0]!.data;
      expect((updatedSection as typeof section).name).toBe("Updated Name");
    });

    it("carries the Rev the editor last saw and answers the next one", async () => {
      const video = await clipService.createVideo("test-video.mp4");
      const chapter = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Original Name",
        insertionPoint: start,
        items: [],
      });

      const first = await clipService.updateChapter(chapter.id, "One", 0);
      const second = await clipService.updateChapter(chapter.id, "Two", 1);

      expect(first).toEqual({ rev: 1 });
      expect(second).toEqual({ rev: 2 });
    });

    it("refuses a stale rename as a Stale Write and keeps the other save", async () => {
      const video = await clipService.createVideo("test-video.mp4");
      const chapter = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Original Name",
        insertionPoint: start,
        items: [],
      });
      await clipService.updateChapter(chapter.id, "Theirs", 0);

      await expect(
        clipService.updateChapter(chapter.id, "Mine", 0)
      ).rejects.toThrow("This Chapter changed elsewhere");

      const [item] = await clipService.getTimeline(video.id);
      expect(item?.data).toMatchObject({ name: "Theirs", rev: 1 });
    });
  });

  describe("archiveChapters", () => {
    it("archives a chapter", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      const section = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "To Archive",
        insertionPoint: start,
        items: [],
      });

      await clipService.archiveChapters([section.id]);

      const timeline = await clipService.getTimeline(video.id);
      expect(timeline).toHaveLength(0);
    });

    it("hands its Clip Mockups to the Chapter above", async () => {
      const video = await clipService.createVideo("test-video.mp4");
      const first = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "First",
        insertionPoint: start,
        items: [],
      });
      const second = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Second",
        insertionPoint: afterSection(first.id),
        items: await getItems(clipService, video.id),
      });
      await testDb.insert(schema.clipMockups).values([
        {
          videoId: video.id,
          chapterId: first.id,
          line: "One",
          imagePath: "1.png",
          order: "a0",
        },
        {
          videoId: video.id,
          chapterId: second.id,
          line: "Two",
          imagePath: "2.png",
          order: "a0",
        },
      ]);

      await clipService.archiveChapters([second.id]);

      const rows = await testDb.query.clipMockups.findMany({
        where: eq(schema.clipMockups.videoId, video.id),
        orderBy: asc(schema.clipMockups.order),
      });
      expect(rows.map((m) => [m.line, m.chapterId])).toEqual([
        ["One", first.id],
        ["Two", first.id],
      ]);
    });
  });

  describe("reorderChapter", () => {
    it("moves a section up past a clip", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      const [clip] = await clipService.appendClips({
        videoId: video.id,
        insertionPoint: start,
        items: [],
        clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
      });

      const section = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Section",
        insertionPoint: afterClip(clip!.id),
        items: await getItems(clipService, video.id),
      });

      // Move section up (before the clip)
      await clipService.reorderChapter(section.id, "up");

      const timeline = await clipService.getTimeline(video.id);
      expect(timeline.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "chapter", id: section.id },
        { type: "clip", id: clip!.id },
      ]);
    });

    it("preserves ordering when moving a section up past another section", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      // Build timeline: [SectionA, Clip1, SectionB, Clip2, SectionC]
      const sectionA = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Section A",
        insertionPoint: start,
        items: [],
      });

      const [clip1] = await clipService.appendClips({
        videoId: video.id,
        insertionPoint: afterSection(sectionA.id),
        items: await getItems(clipService, video.id),
        clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
      });

      const sectionB = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Section B",
        insertionPoint: afterClip(clip1!.id),
        items: await getItems(clipService, video.id),
      });

      const [clip2] = await clipService.appendClips({
        videoId: video.id,
        insertionPoint: afterSection(sectionB.id),
        items: await getItems(clipService, video.id),
        clips: [{ inputVideo: "test.mp4", startTime: 10, endTime: 20 }],
      });

      const sectionC = await clipService.createChapterAtInsertionPoint({
        videoId: video.id,
        name: "Section C",
        insertionPoint: afterClip(clip2!.id),
        items: await getItems(clipService, video.id),
      });

      // Move SectionB up (past Clip1, which puts it next to SectionA)
      // Expected: [SectionA, SectionB, Clip1, Clip2, SectionC]
      await clipService.reorderChapter(sectionB.id, "up");

      const timeline = await clipService.getTimeline(video.id);
      expect(timeline.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "chapter", id: sectionA.id },
        { type: "chapter", id: sectionB.id },
        { type: "clip", id: clip1!.id },
        { type: "clip", id: clip2!.id },
        { type: "chapter", id: sectionC.id },
      ]);

      // Now move SectionB up again (past SectionA)
      // Expected: [SectionB, SectionA, Clip1, Clip2, SectionC]
      await clipService.reorderChapter(sectionB.id, "up");

      const timeline2 = await clipService.getTimeline(video.id);
      expect(timeline2.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "chapter", id: sectionB.id },
        { type: "chapter", id: sectionA.id },
        { type: "clip", id: clip1!.id },
        { type: "clip", id: clip2!.id },
        { type: "chapter", id: sectionC.id },
      ]);
    });

    it("preserves ordering when sections created via createChapterAtPosition are moved", async () => {
      const video = await clipService.createVideo("test-video.mp4");

      // Create clips first: [Clip1, Clip2, Clip3, Clip4]
      const allClips = await clipService.appendClips({
        videoId: video.id,
        insertionPoint: start,
        items: [],
        clips: [
          { inputVideo: "test.mp4", startTime: 0, endTime: 10 },
          { inputVideo: "test.mp4", startTime: 10, endTime: 20 },
          { inputVideo: "test.mp4", startTime: 20, endTime: 30 },
          { inputVideo: "test.mp4", startTime: 30, endTime: 40 },
        ],
      });

      const [clip1, clip2, clip3, clip4] = allClips;

      // Add sections using createChapterAtPosition (context menu style)
      // Add SectionA before Clip2: [Clip1, SectionA, Clip2, Clip3, Clip4]
      const sectionA = await clipService.createChapterAtPosition({
        videoId: video.id,
        name: "Section A",
        position: "before",
        targetItemId: clip2!.id,
        targetItemType: "clip",
      });

      // Add SectionB before Clip4: [Clip1, SectionA, Clip2, Clip3, SectionB, Clip4]
      const sectionB = await clipService.createChapterAtPosition({
        videoId: video.id,
        name: "Section B",
        position: "before",
        targetItemId: clip4!.id,
        targetItemType: "clip",
      });

      // Verify initial timeline
      const initialTimeline = await clipService.getTimeline(video.id);
      expect(
        initialTimeline.map((t) => ({ type: t.type, id: t.data.id }))
      ).toEqual([
        { type: "clip", id: clip1!.id },
        { type: "chapter", id: sectionA.id },
        { type: "clip", id: clip2!.id },
        { type: "clip", id: clip3!.id },
        { type: "chapter", id: sectionB.id },
        { type: "clip", id: clip4!.id },
      ]);

      // Move SectionB up (past Clip3)
      // Expected: [Clip1, SectionA, Clip2, SectionB, Clip3, Clip4]
      await clipService.reorderChapter(sectionB.id, "up");

      const timeline1 = await clipService.getTimeline(video.id);
      expect(timeline1.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "clip", id: clip1!.id },
        { type: "chapter", id: sectionA.id },
        { type: "clip", id: clip2!.id },
        { type: "chapter", id: sectionB.id },
        { type: "clip", id: clip3!.id },
        { type: "clip", id: clip4!.id },
      ]);

      // Move SectionB up again (past Clip2)
      // Expected: [Clip1, SectionA, SectionB, Clip2, Clip3, Clip4]
      await clipService.reorderChapter(sectionB.id, "up");

      const timeline2 = await clipService.getTimeline(video.id);
      expect(timeline2.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "clip", id: clip1!.id },
        { type: "chapter", id: sectionA.id },
        { type: "chapter", id: sectionB.id },
        { type: "clip", id: clip2!.id },
        { type: "clip", id: clip3!.id },
        { type: "clip", id: clip4!.id },
      ]);

      // Move SectionB up again (past SectionA)
      // Expected: [Clip1, SectionB, SectionA, Clip2, Clip3, Clip4]
      await clipService.reorderChapter(sectionB.id, "up");

      const timeline3 = await clipService.getTimeline(video.id);
      expect(timeline3.map((t) => ({ type: t.type, id: t.data.id }))).toEqual([
        { type: "clip", id: clip1!.id },
        { type: "chapter", id: sectionB.id },
        { type: "chapter", id: sectionA.id },
        { type: "clip", id: clip2!.id },
        { type: "clip", id: clip3!.id },
        { type: "clip", id: clip4!.id },
      ]);
    });
  });
});
