import { LessonSectionOperationsService } from "@cvm/core/services/db-lesson-section-operations.server";
import { Hono } from "hono";
import { forward, reads } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `section` verb group: `cvm section list | get | tree | create | rename |
 * move | archive`.
 *
 * Sections and Lessons share one operations service, but they are two nouns to
 * an agent, so they are two groups here.
 *
 * Every verb stays on LessonSectionOperationsService primitives
 * (createSections / updateSectionTitle / archiveSection / batchUpdateSectionOrders
 * — the last one backs `move` and also shifts siblings for `create`'s
 * --before/--after anchor). The CLI command layer does its own order math, the
 * same way `cvm lesson create`/`archive`/`move` do. See
 * apps/local/app/cli/commands/section.ts.
 */
export const sectionRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getSectionsByDraftOrCommitId",
      forward(
        runtime,
        LessonSectionOperationsService,
        "getSectionsByDraftOrCommitId",
        reads(["version", 0])
      )
    )
    .post(
      "/getSectionWithHierarchyById",
      forward(
        runtime,
        LessonSectionOperationsService,
        "getSectionWithHierarchyById",
        reads(["section", 0])
      )
    )
    .post(
      "/createSections",
      forward(
        runtime,
        LessonSectionOperationsService,
        "createSections",
        "draft.edit"
      )
    )
    .post(
      "/updateSectionTitle",
      forward(
        runtime,
        LessonSectionOperationsService,
        "updateSectionTitle",
        "draft.edit"
      )
    )
    .post(
      "/archiveSection",
      forward(
        runtime,
        LessonSectionOperationsService,
        "archiveSection",
        "draft.edit"
      )
    )
    .post(
      "/batchUpdateSectionOrders",
      forward(
        runtime,
        LessonSectionOperationsService,
        "batchUpdateSectionOrders",
        "draft.edit"
      )
    );
