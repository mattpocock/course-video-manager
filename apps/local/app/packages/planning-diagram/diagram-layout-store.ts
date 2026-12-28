import { after } from "@/packages/clock";
import {
  isStraightArrow,
  type ArrowLook,
  type BoxGeometry,
  type BoxKind,
  type SectionColourName,
} from "@cvm/core/lib/diagram-layout";

export type { ArrowLook, BoxKind, SectionColourName };

/** Where one goal or Lesson box sits on the page. */
export type BoxSpot = BoxGeometry;

/** One row of the Diagram Layout as the page loaded it, keyed by Lineage. */
export type SavedLayoutRow =
  | ({ kind: BoxKind; lineageId: string } & BoxSpot)
  | { kind: "section"; lineageId: string; colour: SectionColourName | null }
  | {
      kind: "bend";
      lineageId: string;
      dependentLineageId: string;
      look: ArrowLook;
    };

/** A goal, by its Lineage and its row on this page. */
export interface PlacedGoal {
  lineageId: string;
  id: string;
}

/** The two goals a goal arrow joins. */
export interface GoalArrowEnds {
  prerequisite: PlacedGoal;
  dependent: PlacedGoal;
}

/** A box: its kind, its Lineage, and the row of that Lineage on this page. */
export interface PlacedBox {
  kind: BoxKind;
  lineageId: string;
  id: string;
}

/**
 * One Diagram Layout edit, as the database is asked to make it. A box or Section
 * is named by its row on this page; the database keys it by that row's
 * Lineage.
 */
export type LayoutWrite =
  | { type: "place"; kind: BoxKind; id: string; spot: BoxSpot }
  | { type: "remove"; kind: BoxKind; id: string }
  | { type: "colour"; sectionId: string; colour: SectionColourName }
  | {
      type: "bend";
      prerequisiteId: string;
      dependentId: string;
      /** Null: the arrow is straight, so no bend is kept. */
      look: ArrowLook | null;
    };

/** Where the Diagram Layout is saved. Rejects when the write failed. */
export interface LayoutDatabase {
  write(write: LayoutWrite): Promise<void>;
}

export interface DiagramLayoutStore {
  /** The box's spot: saved, or moved on this page. */
  spot(kind: BoxKind, lineageId: string): BoxSpot | undefined;
  /** The colour the Section of this Lineage was given, if any. */
  colour(lineageId: string): SectionColourName | undefined;
  /** The box moved or was resized: save it once it has been still a moment. */
  place(box: PlacedBox, spot: BoxSpot): void;
  /** Remove from Diagram: the box's position goes, at once. */
  remove(box: PlacedBox): void;
  setColour(
    section: { lineageId: string; id: string },
    colour: SectionColourName
  ): void;
  /** The bend kept for the arrow between these two goal Lineages, if any. */
  bend(
    prerequisiteLineageId: string,
    dependentLineageId: string
  ): ArrowLook | undefined;
  /** A goal arrow was bent (or straightened): saved at once. */
  setBend(ends: GoalArrowEnds, look: ArrowLook): void;
  /**
   * The database's Diagram Layout (on a revalidation) replace this page's,
   * except for a box with a save of its own waiting or on its way.
   */
  adoptDatabase(saved: readonly SavedLayoutRow[]): void;
  /** Called after every change a reader would see. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Sends every waiting save now (the page is being hidden). */
  flush(): void;
  /** Resolves once every save sent so far has been answered. */
  settled(): Promise<void>;
}

export interface DiagramLayoutStoreOptions {
  saved: readonly SavedLayoutRow[];
  database: LayoutDatabase;
  /** A save failed to reach the database. */
  onFailed: (error: unknown) => void;
  delayMs?: number;
  schedule?: (ms: number, run: () => void) => () => void;
}

const SAVE_DELAY_MS = 400;

const keyOf = (kind: BoxKind | "section", lineageId: string) =>
  `${kind}:${lineageId}`;

const bendKeyOf = (prerequisiteLineageId: string, dependentLineageId: string) =>
  `bend:${prerequisiteLineageId}\u0000${dependentLineageId}`;

const sameLook = (a: ArrowLook | undefined, b: ArrowLook | undefined) =>
  a?.kind === b?.kind &&
  a?.bend === b?.bend &&
  a?.elbowMidPoint === b?.elbowMidPoint;

const sameSpot = (a: BoxSpot | undefined, b: BoxSpot) =>
  a !== undefined && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * A Course's Diagram Layout: every goal and Lesson box's
 * spot, and every Section's colour, keyed by Lineage.
 *
 * Each box saves on its own, after a short stillness, last writer wins: there
 * is no Rev, so another writer's save never refuses this page's, and a
 * refused save of the shared document never drops a box move.
 */
