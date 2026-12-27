import {
  Group2d,
  useEditor,
  useValue,
  type Editor,
  type TLShapeId,
} from "tldraw";
import { usePlanningRuntime } from "./planning-context";
import { ORDER_VIOLATION_STYLES } from "./canvas-flags";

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
  return { arrowId, d };
}

export function DriftOverlay() {
  const editor = useEditor();
  const runtime = usePlanningRuntime();
  const flagged = useValue(
    "planning-diagram: drift overlay",
    () =>
      runtime
        ? runtime.flags.get().arrows.flatMap((a) => {
            const outline = arrowOutline(editor, a.arrowId);
            return outline ? [{ ...outline, kind: a.kind }] : [];
          })
        : null,
    [editor, runtime]
  );
  if (!flagged) return null;

  return (
    <div className="pointer-events-none absolute top-0 left-0">
      <svg
        className="absolute top-0 left-0 overflow-visible"
        width={1}
        height={1}
      >
        {flagged.map(({ arrowId, d, kind }) => (
          <path
            key={`flag:${arrowId}`}
            data-planning-flag={kind}
            d={d}
            fill="none"
            stroke={ORDER_VIOLATION_STYLES[kind].stroke}
            strokeOpacity={0.55}
            strokeWidth={9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </div>
  );
}
