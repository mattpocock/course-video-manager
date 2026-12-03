import { useCallback, useLayoutEffect, useRef } from "react";

export function useFirstRev(rev: number | undefined): () => number {
  const first = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (first.current === null && rev !== undefined) first.current = rev;
  }, [rev]);
  return useCallback(() => {
    const loaded = first.current ?? rev;
    if (loaded === undefined) throw new Error("Saved before it loaded");
    return loaded;
  }, [rev]);
}
