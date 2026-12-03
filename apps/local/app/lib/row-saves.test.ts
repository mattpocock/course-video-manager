import { describe, it, expect } from "vitest";
import { createRowSaves } from "./row-saves";

const deferred = () => {
  let resolve: (rev: number) => void = () => {};
  const promise = new Promise<{ rev: number }>((res) => {
    resolve = (rev) => res({ rev });
  });
  return { promise, resolve };
};

const flush = () => Promise.resolve();

describe("row saves", () => {
  it("a save sends the Rev the surface loaded, and answers the Rev it landed at", async () => {
    const saves = createRowSaves();
    const sent: number[] = [];

    const landed = await saves.save("video:1", 4, async (expectedRev) => {
      sent.push(expectedRev);
      return { rev: expectedRev + 1 };
    });

    expect(sent).toEqual([4]);
    expect(landed).toEqual({ rev: 5 });
  });

  it("a second save waits for the first and carries the Rev it returned", async () => {
    const saves = createRowSaves();
    const first = deferred();
    const sent: number[] = [];

    const one = saves.save("video:1", 4, (expectedRev) => {
      sent.push(expectedRev);
      return first.promise;
    });
    const two = saves.save("video:1", 4, async (expectedRev) => {
      sent.push(expectedRev);
      return { rev: expectedRev + 1 };
    });
    await flush();
    expect(sent).toEqual([4]);

    first.resolve(5);
    await Promise.all([one, two]);

    expect(sent).toEqual([4, 5]);
  });

  it("another surface on the row, loaded before the tab's own save, follows it", async () => {
    const saves = createRowSaves();
    await saves.save("video:1", 4, async () => ({ rev: 5 }));
    await saves.save("video:1", 5, async () => ({ rev: 6 }));
    const sent: number[] = [];

    await saves.save("video:1", 4, async (expectedRev) => {
      sent.push(expectedRev);
      return { rev: expectedRev + 1 };
    });

    expect(sent).toEqual([6]);
  });

  it("a surface overtaken by a save from elsewhere still sends its own Rev", async () => {
    const saves = createRowSaves();
    await saves.save("video:1", 6, async () => ({ rev: 7 }));
    const sent: number[] = [];

    await saves.save("video:1", 4, async (expectedRev) => {
      sent.push(expectedRev);
      return { rev: expectedRev + 1 };
    });

    expect(sent).toEqual([4]);
  });

  it("a refused save rejects, and the next save on the row still runs", async () => {
    const saves = createRowSaves();

    await expect(
      saves.save("video:1", 4, async () => {
        throw new Error("refused");
      })
    ).rejects.toThrow("refused");

    expect(await saves.save("video:1", 4, async () => ({ rev: 5 }))).toEqual({
      rev: 5,
    });
  });

  it("saves of different rows do not wait on each other", async () => {
    const saves = createRowSaves();
    const blocked = deferred();
    const sent: string[] = [];

    void saves.save("video:1", 0, () => blocked.promise);
    await saves.save("video:2", 0, async () => {
      sent.push("video:2");
      return { rev: 1 };
    });

    expect(sent).toEqual(["video:2"]);
    blocked.resolve(1);
  });
});
