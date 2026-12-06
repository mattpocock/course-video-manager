import {
  Group2d,
  stopEventPropagation,
  useEditor,
  useValue,
  type Box,
  type Editor,
  type TLShapeId,
} from "tldraw";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import type { LearningGoalDependency } from "@/packages/planning-diagram/store";
import { usePlanningRuntime } from "./planning-context";
import { goalBoxes } from "./canvas-facts";
import { ORDER_FLAG_STYLES } from "./canvas-flags";

interface Point {
  x: number;
  y: number;
}

function exitPoint(box: Box, toward: Point): Point {
  const centre = box.center;
  const dx = toward.x - centre.x;
  const dy = toward.y - centre.y;
  if (dx === 0 && dy === 0) return centre;
  const scale = Math.min(
    dx === 0 ? Infinity : box.w / 2 / Math.abs(dx),
    dy === 0 ? Infinity : box.h / 2 / Math.abs(dy)
  );
  return { x: centre.x + dx * scale, y: centre.y + dy * scale };
}

function ghostLine(editor: Editor, dependency: LearningGoalDependency) {
  const boxes = goalBoxes(editor);
  const from = boxes.find((b) => b.props.goalId === dependency.prerequisiteId);
  const to = boxes.find((b) => b.props.goalId === dependency.dependentId);
  const a = from && editor.getShapePageBounds(from);
  const b = to && editor.getShapePageBounds(to);
  if (!a || !b) return null;
  const start = exitPoint(a, b.center);
  const end = exitPoint(b, a.center);
  return { dependency, start, end };
}

function arrowOutline(editor: Editor, arrowId: TLShapeId) {
  const arrow = editor.getShape(arrowId);
  const bounds = arrow && editor.getShapePageBounds(arrow);
  if (!arrow || !bounds) return null;
  const transform = editor.getShapePageTransform(arrow);
  const geometry = editor.getShapeGeometry(arrow);
  const body =
    geometry instanceof Group2d ? (geometry.children[0] ?? geometry) : geometry;
  const points = body.vertices.map((vertex) => transform.applyToPoint(vertex));
  const d = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  return { arrowId, d, centre: bounds.center };
}

const chipClass =
  "pointer-events-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium shadow-md shadow-black/50";

export function DriftOverlay() {
  const editor = useEditor();
  const runtime = usePlanningRuntime();
  const view = useValue(
    "planning-diagram: drift overlay",
    () => {
      if (!runtime) return null;
      const drift = runtime.drift.get();
      return {
        ghosts: drift.ghostDependencies.flatMap((d) => {
          const line = ghostLine(editor, d);
          return line ? [line] : [];
        }),
        invalid: drift.invalidArrows.flatMap((a) => {
          const outline = arrowOutline(editor, a.arrowId);
          return outline ? [{ ...outline, reason: a.reason }] : [];
        }),
        flagged: runtime.flags.get().arrows.flatMap((a) => {
          const outline = arrowOutline(editor, a.arrowId);
          return outline ? [{ ...outline, kind: a.kind }] : [];
        }),
        zoom: editor.getZoomLevel(),
      };
    },
    [editor, runtime]
  );
  if (!view || !runtime) return null;
  const chipScale = 1 / Math.max(view.zoom, 0.35);

  return (
    <div className="pointer-events-none absolute top-0 left-0">
      <svg
        className="absolute top-0 left-0 overflow-visible"
        width={1}
        height={1}
      >
        <defs>
          <marker
            id="planning-ghost-head"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" fill="#a1a1aa" />
          </marker>
        </defs>
        {view.ghosts.map(({ dependency, start, end }) => (
          <line
            key={`${dependency.prerequisiteId}>${dependency.dependentId}`}
            x1={start.x}
            y1={start.y}
            x2={end.x}
            y2={end.y}
            stroke="#a1a1aa"
            strokeOpacity={0.8}
            strokeWidth={2}
            strokeDasharray="8 6"
            markerEnd="url(#planning-ghost-head)"
          />
        ))}
        {view.flagged.map(({ arrowId, d, kind }) => (
          <path
            key={`flag:${arrowId}`}
            data-planning-flag={kind}
            d={d}
            fill="none"
            stroke={ORDER_FLAG_STYLES[kind].stroke}
            strokeOpacity={0.55}
            strokeWidth={9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {view.invalid.map(({ arrowId, d }) => (
          <path
            key={arrowId}
            d={d}
            fill="none"
            stroke="#ef4444"
            strokeOpacity={0.55}
            strokeWidth={9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
      {view.ghosts.map(({ dependency, start, end }) => (
        <div
          key={`chip:${dependency.prerequisiteId}>${dependency.dependentId}`}
          className="absolute w-max"
          style={{
            left: (start.x + end.x) / 2,
            top: (start.y + end.y) / 2,
            transform: `translate(-50%, -50%) scale(${chipScale})`,
          }}
        >
          <button
            type="button"
            title="This dependency is in the database but not drawn. Add the arrow."
            onPointerDown={stopEventPropagation}
            onClick={() => runtime.addArrow(dependency)}
            className={`${chipClass} border border-zinc-600 bg-zinc-800 text-zinc-200 hover:bg-zinc-700`}
          >
            <Plus className="size-3" />
            Add arrow
          </button>
        </div>
      ))}
      {view.invalid.map(({ arrowId, centre, reason }) => (
        <div
          key={`chip:${arrowId}`}
          className="absolute flex w-max items-center gap-1"
          style={{
            left: centre.x,
            top: centre.y,
            transform: `translate(-50%, -50%) scale(${chipScale})`,
          }}
        >
          <span className={`${chipClass} bg-red-600 text-white`}>
            {reason === "goal-deleted" ? "Goal deleted" : "Dependency deleted"}
          </span>
          <button
            type="button"
            title="Remove from diagram"
            onPointerDown={stopEventPropagation}
            onClick={() => runtime.removeFromDiagram([arrowId])}
            className={`${chipClass} bg-zinc-800 text-zinc-200 hover:bg-zinc-700`}
          >
            <Trash2 className="size-3" />
            Remove
          </button>
          {reason === "dependency-deleted" && (
            <button
              type="button"
              title="Restore to database"
              onPointerDown={stopEventPropagation}
              onClick={() => runtime.restoreArrow(arrowId)}
              className={`${chipClass} bg-zinc-800 text-zinc-200 hover:bg-zinc-700`}
            >
              <RotateCcw className="size-3" />
              Restore
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
