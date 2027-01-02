import type { AmbiguityFlag } from "@/packages/planning-diagram/flags";
import type { Signal, TLShapeId } from "tldraw";
import type { DriftReport } from "@/packages/planning-diagram/drift";
import type {
  NewSection,
  PlanningGoal,
  PlanningLesson,
  PlanningState,
  PlanningStore,
} from "@/packages/planning-diagram/store";
import type { LessonMove } from "@/packages/lesson-reorder";
import type { CanvasFlags } from "./canvas-flags";
import type { OrderFlagPreview } from "./order-flag-preview";
import type { DescriptionVisibility } from "./goal-descriptions";
import type { LessonBoxUpkeep } from "./lesson-box-upkeep";
import type { LessonDeletion } from "./lesson-deletion";
import type { LessonVideos } from "./lesson-videos";
import type { SectionColourName } from "./section-colours";

export type PlanningDeleteVia = "delete" | "erase" | "tray";

export interface PlanningDeleteRequest {
  shapeIds: TLShapeId[];
  goals: { goalId: string; title: string }[];
  via: PlanningDeleteVia;
}

export interface PlanningRuntime {
  readonly store: PlanningStore;
  readonly state: Signal<PlanningState>;
  readonly drift: Signal<DriftReport<TLShapeId>>;
  readonly flags: Signal<CanvasFlags<TLShapeId>>;
  readonly ambiguityFlags: Signal<AmbiguityFlag[]>;
  readonly orderFlagPreview: Signal<OrderFlagPreview | null>;
  readonly sectionColours: Signal<Record<string, SectionColourName>>;
  readonly descriptions: DescriptionVisibility;
  readonly videos: LessonVideos;
  readonly lessonBoxUpkeep: LessonBoxUpkeep;
  readonly lessonDeletion: LessonDeletion;
  readonly editingDescription: Signal<TLShapeId | null>;
  editDescription(shapeId: TLShapeId): void;
  stopEditingDescription(): void;
  setDescription(goalId: string, description: string): void;
  colourOf(sectionId: string | null): SectionColourName | null;
  setSectionColour(sectionId: string, colour: SectionColourName): void;
  goal(goalId: string): PlanningGoal | undefined;
  lesson(lessonId: string): PlanningLesson | undefined;
  renameLesson(lessonId: string, title: string): void;
  moveLesson(lessonId: string, direction: "up" | "down"): void;
  moveLessonToSection(
    lessonId: string,
    sectionId: string,
    beforeLessonId?: string | null
  ): void;
  reorderLessons(sectionId: string, lessonIds: readonly string[]): void;
  previewLessonMove(move: LessonMove | null): void;
  moveLessons(move: LessonMove): void;
  addLesson(sectionId: string, title: string): void;
  placeLesson(
    lessonId: string,
    at?: { x: number; y: number }
  ): TLShapeId | undefined;
  focusLesson(lessonId: string): void;
  dropLessonOnCanvas(
    lessonId: string,
    client: { x: number; y: number }
  ): TLShapeId | undefined;
  addLessonAt(
    sectionId: string,
    at: { x: number; y: number }
  ): TLShapeId | undefined;
  placeMissingLessons(): void;
  describeLoop(loop: readonly string[]): string;
  acknowledgeRename(shapeId: TLShapeId): void;
  acknowledgeAllRenames(): void;
  removeFromDiagram(shapeIds: readonly TLShapeId[]): void;
  setPriority(shapeIds: readonly TLShapeId[], priority: number): void;
  canSwapGoals(shapeIds: readonly TLShapeId[]): boolean;
  swapGoals(shapeIds: readonly TLShapeId[]): void;
  unplace(shapeIds: readonly TLShapeId[]): void;
  placeGoal(goalId: string, at?: { x: number; y: number }): void;
  placeMissingGoals(): void;
  createGoal(at?: { x: number; y: number }): TLShapeId;
  addSection(section: NewSection): void;
  moveSection(sectionId: string, direction: "up" | "down"): void;
  renameSection(sectionId: string, title: string): void;
  layOutEverything(): void;
  tidyLayout(): void;
  deletionRequest(
    shapeIds: readonly TLShapeId[],
    via: PlanningDeleteVia
  ): PlanningDeleteRequest;
  approveDeletion(request: PlanningDeleteRequest): void;
  requestDeletion(shapeIds: readonly TLShapeId[]): void;
  requestUnplacedDeletion(goalIds: readonly string[]): void;
  deleteUnplacedGoals(goalIds: readonly string[]): void;
  replay(run: () => void): void;
  dispose(): void;
}
