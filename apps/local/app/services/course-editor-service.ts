/**
 * CourseEditorService
 *
 * Single RPC-style service for all course editor mutations, following the
 * ClipService pattern. Discriminated union events, transport abstraction,
 * HTTP transport for production, direct transport for tests.
 *
 * Covers 4 section events + 13 lesson events.
 */

// ============================================================================
// Event Types
// ============================================================================

export type CourseEditorEvent =
  // --- Section events ---
  | {
      type: "create-section";
      repoVersionId: string;
      title: string;
      maxOrder: number;
      adjacentSectionId?: string;
      position?: "before" | "after";
    }
  | {
      type: "update-section-name";
      sectionId: string;
      title: string;
      expectedRev: number;
    }
  | {
      type: "update-section-description";
      sectionId: string;
      description: string;
      expectedRev: number;
    }
  | {
      type: "archive-section";
      sectionId: string;
    }
  | {
      type: "reorder-sections";
      sectionIds: string[];
    }
  // --- Lesson events ---
  | {
      type: "add-lesson";
      sectionId: string;
      title: string;
      adjacentLessonId?: string;
      position?: "before" | "after";
    }
  | {
      type: "create-real-lesson";
      sectionId: string;
      title: string;
      adjacentLessonId?: string;
      position?: "before" | "after";
    }
  | {
      type: "update-lesson-name";
      lessonId: string;
      newSlug: string;
      expectedRev: number;
    }
  | {
      type: "update-lesson-title";
      lessonId: string;
      title: string;
      expectedRev: number;
    }
  | {
      type: "update-lesson-description";
      lessonId: string;
      description: string;
      expectedRev: number;
    }
  | {
      type: "update-lesson-icon";
      lessonId: string;
      icon: "watch" | "code" | "discussion";
      expectedRev: number;
    }
  | {
      type: "update-lesson-priority";
      lessonId: string;
      priority: 1 | 2 | 3;
      expectedRev: number;
    }
  | {
      type: "update-lesson-dependencies";
      lessonId: string;
      dependencies: string[];
      expectedRev: number;
    }
  | {
      type: "delete-lesson";
      lessonId: string;
      refuseIfHasVideos?: boolean;
    }
  | {
      type: "reorder-lessons";
      sectionId: string;
      lessonIds: string[];
    }
  | {
      type: "move-lesson-to-section";
      lessonId: string;
      targetSectionId: string;
      /**
       * Drop anchor: place the moved lesson immediately before this lesson in
       * the target section. `null`/absent appends to the end of the target.
       */
      beforeLessonId?: string | null;
    }
  | {
      type: "move-lessons-to-section";
      lessonIds: string[];
      targetSectionId: string;
      /**
       * Drop anchor: place the moved block immediately before this lesson in
       * the target section. `null`/absent appends to the end of the target.
       * Never one of `lessonIds`.
       */
      beforeLessonId?: string | null;
    }
  | {
      type: "set-lesson-authoring-status";
      lessonId: string;
      status: "todo" | "done";
      expectedRev: number;
    };

// ============================================================================
// Transport Type
// ============================================================================

export type CourseEditorTransport = (
  event: CourseEditorEvent
) => Promise<unknown>;

// ============================================================================
// Service Interface
// ============================================================================

export interface CourseEditorService {
  // Section operations
  createSection(
    draftId: string,
    title: string,
    maxOrder: number,
    opts?: { adjacentSectionId: string; position: "before" | "after" }
  ): Promise<{ success: true; sectionId: string }>;

  updateSectionName(
    sectionId: string,
    title: string,
    expectedRev: number
  ): Promise<unknown>;

  updateSectionDescription(
    sectionId: string,
    description: string,
    expectedRev: number
  ): Promise<{ success: true }>;

  archiveSection(sectionId: string): Promise<{ success: true }>;

  reorderSections(sectionIds: string[]): Promise<{ success: true }>;

  // Lesson operations
  addLesson(
    sectionId: string,
    title: string,
    opts?: { adjacentLessonId?: string; position?: "before" | "after" }
  ): Promise<{ success: true; lessonId: string }>;

  createLesson(
    sectionId: string,
    title: string,
    opts?: { adjacentLessonId?: string; position?: "before" | "after" }
  ): Promise<{ success: true; lessonId: string; path: string }>;

  updateLessonName(
    lessonId: string,
    newSlug: string,
    expectedRev: number
  ): Promise<{ success: true; path: string }>;

  updateLessonTitle(
    lessonId: string,
    title: string,
    expectedRev: number
  ): Promise<{ success: true; rev: number }>;

  updateLessonDescription(
    lessonId: string,
    description: string,
    expectedRev: number
  ): Promise<{ success: true }>;

  updateLessonIcon(
    lessonId: string,
    icon: "watch" | "code" | "discussion",
    expectedRev: number
  ): Promise<{ success: true }>;

  updateLessonPriority(
    lessonId: string,
    priority: 1 | 2 | 3,
    expectedRev: number
  ): Promise<{ success: true; rev: number }>;

  updateLessonDependencies(
    lessonId: string,
    dependencies: string[],
    expectedRev: number
  ): Promise<{ success: true; rev: number }>;