export function createDiagramLayoutStore(
  options: DiagramLayoutStoreOptions
): DiagramLayoutStore {
  const schedule = options.schedule ?? after;
  const delayMs = options.delayMs ?? SAVE_DELAY_MS;
  const spots = new Map<string, BoxSpot>();
  const colours = new Map<string, SectionColourName>();
  const bends = new Map<string, ArrowLook>();
  const saved = new Map<string, BoxSpot>();
  const waiting = new Map<string, { cancel: () => void; send: () => void }>();
  const sending = new Map<string, number>();
  const listeners = new Set<() => void>();
  let queue = Promise.resolve();

  const take = (diagramLayout: readonly SavedLayoutRow[]) => {
    for (const layoutRow of diagramLayout) {
      if (layoutRow.kind === "bend") {
        bends.set(
          bendKeyOf(layoutRow.lineageId, layoutRow.dependentLineageId),
          layoutRow.look
        );
        continue;
      }
      if (layoutRow.kind === "section") {
        if (layoutRow.colour)
          colours.set(layoutRow.lineageId, layoutRow.colour);
        continue;
      }
      const { kind, lineageId, x, y, w, h } = layoutRow;
      spots.set(keyOf(kind, lineageId), { x, y, w, h });
      saved.set(keyOf(kind, lineageId), { x, y, w, h });
    }
  };
  take(options.saved);

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const busy = (key: string) => waiting.has(key) || (sending.get(key) ?? 0) > 0;

  const send = (key: string, write: LayoutWrite, onSaved = () => {}) => {
    sending.set(key, (sending.get(key) ?? 0) + 1);
    queue = queue
      .then(() => options.database.write(write))
      .then(onSaved, (error: unknown) => options.onFailed(error))
      .finally(() => {
        const left = (sending.get(key) ?? 1) - 1;
        if (left > 0) sending.set(key, left);
        else sending.delete(key);
      });
  };

  const cancelWaiting = (key: string) => {
    waiting.get(key)?.cancel();
    waiting.delete(key);
  };

  const adoptBends = (diagramLayout: readonly SavedLayoutRow[]) => {
    const incoming = new Map(
      diagramLayout.flatMap((layoutRow) =>
        layoutRow.kind === "bend"
          ? [
              [
                bendKeyOf(layoutRow.lineageId, layoutRow.dependentLineageId),
                layoutRow.look,
              ] as const,
            ]
          : []
      )
    );
    let changed = false;
    for (const key of new Set([...bends.keys(), ...incoming.keys()])) {
      if (busy(key)) continue;
      const next = incoming.get(key);
      if (sameLook(bends.get(key), next)) continue;
      if (next === undefined) bends.delete(key);
      else bends.set(key, next);
      changed = true;
    }
    return changed;
  };

  return {
    spot: (kind, lineageId) => spots.get(keyOf(kind, lineageId)),
    colour: (lineageId) => colours.get(lineageId),
    place(box, spot) {
      const key = keyOf(box.kind, box.lineageId);
      const next = { ...spot };
      spots.set(key, next);
      cancelWaiting(key);
      if (sameSpot(saved.get(key), next) && !sending.has(key)) return;
      const sendNow = () => {
        waiting.delete(key);
        send(
          key,
          { type: "place", kind: box.kind, id: box.id, spot: next },
          () => saved.set(key, next)
        );
      };
      waiting.set(key, {
        cancel: schedule(delayMs, sendNow),
        send: sendNow,
      });
    },
    remove(box) {
      const key = keyOf(box.kind, box.lineageId);
      cancelWaiting(key);
      spots.delete(key);
      saved.delete(key);
      send(key, { type: "remove", kind: box.kind, id: box.id });
    },
    setColour(section, colour) {
      colours.set(section.lineageId, colour);
      notify();
      send(keyOf("section", section.lineageId), {
        type: "colour",
        sectionId: section.id,
        colour,
      });
    },
    bend: (prerequisiteLineageId, dependentLineageId) =>
      bends.get(bendKeyOf(prerequisiteLineageId, dependentLineageId)),
    setBend({ prerequisite, dependent }, look) {
      const key = bendKeyOf(prerequisite.lineageId, dependent.lineageId);
      const straight = isStraightArrow(look);
      if (straight ? !bends.has(key) : sameLook(bends.get(key), look)) return;
      if (straight) bends.delete(key);
      else bends.set(key, { ...look });
      send(key, {
        type: "bend",
        prerequisiteId: prerequisite.id,
        dependentId: dependent.id,
        look: straight ? null : { ...look },
      });
    },
    adoptDatabase(diagramLayout) {
      const incoming = new Map<string, BoxSpot>();
      const incomingColours = new Map<string, SectionColourName>();
      for (const layoutRow of diagramLayout) {
        if (layoutRow.kind === "bend") continue;
        if (layoutRow.kind === "section") {
          if (layoutRow.colour)
            incomingColours.set(layoutRow.lineageId, layoutRow.colour);
          continue;
        }
        const { kind, lineageId, x, y, w, h } = layoutRow;
        incoming.set(keyOf(kind, lineageId), { x, y, w, h });
      }
      let changed = adoptBends(diagramLayout);
      for (const key of new Set([...spots.keys(), ...incoming.keys()])) {
        if (busy(key)) continue;
        const next = incoming.get(key);
        const current = spots.get(key);
        if (next === undefined) {
          if (current === undefined) continue;
          spots.delete(key);
          saved.delete(key);
          changed = true;
          continue;
        }
        saved.set(key, next);
        if (sameSpot(current, next)) continue;
        spots.set(key, next);
        changed = true;
      }
      for (const [lineageId, colour] of incomingColours) {
        if (busy(keyOf("section", lineageId))) continue;
        if (colours.get(lineageId) === colour) continue;
        colours.set(lineageId, colour);
        changed = true;
      }
      if (changed) notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    flush() {
      for (const { cancel, send: sendNow } of waiting.values()) {
        cancel();
        sendNow();
      }
    },
    settled: () => queue,
  };
}
