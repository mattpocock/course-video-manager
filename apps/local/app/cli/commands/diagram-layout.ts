import { Args, Command, Options } from "@effect/cli";
import { Effect } from "effect";
import {
  LAYOUT_KINDS,
  SECTION_COLOUR_NAMES,
} from "@cvm/core/lib/diagram-layout";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { detail, emitNdjson, emitObject, parseError } from "@/cli/helpers";
import { entityIdArg, entityIdOption } from "@/cli/entity-id";
import {
  COLOUR_HELP,
  GET_HELP,
  LIST_HELP,
  DIAGRAM_LAYOUT_HELP,
  SET_HELP,
} from "./diagram-layout.help";

const course = entityIdOption("course", "course");
const ref = Args.text({ name: "id-or-lineage" });
const anyKind = Options.choice("kind", LAYOUT_KINDS);
const boxKind = Options.choice("kind", ["goal", "lesson"]);
const size = (name: "width" | "height") =>
  Options.float(name).pipe(
    Options.withDescription(
      `The box's ${name}; its current one when left out.`
    ),
    Options.optional
  );

const listCmd = Command.make(
  "list",
  { courseId: entityIdArg("course") },
  ({ courseId }) =>
    Effect.gen(function* () {
      const ops = yield* PlanningDiagramOperationsService;
      yield* emitNdjson(yield* ops.listDiagramLayout(courseId));
    })
).pipe(Command.withDescription(detail(LIST_HELP)));

const getCmd = Command.make(
  "get",
  { courseId: course, kind: anyKind, ref },
  ({ courseId, kind, ref: id }) =>
    Effect.gen(function* () {
      const ops = yield* PlanningDiagramOperationsService;
      yield* emitObject(yield* ops.getLayoutRow(courseId, kind, id));
    })
).pipe(Command.withDescription(detail(GET_HELP)));

const setCmd = Command.make(
  "set",
  {
    courseId: course,
    kind: boxKind,
    x: Options.float("left"),
    y: Options.float("top"),
    w: size("width"),
    h: size("height"),
    ref,
  },
  ({ courseId, kind, x, y, w, h, ref: id }) =>
    Effect.gen(function* () {
      const width = w._tag === "Some" ? w.value : undefined;
      const height = h._tag === "Some" ? h.value : undefined;
      if ([width, height].some((v) => v !== undefined && !(v > 0))) {
        return yield* parseError(
          "--width and --height must be positive",
          "diagram-layout"
        );
      }
      const ops = yield* PlanningDiagramOperationsService;
      yield* emitObject(
        yield* ops.setBox(courseId, kind, id, {
          x,
          y,
          w: width,
          h: height,
        })
      );
    })
).pipe(Command.withDescription(detail(SET_HELP)));

const colourCmd = Command.make(
  "colour",
  {
    courseId: course,
    colour: Options.choice("colour", SECTION_COLOUR_NAMES),
    ref,
  },
  ({ courseId, colour, ref: id }) =>
    Effect.gen(function* () {
      const ops = yield* PlanningDiagramOperationsService;
      yield* emitObject(yield* ops.setSectionColour(courseId, id, colour));
    })
).pipe(Command.withDescription(detail(COLOUR_HELP)));

export const diagramLayoutCommand = Command.make("diagram-layout").pipe(
  Command.withDescription(detail(DIAGRAM_LAYOUT_HELP)),
  Command.withSubcommands([listCmd, getCmd, setCmd, colourCmd])
);
