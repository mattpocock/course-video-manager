import { beatRevs } from "./beat-revs";
import { deepLinkAnchor } from "@/features/entity-links/use-deep-link-focus";
import { Checkbox } from "@/components/ui/checkbox";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useConfirmDelete } from "@/components/confirm-delete-dialog";
import {
  ActionMenuContent,
  EntityMenuContent,
} from "@/features/action-menu/action-menu";
import { useLocalStorageBoolean } from "@/hooks/use-local-storage";
import { cn } from "@/lib/utils";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import { Plus } from "lucide-react";
import { Fragment, useCallback, useEffect } from "react";
import { onRefusedBeatEdit, onRefusedBeatText } from "./refused-beat-edit";
import { useRequestCreateBeat } from "./create-beat-dialog";
import {
  BeatDropLine,
  BeatSortableList,
  SortableBeat,
  useBeatDropPreview,
} from "./beat-dnd-context";
import { BEAT_KIND_ICONS, BEAT_KIND_LABELS, type BeatKind } from "./beat-kinds";
import { beatKindLeaves, beatMenuGroups } from "./beat-menu-items";
import { BeatDescriptionEditor } from "./beat-description-editor";
import { useShowBeatDescriptions } from "./beat-descriptions-context";
import { BeatTitleEditor } from "./beat-title-editor";
import {
  BeatLearningGoalsPicker,
  type BeatLearningGoalOption,
} from "./beat-learning-goals-picker";
import {
  BEAT_WARNING_LABELS,
  type BeatWarning,
} from "@/services/beat-learning-goal-warnings";
import { AlertTriangle } from "lucide-react";

/**
 * The shape every surface's Beat rows agree on. A loosened `kind: string`
 * (rather than `BeatKind`) so loader rows decode cleanly; it's narrowed at
 * the icon/label lookup.
 */
export type BeatListBeat = {
  id: string;
  videoId: string;
  kind: string;
  title: string;
  /** In-app planning note. Surfaced only where `showDescriptions` is set. */
  description: string;
  order: string;
  rev: number;
  /**
   * The Learning Goal(s) this Beat serves. Optional so callers without a join
   * (e.g. the pitch page's beats, which have no Section) keep compiling —
   * treated as `[]` wherever it's absent.
   */
  learningGoalIds?: string[];
  /** Computed by the loader (course-view-loader.server.ts); absent == none. */
  warnings?: BeatWarning[];
};

/**
 * The canonical, ordered Beat plan for a single Video — shared by the pitch
 * view, the compact course view, and the video editor's Beat Panel.
 *
 * `isReadOnly` toggles the two modes:
 *  - **Editable**: draggable rows (within and across Videos, via the
 *    surrounding {@link BeatDndProvider}), an inline-rename title, a
 *    per-Beat context menu (set-kind / add-before / add-after / delete), and
 *    an always-visible "Add beat" dropdown offering the five kinds.
 *  - **Read-only**: plain rows (kind icon + title, placeholder = kind label) —
 *    no handles, menus, or add button. Used while a capture is in progress.
 *
 * Mounting the DnD and create-Beat dialog providers is the caller's job, so
 * one surface can span several Videos (pitch/compact) or just one (editor).
 */
