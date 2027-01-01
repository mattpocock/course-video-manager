import { shortCommitId } from "@cvm/core/services/commit-short-id";
import {
  commitMessageBody,
  commitMessageSummary,
} from "@cvm/core/services/commit-message";
import { publishStatusOf, type PublishStatus } from "@cvm/core/services/commit";
import { isTodoLesson } from "@cvm/core/lib/authoring-status";
import {
  type CommitWithStructure,
  type CommitChanges,
  type VideoChange,
  detectChanges,
} from "./changelog-detection";
import { diffClips, formatDiffWithContext } from "./changelog-diff";

function formatCodePath(path: string): string {
  return `\`${path}\``;
}

function formatPathHumanReadable(path: string): string {
  return path.replace(/^\d+-/, "").replace(/-/g, " ");
}

type SectionChanges = {
  newLessons: Array<{
    lessonPath: string;
    videoTitles: string[];
    authoringStatus: "todo" | "done" | null;
  }>;
  renamedLessons: Array<{ oldPath: string; newPath: string }>;
  updatedLessons: Array<{
    lessonPath: string;
    videoChanges: VideoChange[];
  }>;
  markedReady: Array<{ lessonPath: string }>;
  markedTodo: Array<{ lessonPath: string }>;
  deletedLessons: Array<{ lessonPath: string; videoTitles: string[] }>;
  sectionRenamed?: { oldPath: string; newPath: string };
};

function organizeChangesBySection(
  changes: CommitChanges,
  currentVersion: CommitWithStructure
): Map<string, SectionChanges> {
  const sectionMap = new Map<string, SectionChanges>();

  const oldToNewSectionPath = new Map<string, string>();
  for (const section of changes.renamedSections) {
    oldToNewSectionPath.set(section.oldPath, section.newPath);
  }

  const getSection = (sectionPath: string): SectionChanges => {
    if (!sectionMap.has(sectionPath)) {
      sectionMap.set(sectionPath, {
        newLessons: [],
        renamedLessons: [],
        updatedLessons: [],
        markedReady: [],
        markedTodo: [],
        deletedLessons: [],
      });
    }
    return sectionMap.get(sectionPath)!;
  };

  for (const lesson of changes.newLessons) {
    getSection(lesson.sectionPath).newLessons.push({
      lessonPath: lesson.lessonPath,
      videoTitles: lesson.videoTitles,
      authoringStatus: lesson.authoringStatus,
    });
  }

  for (const lesson of changes.markedReady) {
    getSection(lesson.sectionPath).markedReady.push({
      lessonPath: lesson.lessonPath,
    });
  }

  for (const lesson of changes.markedTodo) {
    getSection(lesson.sectionPath).markedTodo.push({
      lessonPath: lesson.lessonPath,
    });
  }

  for (const lesson of changes.renamedLessons) {
    getSection(lesson.sectionPath).renamedLessons.push({
      oldPath: lesson.oldPath,
      newPath: lesson.newPath,
    });
  }

  for (const lesson of changes.updatedLessons) {
    getSection(lesson.sectionPath).updatedLessons.push({
      lessonPath: lesson.lessonPath,
      videoChanges: lesson.videoChanges,
    });
  }

  for (const lesson of changes.deletedLessons) {
    const effectiveSectionPath =
      oldToNewSectionPath.get(lesson.sectionPath) ?? lesson.sectionPath;
    getSection(effectiveSectionPath).deletedLessons.push({
      lessonPath: lesson.lessonPath,
      videoTitles: lesson.videoTitles,
    });
  }

  for (const section of changes.renamedSections) {
    const sectionEntry = getSection(section.newPath);
    sectionEntry.sectionRenamed = {
      oldPath: section.oldPath,
      newPath: section.newPath,
    };
  }

  const orderedSections: Array<[string, SectionChanges]> = [];
  for (const section of currentVersion.sections) {
    if (sectionMap.has(section.path)) {
      orderedSections.push([section.path, sectionMap.get(section.path)!]);
    }
  }
  for (const deleted of changes.deletedSections) {
    if (!orderedSections.some(([path]) => path === deleted.sectionPath)) {
      orderedSections.push([
        deleted.sectionPath,
        {
          newLessons: [],
          renamedLessons: [],
          updatedLessons: [],
          markedReady: [],
          markedTodo: [],
          deletedLessons: [],
        },
      ]);
    }
  }

  return new Map(orderedSections);
}

