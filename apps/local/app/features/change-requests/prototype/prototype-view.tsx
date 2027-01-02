import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import type { ChangeRequestPrototypePage } from "@cvm/core/services/change-request-page";
import { Button } from "@/components/ui/button";
import { buildModel } from "./model";
import { OptionDiagram } from "./option-diagram";
import { OptionOutline } from "./option-outline";
import { OptionSideBySide } from "./option-side-by-side";
import { OptionSummary } from "./option-summary";

const OPTIONS = [
  {
    n: 1,
    name: "Planning Diagram diff",
    blurb:
      "Lesson boxes in Section colour, collapsed to a dot per goal, with Lesson-to-Lesson dependency arrows bundled and counted. Open a Lesson to see its goal cards (arrows re-route to them); click a goal to inspect it on the right.",
  },
  {
    n: 2,
    name: "Course outline, goals nested",
    blurb:
      'The merged course as an outline: Section, then one line per Lesson with its change counts and a dot per goal. Open a Lesson for its changed goals with their "needs →" chips; open a goal for its full detail.',
  },
  {
    n: 3,
    name: "Summary first, then per-Section cards",
    blurb:
      "Counts per kind and the checks a reviewer cares about, then one card per changed Section beside a dependency panel grouped by the Lesson that gains them, each group opening to its goal pairs.",
  },
  {
    n: 4,
    name: "main vs merged, side by side",
    blurb:
      "main's outline on the left, the merged one on the right, a line joining each Lineage: grey unchanged, amber changed, blue moved, green stubs for added, red for archived. Below, a Lesson-to-Lesson matrix of dependency changes.",
  },
] as const;

export function ChangeRequestPrototypeView({
  page,
}: {
  page: ChangeRequestPrototypePage;
}) {
  const [params, setParams] = useSearchParams();
  const option = Number(params.get("option") ?? "1");
  const chosen = OPTIONS.find((o) => o.n === option) ?? OPTIONS[0];
  const model = useMemo(
    () => buildModel(page.main, page.merged),
    [page.main, page.merged]
  );
  const { course, changeRequest: cr } = page;
  const crUrl = `/courses/${encodeURIComponent(course.id)}/change-requests/${encodeURIComponent(cr.id)}`;
  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="p-8">
        <Link to={crUrl}>
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 size-4" />
            Back to the Change Request
          </Button>
        </Link>
        <h1 className="mb-1 text-2xl font-bold">{cr.title}</h1>
        <p className="mb-3 text-sm text-muted-foreground">
          Change Request from Branch {cr.branch} into main · {cr.state}
        </p>
        <p className="mb-4 rounded border border-dashed border-border p-2 text-xs text-muted-foreground">
          PROTOTYPE, read-only: four layouts for "Changes against main", drawn
          from this Change Request's real trees (main, and main after the
          merge). Nothing here writes. Merge or close from the Change Request
          page.
        </p>
        <nav aria-label="Layout" className="mb-4 flex flex-wrap gap-2">
          {OPTIONS.map((o) => (
            <Button
              key={o.n}
              size="sm"
              variant={o.n === chosen.n ? "default" : "outline"}
              onClick={() =>
                setParams({ option: String(o.n) }, { replace: true })
              }
            >
              {o.n}. {o.name}
            </Button>
          ))}
        </nav>
        <h2 className="text-lg font-semibold">
          {chosen.n}. {chosen.name}
        </h2>
        <p className="mb-4 max-w-4xl text-sm text-muted-foreground">
          {chosen.blurb}
        </p>
        {chosen.n === 1 && <OptionDiagram key="1" model={model} />}
        {chosen.n === 2 && <OptionOutline key="2" model={model} />}
        {chosen.n === 3 && (
          <OptionSummary
            key="3"
            model={model}
            conflicts={page.conflicts.length}
          />
        )}
        {chosen.n === 4 && <OptionSideBySide key="4" model={model} />}
      </div>
    </div>
  );
}