export function BeatList({
  video,
  submitEvent,
  isReadOnly,
  showDescriptions,
  showAddButton = true,
  showLearningGoals = true,
  sectionLearningGoals,
  className,
}: {
  video: { id: string; beats: BeatListBeat[] };
  submitEvent: (event: CourseEditorEvent) => void;
  isReadOnly: boolean;
  /**
   * Show the inline Beat Description note under each row. The editor's
   * Beats tab sets it directly. The course view and Section Workbench both
   * instead pass the Course View Display Settings value
   * (`visibility.beatDescriptions`, see `lesson-beat-tree.tsx`) as an
   * explicit prop, which always wins over the {@link BeatDescriptionsProvider}
   * ambient fallback below — no current caller actually relies on that
   * fallback.
   */
  showDescriptions?: boolean;
  /**
   * Render the "Add beat" dropdown below the rows. Defaults on; the course
   * view's display settings (see `course-view-visibility.tsx`) turn it off
   * independently of the Beat rows themselves. Has no effect when
   * `isReadOnly` — that branch never shows the button either way.
   */
  showAddButton?: boolean;
  /**
   * Show each row's Learning Goal control — the picker, and the bare warning
   * icon that stands in for it where the caller has no Section context. Off
   * (the course view's display settings, see `course-view-visibility.tsx`)
   * leaves a Beat row as just its title, for a phase of work that isn't
   * about which Learning Goal a Beat serves. Defaults on.
   */
  showLearningGoals?: boolean;
  /**
   * The parent Section's Learning Goals, as picker options for each row's
   * `BeatLearningGoalsPicker`. Absent (the video editor's Beats tab, the
   * pitch page — neither has Section context today) means no picker: the row
   * still shows a plain warning icon if the beat has one, just not the
   * editable control.
   */
  sectionLearningGoals?: BeatLearningGoalOption[];
  className?: string;
}) {
  useEffect(() => onRefusedBeatEdit(), []);
  const ambientShowDescriptions = useShowBeatDescriptions();
  const showDescription = showDescriptions ?? ambientShowDescriptions;
  const beats = video.beats;
  const dropPreview = useBeatDropPreview();
  const previewInThisVideo =
    dropPreview?.targetVideoId === video.id ? dropPreview : null;

  if (isReadOnly) {
    return (
      <div className={cn("space-y-0.5", className)}>
        {beats.map((beat) => (
          <BeatRow
            key={beat.id}
            beat={beat}
            nextBeatId={null}
            isReadOnly
            showDescription={showDescription}
            showLearningGoals={showLearningGoals}
            submitEvent={submitEvent}
            sectionLearningGoals={sectionLearningGoals}
          />
        ))}
      </div>
    );
  }

  return (
    <div className={cn("space-y-1", className)}>
      <BeatSortableList
        videoId={video.id}
        beatIds={beats.map((s) => s.id)}
        className="space-y-0.5 min-h-[0.5rem]"
      >
        {beats.map((beat, index) => (
          <Fragment key={beat.id}>
            {previewInThisVideo?.beforeBeatId === beat.id && <BeatDropLine />}
            <SortableBeat id={beat.id}>
              <BeatRow
                beat={beat}
                nextBeatId={beats[index + 1]?.id ?? null}
                isReadOnly={false}
                showDescription={showDescription}
                showLearningGoals={showLearningGoals}
                submitEvent={submitEvent}
                sectionLearningGoals={sectionLearningGoals}
              />
            </SortableBeat>
          </Fragment>
        ))}
        {previewInThisVideo?.beforeBeatId === null && <BeatDropLine />}
      </BeatSortableList>

      {showAddButton && <AddBeatButton videoId={video.id} />}
    </div>
  );
}

/** Always-visible "Add beat ▸ <kind>" dropdown that appends to the Video. */
function AddBeatButton({ videoId }: { videoId: string }) {
  const requestCreateBeat = useRequestCreateBeat();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-1 text-xs text-muted-foreground/60 hover:text-muted-foreground transition-colors">
          <Plus className="w-3 h-3" />
          Add beat
        </button>
      </DropdownMenuTrigger>
      <ActionMenuContent
        menu="dropdown"
        align="start"
        groups={{
          create: beatKindLeaves(
            (kind) => requestCreateBeat({ videoId, kind, beforeBeatId: null }),
            { opensDialog: true }
          ),
        }}
      />
    </DropdownMenu>
  );
}

/**
 * A Beat row's Learning Goal control.
 *
 * An editable picker when the caller has Section context AND editing is
 * allowed; otherwise (the video editor's Beats tab, the pitch page, or a
 * capture in progress) a plain warning icon, so a Beat serving no Learning
 * Goal is still flagged, just not fixable right here.
 *
 * Nothing at all when `showLearningGoals` is off (the course view's display
 * settings, see `course-view-visibility.tsx`): that checkbox hides the whole
 * Beat <-> Learning Goal link, its warning included, so a phase of work that
 * isn't about Learning Goals gets a Beat row that is just its title.
 */
function BeatLearningGoalsControl({
  beat,
  isReadOnly,
  showLearningGoals,
  sectionLearningGoals,
  submitEvent,
}: {
  beat: BeatListBeat;
  isReadOnly: boolean;
  showLearningGoals: boolean;
  sectionLearningGoals?: BeatLearningGoalOption[];
  submitEvent: (event: CourseEditorEvent) => void;
}) {
  if (!showLearningGoals) return null;

  const warnings = beat.warnings ?? [];

  if (sectionLearningGoals && !isReadOnly) {
    return (
      <BeatLearningGoalsPicker
        selectedIds={beat.learningGoalIds ?? []}
        options={sectionLearningGoals}
        warnings={warnings}
        onChange={(learningGoalIds) =>
          submitEvent({
            type: "set-beat-learning-goals",
            beatId: beat.id,
            learningGoalIds,
            expectedRev: beatRevs.claim(beat),
          })
        }
      />
    );
  }

  if (warnings.length === 0) return null;

  return (
    <span
      title={warnings.map((w) => BEAT_WARNING_LABELS[w.kind]).join("; ")}
      className="shrink-0"
    >
      <AlertTriangle className="w-3 h-3 text-amber-600" />
    </span>
  );
}