function renderVideoChanges(
  videoChanges: VideoChange[],
  lines: string[]
): void {
  for (const videoChange of videoChanges) {
    if (videoChange.type === "updated") {
      lines.push(`  - ${formatCodePath(videoChange.videoTitle)} — updated`);
      const diff = diffClips(videoChange.oldClips, videoChange.newClips);
      const diffOutput = formatDiffWithContext(diff);
      if (diffOutput.length > 0) {
        lines.push("");
        lines.push("    <details>");
        lines.push("    <summary>Transcript changes</summary>");
        lines.push("");
        lines.push("    ```diff");
        for (const diffLine of diffOutput) {
          lines.push(`    ${diffLine}`);
        }
        lines.push("    ```");
        lines.push("");
        lines.push("    </details>");
      }
    } else if (videoChange.type === "new") {
      lines.push(`  - ${formatCodePath(videoChange.videoTitle)} — new video`);
    } else if (videoChange.type === "deleted") {
      lines.push(`  - ${formatCodePath(videoChange.videoTitle)} — deleted`);
    }
  }
}

/** The changes from `older` to `newer`, bucketed by Section, as Markdown lines. */
function renderChanges(
  newer: CommitWithStructure,
  older: CommitWithStructure,
  lines: string[]
): void {
  const changes = detectChanges(newer, older);

  const hasChanges =
    changes.newLessons.length > 0 ||
    changes.renamedSections.length > 0 ||
    changes.renamedLessons.length > 0 ||
    changes.updatedLessons.length > 0 ||
    changes.markedReady.length > 0 ||
    changes.markedTodo.length > 0 ||
    changes.deletedSections.length > 0 ||
    changes.deletedLessons.length > 0;

  if (!hasChanges) {
    lines.push("No significant changes.");
    lines.push("");
    return;
  }

  const sectionChanges = organizeChangesBySection(changes, newer);

  if (changes.deletedSections.length > 0) {
    lines.push("### Deleted Sections");
    lines.push("");
    for (const section of changes.deletedSections) {
      lines.push(`- ${formatCodePath(section.sectionPath)}`);
    }
    lines.push("");
  }

  for (const [sectionPath, sectionChange] of sectionChanges) {
    if (changes.deletedSections.some((s) => s.sectionPath === sectionPath)) {
      continue;
    }

    const hasLessonChanges =
      sectionChange.newLessons.length > 0 ||
      sectionChange.renamedLessons.length > 0 ||
      sectionChange.updatedLessons.length > 0 ||
      sectionChange.markedReady.length > 0 ||
      sectionChange.markedTodo.length > 0 ||
      sectionChange.deletedLessons.length > 0 ||
      sectionChange.sectionRenamed;

    if (!hasLessonChanges) continue;

    const displayPath = sectionChange.sectionRenamed
      ? sectionChange.sectionRenamed.newPath
      : sectionPath;
    lines.push(`### ${formatPathHumanReadable(displayPath)}`);
    lines.push("");

    if (sectionChange.sectionRenamed) {
      lines.push(
        `*Renamed from ${formatCodePath(sectionChange.sectionRenamed.oldPath)}*`
      );
      lines.push("");
    }

    if (sectionChange.newLessons.length > 0) {
      lines.push("#### New Lessons");
      lines.push("");
      for (const lesson of sectionChange.newLessons) {
        const suffix = isTodoLesson(lesson) ? " (TODO)" : "";
        lines.push(`- ${formatCodePath(lesson.lessonPath)}${suffix}`);
        for (const videoTitle of lesson.videoTitles) {
          lines.push(`  - ${formatCodePath(videoTitle)}`);
        }
      }
      lines.push("");
    }

    if (sectionChange.markedReady.length > 0) {
      lines.push("#### Marked Ready");
      lines.push("");
      for (const lesson of sectionChange.markedReady) {
        lines.push(`- ${formatCodePath(lesson.lessonPath)}`);
      }
      lines.push("");
    }

    if (sectionChange.markedTodo.length > 0) {
      lines.push("#### Marked TODO");
      lines.push("");
      for (const lesson of sectionChange.markedTodo) {
        lines.push(`- ${formatCodePath(lesson.lessonPath)}`);
      }
      lines.push("");
    }

    if (sectionChange.renamedLessons.length > 0) {
      lines.push("#### Renamed");
      lines.push("");
      for (const lesson of sectionChange.renamedLessons) {
        lines.push(
          `- ${formatCodePath(lesson.oldPath)} → ${formatCodePath(lesson.newPath)}`
        );
      }
      lines.push("");
    }

    if (sectionChange.updatedLessons.length > 0) {
      lines.push("#### Updated");
      lines.push("");
      for (const lesson of sectionChange.updatedLessons) {
        lines.push(`- ${formatCodePath(lesson.lessonPath)}`);
        renderVideoChanges(lesson.videoChanges, lines);
      }
      lines.push("");
    }

    if (sectionChange.deletedLessons.length > 0) {
      lines.push("#### Deleted");
      lines.push("");
      for (const lesson of sectionChange.deletedLessons) {
        lines.push(`- ${formatCodePath(lesson.lessonPath)}`);
        for (const videoTitle of lesson.videoTitles) {
          lines.push(`  - ${formatCodePath(videoTitle)}`);
        }
      }
      lines.push("");
    }
  }
}