  deleteLesson(
    lessonId: string,
    options?: { refuseIfHasVideos?: boolean }
  ): Promise<{ success: true }>;

  reorderLessons(
    sectionId: string,
    lessonIds: string[]
  ): Promise<{ success: true }>;

  moveLessonToSection(
    lessonId: string,
    targetSectionId: string,
    beforeLessonId?: string | null
  ): Promise<{ success: true }>;

  moveLessonsToSection(
    lessonIds: string[],
    targetSectionId: string,
    beforeLessonId?: string | null
  ): Promise<{ success: true }>;

  setLessonAuthoringStatus(
    lessonId: string,
    status: "todo" | "done",
    expectedRev: number
  ): Promise<{ success: true }>;
}

// ============================================================================
// Factory Function
// ============================================================================

export function createCourseEditorService(
  send: CourseEditorTransport
): CourseEditorService {
  return {
    // --- Section operations ---
    async createSection(draftId, title, maxOrder, opts) {
      return send({
        type: "create-section",
        repoVersionId: draftId,
        title,
        maxOrder,
        ...opts,
      }) as Promise<{ success: true; sectionId: string }>;
    },

    async updateSectionName(sectionId, title, expectedRev) {
      return send({
        type: "update-section-name",
        sectionId,
        title,
        expectedRev,
      });
    },

    async updateSectionDescription(sectionId, description, expectedRev) {
      return send({
        type: "update-section-description",
        sectionId,
        description,
        expectedRev,
      }) as Promise<{ success: true }>;
    },

    async archiveSection(sectionId) {
      return send({
        type: "archive-section",
        sectionId,
      }) as Promise<{ success: true }>;
    },

    async reorderSections(sectionIds) {
      return send({
        type: "reorder-sections",
        sectionIds,
      }) as Promise<{ success: true }>;
    },

    // --- Lesson operations ---
    async addLesson(sectionId, title, opts) {
      return send({
        type: "add-lesson",
        sectionId,
        title,
        ...(opts?.adjacentLessonId && {
          adjacentLessonId: opts.adjacentLessonId,
        }),
        ...(opts?.position && { position: opts.position }),
      }) as Promise<{ success: true; lessonId: string }>;
    },

    async createLesson(sectionId, title, opts) {
      return send({
        type: "create-real-lesson",
        sectionId,
        title,
        ...(opts?.adjacentLessonId && {
          adjacentLessonId: opts.adjacentLessonId,
        }),
        ...(opts?.position && { position: opts.position }),
      }) as Promise<{ success: true; lessonId: string; path: string }>;
    },

    async updateLessonName(lessonId, newSlug, expectedRev) {
      return send({
        type: "update-lesson-name",
        lessonId,
        newSlug,
        expectedRev,
      }) as Promise<{ success: true; path: string }>;
    },

    async updateLessonTitle(lessonId, title, expectedRev) {
      return send({
        type: "update-lesson-title",
        lessonId,
        title,
        expectedRev,
      }) as Promise<{ success: true; rev: number }>;
    },

    async updateLessonDescription(lessonId, description, expectedRev) {
      return send({
        type: "update-lesson-description",
        lessonId,
        description,
        expectedRev,
      }) as Promise<{ success: true }>;
    },

    async updateLessonIcon(lessonId, icon, expectedRev) {
      return send({
        type: "update-lesson-icon",
        lessonId,
        icon,
        expectedRev,
      }) as Promise<{ success: true }>;
    },

    async updateLessonPriority(lessonId, priority, expectedRev) {
      return send({
        type: "update-lesson-priority",
        lessonId,
        priority,
        expectedRev,
      }) as Promise<{ success: true; rev: number }>;
    },

    async updateLessonDependencies(lessonId, dependencies, expectedRev) {
      return send({
        type: "update-lesson-dependencies",
        lessonId,
        dependencies,
        expectedRev,
      }) as Promise<{ success: true; rev: number }>;
    },

    async deleteLesson(lessonId, options = {}) {
      return send({
        type: "delete-lesson",
        lessonId,
        ...options,
      }) as Promise<{ success: true }>;
    },

    async reorderLessons(sectionId, lessonIds) {
      return send({
        type: "reorder-lessons",
        sectionId,
        lessonIds,
      }) as Promise<{ success: true }>;
    },

    async moveLessonToSection(
      lessonId,
      targetSectionId,
      beforeLessonId = null
    ) {
      return send({
        type: "move-lesson-to-section",
        lessonId,
        targetSectionId,
        beforeLessonId,
      }) as Promise<{ success: true }>;
    },

    async moveLessonsToSection(
      lessonIds,
      targetSectionId,
      beforeLessonId = null
    ) {
      return send({
        type: "move-lessons-to-section",
        lessonIds,
        targetSectionId,
        beforeLessonId,
      }) as Promise<{ success: true }>;
    },

    async setLessonAuthoringStatus(lessonId, status, expectedRev) {
      return send({
        type: "set-lesson-authoring-status",
        lessonId,
        status,
        expectedRev,
      }) as Promise<{ success: true }>;
    },
  };
}
