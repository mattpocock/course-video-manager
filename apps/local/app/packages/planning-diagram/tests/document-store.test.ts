import { describe, expect, it } from "vitest";
import {
  createPlanningDocumentStore,
  type DocumentSaveAnswer,
  type PlanningDocument,
  type SavedPlanningDocument,
} from "@/packages/planning-diagram/document-store";

const doc = (name: string): PlanningDocument => ({
  schema: { schemaVersion: 2 },
  store: { [`shape:${name}`]: { id: `shape:${name}` } },
});

function fakeTimers() {
  let waiting: { run: () => void; ms: number } | null = null;
  return {
    schedule(ms: number, run: () => void) {
      const timer = { run, ms };
      waiting = timer;
      return () => {
        if (waiting === timer) waiting = null;
      };
    },
    elapse() {
      const timer = waiting;
      waiting = null;
      timer?.run();
    },
    waitingMs: () => waiting?.ms ?? null,
  };
}

function heldAnswer() {
  let resolve: (answer: DocumentSaveAnswer) => void = () => {};
  const promise = new Promise<DocumentSaveAnswer>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const offline = () => Promise.reject(new Error("offline"));

function openPage(saved: SavedPlanningDocument) {
  const saves: { document: PlanningDocument; rev: number }[] = [];
  const applied: PlanningDocument[] = [];
  const refused: string[] = [];
  const failures: unknown[] = [];
  let revalidations = 0;
  let answer: () => Promise<DocumentSaveAnswer> = () =>
    Promise.resolve({ ok: true, rev: (saves.at(-1)?.rev ?? 0) + 1 });
  let canvas: PlanningDocument = saved.document ?? doc("empty");
  const timers = fakeTimers();
  const documents = createPlanningDocumentStore({
    saved,
    read: () => canvas,
    apply: (document) => {
      applied.push(document);
      canvas = document;
    },
    database: {
      save(document, rev) {
        saves.push({ document, rev });
        return answer();
      },
    },
    onRefused: (message) => refused.push(message),
    onFailed: (error) => failures.push(error),
    revalidate: () => {
      revalidations += 1;
    },
    schedule: timers.schedule,
  });
  return {
    documents,
    saves,
    applied,
    refused,
    failures,
    revalidations: () => revalidations,
    timers,
    edit(document: PlanningDocument) {
      canvas = document;
      documents.changed();
    },
    answerWith(next: () => Promise<DocumentSaveAnswer>) {
      answer = next;
    },
  };
}

describe("the Planning Diagram document, saved in the database", () => {
  it("shows the Course's saved document when the page opens", () => {
    const page = openPage({ document: doc("saved"), rev: 4 });

    expect(page.applied).toEqual([doc("saved")]);
  });

  it("starts empty, saving nothing, when the Course has no document", () => {
    const page = openPage({ document: null, rev: 0 });
    page.timers.elapse();

    expect(page.applied).toEqual([]);
    expect(page.saves).toEqual([]);
  });

  it("debounces edits into one save carrying the Rev it read", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });

    page.edit(doc("moved"));
    page.edit(doc("moved-again"));
    expect(page.saves).toEqual([]);
    page.timers.elapse();
    await page.documents.settled();

    expect(page.saves).toEqual([{ document: doc("moved-again"), rev: 4 }]);
  });

  it("carries the Rev its last save answered with", async () => {
    const page = openPage({ document: null, rev: 0 });

    page.edit(doc("first"));
    page.timers.elapse();
    page.edit(doc("second"));
    page.timers.elapse();
    await page.documents.settled();

    expect(page.saves.map((s) => s.rev)).toEqual([0, 1]);
  });

  it("sends a waiting save at once when the page is hidden", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });

    page.edit(doc("moved"));
    page.documents.flush();
    await page.documents.settled();

    expect(page.saves).toEqual([{ document: doc("moved"), rev: 4 }]);
    page.timers.elapse();
    await page.documents.settled();
    expect(page.saves).toHaveLength(1);
  });

  it("saves nothing when the canvas is back to what was saved", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });

    page.edit(doc("saved"));
    page.timers.elapse();
    await page.documents.settled();

    expect(page.saves).toEqual([]);
  });

  it("on a Stale Write, says so and reloads the database's document", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.answerWith(() =>
      Promise.resolve({ ok: false, refused: "Changed elsewhere." })
    );

    page.edit(doc("moved"));
    page.timers.elapse();
    await page.documents.settled();
    expect(page.refused).toEqual(["Changed elsewhere."]);
    expect(page.revalidations()).toBe(1);

    page.documents.adoptDatabase({ document: doc("other-machine"), rev: 5 });
    expect(page.applied.at(-1)).toEqual(doc("other-machine"));

    page.answerWith(() => Promise.resolve({ ok: true, rev: 6 }));
    page.edit(doc("moved-on-top"));
    page.timers.elapse();
    await page.documents.settled();
    expect(page.saves.at(-1)).toEqual({
      document: doc("moved-on-top"),
      rev: 5,
    });
  });

  it("rereads the document on focus", () => {
    const page = openPage({ document: doc("saved"), rev: 4 });

    page.documents.adoptDatabase({ document: doc("other-machine"), rev: 5 });

    expect(page.applied).toEqual([doc("saved"), doc("other-machine")]);
  });

  it("keeps its own copy when a read brings nothing newer", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.edit(doc("moved"));
    page.timers.elapse();
    await page.documents.settled();

    page.documents.adoptDatabase({ document: doc("saved"), rev: 4 });
    page.documents.adoptDatabase({ document: doc("moved"), rev: 5 });

    expect(page.applied).toEqual([doc("saved")]);
  });

  it("holds off a reread while a save is waiting, then reads again", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });

    page.edit(doc("moved"));
    page.documents.adoptDatabase({ document: doc("other-machine"), rev: 5 });
    expect(page.applied).toEqual([doc("saved")]);
    expect(page.revalidations()).toBe(0);

    page.timers.elapse();
    await page.documents.settled();
    expect(page.revalidations()).toBe(1);
  });
});