const GLOSSARY_LINES = [
  "## Glossary",
  "",
  "- **New Lessons**: Newly added content. A `(TODO)` suffix means the lesson is intentionally incomplete on the authoring side — create a course-platform stub if none exists, and look for a `TODO.md` sentinel inside the lesson's folder.",
  "- **Renamed**: The lesson or section name has changed, or the lesson moved to another section.",
  "- **Updated**: The video has been updated and the readme needs to be rewritten.",
  "- **Marked Ready**: The lesson's authoring status flipped from TODO to done — it's now ready for the course-platform stub to be filled in.",
  "- **Marked TODO**: The lesson's authoring status flipped from done back to TODO. Existing course-platform stubs should not be touched while this state holds.",
  "- **Deleted**: The lesson or section has been removed.",
  "",
];

const PUBLISH_STATUS_WORDS: Record<PublishStatus, string> = {
  none: "never Published",
  in_progress: "Publish in progress",
  landed: "Published",
  failed: "last Publish failed",
};

const isCommitRow = (
  row: CommitWithStructure
): row is CommitWithStructure & {
  commitState: Exclude<CommitWithStructure["commitState"], "draft">;
} => row.commitState !== "draft";

function pushHeading(commit: CommitWithStructure, lines: string[]): void {
  lines.push(
    `## ${commitMessageSummary(commit.message)} (${shortCommitId(commit.id)})`
  );
  lines.push("");
  const body = commitMessageBody(commit.message);
  if (body) {
    lines.push(body);
    lines.push("");
  }
}

/**
 * The changelog page: every Commit, newest first, each diffed against its
 * parent (the Course's previous Commit) and marked with its Publish Status.
 * The Draft is not a Commit and never appears.
 */
export function generateChangelog(
  commitsNewestFirst: CommitWithStructure[]
): string {
  const commits = commitsNewestFirst.filter(isCommitRow);

  if (commits.length === 0) {
    return "# Changelog\n\nNo Commits yet.\n";
  }

  const lines: string[] = ["# Changelog", "", ...GLOSSARY_LINES];

  for (const [i, commit] of commits.entries()) {
    const parent = commits[i + 1];

    pushHeading(commit, lines);
    lines.push(
      `*Publish Status: ${PUBLISH_STATUS_WORDS[publishStatusOf(commit)]}*`
    );
    lines.push("");

    if (!parent) {
      lines.push("First Commit.");
      lines.push("");
      continue;
    }
    renderChanges(commit, parent, lines);
  }

  return lines.join("\n");
}

/**
 * The publish page's preview: everything Publishing `head` changes, against
 * the live Commit. The two need not be adjacent, so the preview covers every
 * Commit in between, including what a Revert undoes. `live` is null when
 * nothing has been Published.
 */
export function generateReleasePreview(
  head: CommitWithStructure,
  live: CommitWithStructure | null
): string {
  const lines: string[] = [];
  pushHeading(head, lines);
  if (live === null) {
    lines.push("Nothing is live yet: this is the first release.");
    lines.push("");
    return lines.join("\n");
  }
  lines.push(
    `Compared with ${commitMessageSummary(live.message)} (${shortCommitId(live.id)}), the live Commit.`
  );
  lines.push("");
  renderChanges(head, live, lines);
  return lines.join("\n");
}
