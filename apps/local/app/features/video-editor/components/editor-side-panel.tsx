import { cn } from "@/lib/utils";
import type { SidePanelTab } from "../side-panel-tab";
import type { AnimaticLine } from "@/features/animatic/animatic-lines";
import { AnimaticPanel } from "./animatic-panel";
import { ReferencePanel, type ReferenceCandidate } from "./reference-panel";
import { SetupInstructionsPanel } from "./setup-instructions-panel";
import { SuggestionsPanel } from "./suggestions-panel";
import type { SuggestionsTab } from "../hooks/use-suggestions";

/**
 * The editor's middle 40ch slot as a tabbed container holding four mutually
 * exclusive panels that share the space: **Setup Instructions** (the checklist
 * of things to do before filming, with any Old Script read-only under it),
 * **Animatic** (its Clip Mockups read as lines), **Suggestions** (the
 * next line, guided by a Steer and streamed onto the teleprompter while the tab
 * is open) and **Reference** (the sibling-video reader). Landscape and Short
 * editors share this panel. "Reference" stays reserved for the sibling reader.
 * There is no Beats tab: Beats are deprecated (#2891).
 *
 * The Animatic tab is available iff the video has ≥1 Clip Mockup, and the
 * Reference tab iff a reference video is selected; the Setup Instructions tab
 * is ALWAYS available (you write them there, empty or not), so this panel
 * always renders. The tab strip always shows so the UI stays structurally
 * stable as tabs appear. Suggestions, like Setup Instructions,
 * is always available: it works from whichever sources the video has.
 *
 * The Animatic tab is READ-ONLY, and must stay so. An earlier, editable
 * Mockups tab was deleted (#1724): Clip Mockups and Clip Mockup Chapters share
 * one order space, so a drag there could move a Clip Mockup into another
 * Chapter without the author seeing it. Clip Mockups are authored with `cvm
 * clip-mockup` and watched on the Animatic page.
 */
export function EditorSidePanel(props: {
  activeTab: SidePanelTab;
  hasReference: boolean;
  onTabChange: (tab: SidePanelTab) => void;

  // Animatic tab — empty when the Video has no Clip Mockups
  animatic: AnimaticLine[];

  // Setup Instructions tab
  videoId: string;

  // Suggestions tab
  suggestions: SuggestionsTab;

  // Reference tab
  referenceCandidates: ReferenceCandidate[];
  referenceVideoId: string | null;
  onRemoveReference: () => void;
  onAddReferenceChapterAt: (input: {
    videoId: string;
    targetItemId: string;
    targetItemType: "clip" | "chapter";
    position: "before" | "after";
    name: string;
  }) => void;
  onEditReferenceChapterName: (
    chapterId: string,
    name: string,
    rev: number
  ) => void;
  onDeleteReferenceChapter: (chapterId: string) => void;
  onAutofillReferenceChapters: () => void;
}) {
  return (
    <div className="border rounded-lg bg-muted/30 flex flex-col min-h-0 h-full">
      <div className="flex items-center gap-1 px-1.5 py-1 border-b bg-muted/50 shrink-0">
        {/* Setup Instructions lead: they are what to do before filming, so
            they get the position the eye starts from. */}
        <TabButton
          active={props.activeTab === "setup-instructions"}
          onClick={() => props.onTabChange("setup-instructions")}
        >
          Setup Instructions
        </TabButton>
        {props.animatic.length > 0 && (
          <TabButton
            active={props.activeTab === "animatic"}
            onClick={() => props.onTabChange("animatic")}
          >
            Animatic
          </TabButton>
        )}
        <TabButton
          active={props.activeTab === "suggestions"}
          onClick={() => props.onTabChange("suggestions")}
        >
          Suggestions
        </TabButton>
        {props.hasReference && (
          <TabButton
            active={props.activeTab === "reference"}
            onClick={() => props.onTabChange("reference")}
          >
            Reference
          </TabButton>
        )}
      </div>

      {props.activeTab === "setup-instructions" ? (
        <SetupInstructionsPanel videoId={props.videoId} />
      ) : props.activeTab === "suggestions" ? (
        <SuggestionsPanel
          state={props.suggestions.state}
          onToggleSource={props.suggestions.onToggleSource}
          onRefresh={props.suggestions.onRefresh}
          onSteerClick={props.suggestions.onSteerClick}
          onSteerDraftChange={props.suggestions.onSteerDraftChange}
          onSteerSubmit={props.suggestions.onSteerSubmit}
          onSteerDismiss={props.suggestions.onSteerDismiss}
          onSteerClear={props.suggestions.onSteerClear}
          onContextClick={props.suggestions.onContextClick}
          onContextDismiss={props.suggestions.onContextDismiss}
          onFilesPicked={props.suggestions.onFilesPicked}
        />
      ) : props.activeTab === "animatic" ? (
        <AnimaticPanel lines={props.animatic} />
      ) : props.referenceVideoId ? (
        <ReferencePanel
          className="flex-1 min-h-0"
          candidates={props.referenceCandidates}
          selectedId={props.referenceVideoId}
          onRemove={props.onRemoveReference}
          onAddChapterAt={props.onAddReferenceChapterAt}
          onEditChapterName={props.onEditReferenceChapterName}
          onDeleteChapter={props.onDeleteReferenceChapter}
          onAutofillChapters={props.onAutofillReferenceChapters}
        />
      ) : null}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "px-2 py-1 rounded text-[11px] uppercase tracking-wider font-semibold transition-colors",
        active
          ? "bg-background text-foreground"
          : "text-muted-foreground hover:text-foreground"
      )}
    >
      {children}
    </button>
  );
}
