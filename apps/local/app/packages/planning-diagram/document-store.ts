import { after } from "@/packages/clock";

/**
 * A tldraw document (`{ store, schema }`): everything on the Planning
 * Diagram's canvas. The `schema` is kept so tldraw migrates an old one on load.
 */
export interface PlanningDocument {
  store: Record<string, unknown>;
  schema: unknown;
}

export const isPlanningDocument = (value: unknown): value is PlanningDocument =>
  typeof value === "object" &&
  value !== null &&
  "store" in value &&
  typeof value.store === "object" &&
  value.store !== null &&
  "schema" in value;

/** The Course's Planning Diagram as the database last answered: Rev 0 is none. */
export interface SavedPlanningDocument {
  document: PlanningDocument | null;
  rev: number;
}

/** Saved, at its new Rev; or a Stale Write, with the message to show. */
export type DocumentSaveAnswer =
  { ok: true; rev: number } | { ok: false; refused: string };

/**
 * Where the document is saved: a route's action in the app. Rejects when the
 * save failed for any other reason (offline, a server error).
 */
export interface DocumentDatabase {
  save(document: PlanningDocument, rev: number): Promise<DocumentSaveAnswer>;
}

export interface PlanningDocumentStore {
  /** The canvas changed: save it once it has been still for a moment. */
  changed(): void;
  /** Sends a waiting save now (the page is being hidden). */
  flush(): void;
  /**
   * Shows the database's document (on a revalidation) when it is newer than
   * this page's, unless a save is waiting or on its way: then it reads again
   * once that is answered.
   */
  adoptDatabase(saved: SavedPlanningDocument): void;
  /** Resolves once every save sent so far has been answered. */
  settled(): Promise<void>;
  /** The Rev of the document this page last read or saved. */
  rev(): number;
}

export interface PlanningDocumentStoreOptions {
  /** The Course's document, as the page loaded it. */
  saved: SavedPlanningDocument;
  /** The canvas's document now. */
  read: () => PlanningDocument;
  /** Puts `document` on the canvas, in place of what is there. */
  apply: (document: PlanningDocument) => void;
  database: DocumentDatabase;
  /** A Stale Write: another copy saved first. `message` says so. */
  onRefused: (message: string) => void;
  /** A save failed to reach the database. */
  onFailed: (error: unknown) => void;
  /** Asks for the database again, to arrive through `adoptDatabase`. */
  revalidate: () => void;
  delayMs?: number;
  schedule?: (ms: number, run: () => void) => () => void;
}

const SAVE_DELAY_MS = 400;

/**
 * The Planning Diagram's document, kept per Course in the database.
 *
 * Edits are saved after a short stillness, one save at a time, each carrying
 * the Rev this page last read or saved. A Stale Write is reported and the
 * database read again, and its document replaces this page's. A newer
 * document read on focus replaces it too, unless this page has a save
 * waiting, so a read can't undo an edit it predates.
 */
export function createPlanningDocumentStore(
  options: PlanningDocumentStoreOptions
): PlanningDocumentStore {
  const schedule = options.schedule ?? after;
  const delayMs = options.delayMs ?? SAVE_DELAY_MS;
  let rev = options.saved.rev;
  const show = (document: PlanningDocument | null) => {
    if (document) options.apply(document);
    last = JSON.stringify(options.read());
  };
  let last = "";
  show(options.saved.document);

  let cancel: (() => void) | null = null;
  let queue = Promise.resolve();
  let sending = 0;
  let readHeld = false;

  const readHeldBack = () => {
    if (sending > 0 || cancel || !readHeld) return;
    readHeld = false;
    options.revalidate();
  };

  const save = () => {
    cancel = null;
    const document = options.read();
    const json = JSON.stringify(document);
    if (json === last) {
      readHeldBack();
      return;
    }
    sending += 1;
    queue = queue
      .then(() => options.database.save(document, rev))
      .then(
        (answer) => {
          if (answer.ok) {
            rev = answer.rev;
            last = json;
            return;
          }
          cancel?.();
          cancel = null;
          options.onRefused(answer.refused);
          readHeld = true;
        },
        (error: unknown) => {
          options.onFailed(error);
        }
      )
      .finally(() => {
        sending -= 1;
        readHeldBack();
      });
  };

  return {
    changed() {
      cancel?.();
      cancel = schedule(delayMs, save);
    },
    flush() {
      if (!cancel) return;
      cancel();
      save();
    },
    adoptDatabase(saved) {
      if (cancel || sending > 0) {
        readHeld = true;
        return;
      }
      if (saved.rev <= rev) return;
      rev = saved.rev;
      show(saved.document);
    },
    settled: () => queue,
    rev: () => rev,
  };
}