function BeatRow({
  beat,
  nextBeatId,
  isReadOnly,
  showDescription,
  showLearningGoals,
  submitEvent,
  sectionLearningGoals,
}: {
  beat: BeatListBeat;
  nextBeatId: string | null;
  isReadOnly: boolean;
  showDescription: boolean;
  showLearningGoals: boolean;
  submitEvent: (event: CourseEditorEvent) => void;
  sectionLearningGoals?: BeatLearningGoalOption[];
}) {
  const kind = beat.kind as BeatKind;
  const Icon = BEAT_KIND_ICONS[kind];
  const requestCreateBeat = useRequestCreateBeat();
  const onTitleRefused = useCallback(
    (reopen: (text: string) => void) =>
      onRefusedBeatText(beat.id, "title", reopen),
    [beat.id]
  );
  const onDescriptionRefused = useCallback(
    (reopen: (text: string) => void) =>
      onRefusedBeatText(beat.id, "description", reopen),
    [beat.id]
  );
  const [completed, setCompleted] = useLocalStorageBoolean(
    `beat-completion:${beat.id}`
  );
  const confirmDelete = useConfirmDelete<BeatListBeat>({
    title: "Delete Beat",
    description: (b) =>
      `Delete "${b.title || BEAT_KIND_LABELS[kind]}"? It is removed from the Video's plan and from any Learning Goal it serves.`,
    onConfirm: (b) => submitEvent({ type: "delete-beat", beatId: b.id }),
  });

  const titleRow = (
    <div className="flex items-start gap-1.5 text-sm text-foreground/80 cursor-context-menu">
      <Checkbox
        checked={completed}
        onCheckedChange={(checked) => setCompleted(checked === true)}
        onClick={(e) => e.stopPropagation()}
        className="shrink-0 mt-0.5"
      />
      {Icon && (
        <Icon className="w-3.5 h-3.5 shrink-0 mt-0.5 text-muted-foreground" />
      )}
      <BeatTitleEditor
        title={beat.title}
        placeholder={BEAT_KIND_LABELS[kind]}
        isReadOnly={isReadOnly}
        onSave={(title) =>
          submitEvent({
            type: "rename-beat",
            beatId: beat.id,
            title,
            expectedRev: beatRevs.claim(beat),
          })
        }
        onRefused={onTitleRefused}
      />
      <BeatLearningGoalsControl
        beat={beat}
        isReadOnly={isReadOnly}
        showLearningGoals={showLearningGoals}
        sectionLearningGoals={sectionLearningGoals}
        submitEvent={submitEvent}
      />
    </div>
  );

  // The free-text planning note, aligned under the title (clearing the icon).
  const description = showDescription ? (
    <BeatDescriptionEditor
      description={beat.description}
      isReadOnly={isReadOnly}
      onSave={(description) =>
        submitEvent({
          type: "update-beat-description",
          beatId: beat.id,
          description,
          expectedRev: beatRevs.claim(beat),
        })
      }
      onRefused={onDescriptionRefused}
      className="ml-5 mt-0.5"
    />
  ) : null;

  const entity = { type: "beat", id: beat.id, videoId: beat.videoId } as const;

  if (isReadOnly) {
    return (
      <div {...deepLinkAnchor(beat.id)}>
        <ContextMenu>
          <ContextMenuTrigger asChild>{titleRow}</ContextMenuTrigger>
          <EntityMenuContent menu="context" entity={entity} groups={{}} />
        </ContextMenu>
        {description}
      </div>
    );
  }

  return (
    <div {...deepLinkAnchor(beat.id)}>
      <ContextMenu>
        <ContextMenuTrigger asChild>{titleRow}</ContextMenuTrigger>
        <EntityMenuContent
          menu="context"
          entity={entity}
          groups={beatMenuGroups({
            kind,
            onSetKind: (nextKind) =>
              submitEvent({
                type: "set-beat-kind",
                beatId: beat.id,
                kind: nextKind,
                expectedRev: beatRevs.claim(beat),
              }),
            onAddBefore: (kind) =>
              requestCreateBeat({
                videoId: beat.videoId,
                kind,
                beforeBeatId: beat.id,
              }),
            onAddAfter: (kind) =>
              requestCreateBeat({
                videoId: beat.videoId,
                kind,
                beforeBeatId: nextBeatId,
              }),
            onDelete: () => confirmDelete.request(beat),
          })}
        />
      </ContextMenu>
      {description}
      {confirmDelete.dialog}
    </div>
  );
}
