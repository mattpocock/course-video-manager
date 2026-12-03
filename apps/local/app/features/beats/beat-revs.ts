export function createBeatRevs() {
  const steps = new Map<string, Map<number, number>>();

  const follow = (beatId: string, rev: number): number => {
    const chain = steps.get(beatId);
    let current = rev;
    for (
      let next = chain?.get(current);
      next !== undefined;
      next = chain?.get(current)
    ) {
      current = next;
    }
    return current;
  };

  const claim = (beat: { id: string; rev: number }): number => {
    const rev = follow(beat.id, beat.rev);
    const chain = steps.get(beat.id) ?? new Map<number, number>();
    chain.set(rev, rev + 1);
    steps.set(beat.id, chain);
    return rev;
  };

  const release = (beatId: string, sentRev: number): void => {
    steps.get(beatId)?.delete(sentRev);
  };

  return { claim, release };
}

export const beatRevs = createBeatRevs();
