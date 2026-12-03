export type RowKey =
  `${"section" | "lesson" | "video" | "pitch" | "deliverable"}:${string}`;

export type SendWithRev<T extends { rev: number }> = (
  expectedRev: number
) => Promise<T>;

export function createRowSaves() {
  const queues = new Map<RowKey, Promise<unknown>>();
  const landed = new Map<RowKey, Map<number, number>>();

  const currentFrom = (key: RowKey, baseRev: number): number => {
    const steps = landed.get(key);
    let rev = baseRev;
    for (
      let next = steps?.get(rev);
      next !== undefined;
      next = steps?.get(rev)
    ) {
      rev = next;
    }
    return rev;
  };

  const record = (key: RowKey, from: number, to: number) => {
    const steps = landed.get(key) ?? new Map<number, number>();
    steps.set(from, to);
    landed.set(key, steps);
  };

  const save = <T extends { rev: number }>(
    key: RowKey,
    baseRev: number,
    send: SendWithRev<T>
  ): Promise<T> => {
    const run = async () => {
      const expectedRev = currentFrom(key, baseRev);
      const answer = await send(expectedRev);
      record(key, expectedRev, answer.rev);
      return answer;
    };
    const queued = (queues.get(key) ?? Promise.resolve()).then(run, run);
    queues.set(
      key,
      queued.catch(() => undefined)
    );
    return queued;
  };

  return { save };
}

export const rowSaves = createRowSaves();
