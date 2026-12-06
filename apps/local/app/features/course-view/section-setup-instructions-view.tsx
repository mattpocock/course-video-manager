"use client";

import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionSetupInstructionsField } from "./section-setup-instructions-field";
import {
  buildSectionSetupInstructions,
  setupInstructionsVideoIds,
  type SectionForSetupInstructions,
} from "./section-setup-instructions-utils";
import { useCollapsedIds } from "./use-collapsed-ids";

const COLLAPSED_SETUP_INSTRUCTIONS_KEY = "collapsed-setup-instructions";

export function SectionSetupInstructionsView({
  section,
  readOnly,
}: {
  section: SectionForSetupInstructions;
  readOnly: boolean;
}) {
  const { collapsed, toggle, areAllCollapsed, toggleAll } = useCollapsedIds(
    COLLAPSED_SETUP_INSTRUCTIONS_KEY
  );

  const lessons = buildSectionSetupInstructions(section);

  if (lessons.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        This section has no videos yet.
      </div>
    );
  }

  const videoIds = setupInstructionsVideoIds(lessons);
  const allCollapsed = areAllCollapsed(videoIds);

  return (
    <div className="max-w-3xl mx-auto space-y-10 pb-24">
      <div className="flex justify-end">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 text-xs text-muted-foreground"
          onClick={() => toggleAll(videoIds)}
        >
          {allCollapsed ? (
            <ChevronsUpDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronsDownUp className="w-3.5 h-3.5" />
          )}
          {allCollapsed ? "Expand all" : "Collapse all"}
        </Button>
      </div>

      {lessons.map((lesson) => (
        <section key={lesson.lessonId} className="space-y-5">
          <h2 className="text-lg font-bold border-b border-border pb-1">
            {lesson.heading}
          </h2>
          {lesson.videos.map((video) => (
            <SectionSetupInstructionsField
              key={video.videoId}
              videoId={video.videoId}
              title={video.title}
              initialSetupInstructions={video.setupInstructions}
              initialRev={video.rev}
              readOnly={readOnly}
              collapsed={collapsed.has(video.videoId)}
              onToggleCollapsed={() => toggle(video.videoId)}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
