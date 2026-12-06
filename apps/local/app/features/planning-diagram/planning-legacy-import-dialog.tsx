import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { NamedDependency, LegacyImportDiff } from "./legacy-import";

export const LEGACY_IMPORT_ACTION =
  "Save this browser's diagram to the database";

const LAYOUT: Record<LegacyImportDiff["layout"], string> = {
  none: "This browser has no layout to save, so the database's stays as it is.",
  new: "No layout is saved in the database yet: this browser's will be saved.",
  replaces:
    "A layout is already saved in the database (from this or another machine), and this browser's would replace it.",
};

function DependencyList({
  label,
  hint,
  dependencies,
}: {
  label: string;
  hint: string;
  dependencies: readonly NamedDependency[];
}) {
  if (dependencies.length === 0) return null;
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-medium">
        {label} ({dependencies.length})
      </h3>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <ul
        aria-label={label}
        className="max-h-40 space-y-1 overflow-y-auto rounded-md border bg-muted/40 p-2 text-sm"
      >
        {dependencies.map((d) => (
          <li key={`${d.prerequisite}→${d.dependent}`} className="truncate">
            {d.prerequisite} → {d.dependent}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PlanningLegacyImportDialog({
  diff,
  saving,
  onConfirm,
  onCancel,
}: {
  diff: LegacyImportDiff | null;
  saving: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const unchanged =
    diff !== null &&
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.skipped.length === 0;
  return (
    <Dialog open={diff !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{LEGACY_IMPORT_ACTION}?</DialogTitle>
          <DialogDescription>
            This browser still holds arrows and a layout from before the diagram
            was saved in the database. Saving makes the database match them,
            then clears them from this browser. Nothing is written until you
            save.
          </DialogDescription>
        </DialogHeader>
        {diff && (
          <div className="space-y-3">
            <DependencyList
              label="To be added"
              hint="This browser has these dependencies; the database doesn't."
              dependencies={diff.added}
            />
            <DependencyList
              label="To be removed"
              hint="The database has these dependencies; this browser doesn't."
              dependencies={diff.removed}
            />
            <DependencyList
              label="Skipped"
              hint="These name a goal the database no longer has, so they aren't saved."
              dependencies={diff.skipped}
            />
            {unchanged && (
              <p className="text-sm">
                The database already has this browser's dependencies.
              </p>
            )}
            <p className="text-sm">{LAYOUT[diff.layout]}</p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={saving} autoFocus>
            Save to the database
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