describe("the Rev this page holds", () => {
  it("is the loaded Rev, then each answered save's, then each adopted one's", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    expect(page.documents.rev()).toBe(4);

    page.edit(doc("moved"));
    page.documents.flush();
    await page.documents.settled();
    expect(page.documents.rev()).toBe(5);

    page.documents.adoptDatabase({ document: doc("elsewhere"), rev: 9 });
    expect(page.documents.rev()).toBe(9);
  });
});

describe("an edit made while a save is on its way (#3092)", () => {
  it("is saved even when it puts the canvas back to the last answered document", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    const first = heldAnswer();
    const answers = [
      first.promise,
      Promise.resolve({ ok: true, rev: 6 } as const),
    ];
    page.answerWith(() => answers.shift() ?? offline());

    page.edit(doc("moved"));
    page.timers.elapse();
    page.edit(doc("saved"));
    page.timers.elapse();
    first.resolve({ ok: true, rev: 5 });
    await page.documents.settled();

    expect(page.saves).toEqual([
      { document: doc("moved"), rev: 4 },
      { document: doc("saved"), rev: 5 },
    ]);
    expect(page.documents.rev()).toBe(6);
  });
});

describe("a save that fails to arrive (#3093)", () => {
  it("is resent after a backoff until it is stored", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.answerWith(offline);

    page.edit(doc("moved"));
    page.timers.elapse();
    await page.documents.settled();
    expect(page.failures).toHaveLength(1);
    expect(page.timers.waitingMs()).toBeGreaterThan(400);

    page.answerWith(() => Promise.resolve({ ok: true, rev: 5 }));
    page.timers.elapse();
    await page.documents.settled();

    expect(page.saves).toEqual([
      { document: doc("moved"), rev: 4 },
      { document: doc("moved"), rev: 4 },
    ]);
    expect(page.documents.rev()).toBe(5);
    expect(page.timers.waitingMs()).toBeNull();
  });

  it("waits longer after each failure, and says so once", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.answerWith(offline);

    page.edit(doc("moved"));
    const waits: (number | null)[] = [];
    for (let i = 0; i < 3; i += 1) {
      page.timers.elapse();
      await page.documents.settled();
      waits.push(page.timers.waitingMs());
    }

    expect(page.saves).toHaveLength(3);
    expect(waits[1]).toBeGreaterThan(waits[0] ?? Infinity);
    expect(waits[2]).toBeGreaterThan(waits[1] ?? Infinity);
    expect(page.failures).toHaveLength(1);
  });

  it("says so again when a later save fails after one was stored", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.answerWith(offline);
    page.edit(doc("moved"));
    page.timers.elapse();
    await page.documents.settled();

    page.answerWith(() => Promise.resolve({ ok: true, rev: 5 }));
    page.timers.elapse();
    await page.documents.settled();
    page.answerWith(offline);
    page.edit(doc("moved-again"));
    page.timers.elapse();
    await page.documents.settled();

    expect(page.failures).toHaveLength(2);
  });

  it("resends the canvas as it is at the retry", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.answerWith(offline);
    page.edit(doc("moved"));
    page.timers.elapse();
    await page.documents.settled();

    page.answerWith(() => Promise.resolve({ ok: true, rev: 5 }));
    page.edit(doc("moved-again"));
    page.timers.elapse();
    await page.documents.settled();

    expect(page.saves.at(-1)).toEqual({ document: doc("moved-again"), rev: 4 });
    expect(page.timers.waitingMs()).toBeNull();
  });

  it("stops retrying on a Stale Write, says so and reads the database again", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.answerWith(offline);
    page.edit(doc("moved"));
    page.timers.elapse();
    await page.documents.settled();

    page.answerWith(() =>
      Promise.resolve({ ok: false, refused: "Changed elsewhere." })
    );
    page.timers.elapse();
    await page.documents.settled();

    expect(page.refused).toEqual(["Changed elsewhere."]);
    expect(page.revalidations()).toBe(1);
    expect(page.timers.waitingMs()).toBeNull();
  });

  it("is not retried once the page has closed", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.answerWith(offline);
    page.edit(doc("moved"));
    page.timers.elapse();
    await page.documents.settled();

    page.documents.flush();
    page.documents.dispose();
    await page.documents.settled();

    expect(page.saves).toHaveLength(2);
    expect(page.timers.waitingMs()).toBeNull();
  });

  it("holds a reread until the retry is answered", async () => {
    const page = openPage({ document: doc("saved"), rev: 4 });
    page.answerWith(offline);
    page.edit(doc("moved"));
    page.timers.elapse();
    await page.documents.settled();

    page.documents.adoptDatabase({ document: doc("other-machine"), rev: 5 });
    expect(page.applied).toEqual([doc("saved")]);
    expect(page.revalidations()).toBe(0);

    page.answerWith(() => Promise.resolve({ ok: true, rev: 5 }));
    page.timers.elapse();
    await page.documents.settled();
    expect(page.revalidations()).toBe(1);
  });
});
