export type DiffPart = {
  readonly kind: "same" | "added" | "removed";
  readonly text: string;
};

const lcsTable = (a: readonly string[], b: readonly string[]) => {
  const w = b.length + 1;
  const L = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      L[i * w + j] =
        a[i] === b[j]
          ? (L[(i + 1) * w + j + 1] ?? 0) + 1
          : Math.max(L[(i + 1) * w + j] ?? 0, L[i * w + j + 1] ?? 0);
  return L;
};

export const wordDiff = (before: string, after: string): DiffPart[] => {
  const a = before.split(/(?<=\s)(?=\S)/).filter((t) => t !== "");
  const b = after.split(/(?<=\s)(?=\S)/).filter((t) => t !== "");
  if (a.length * b.length > 250_000) {
    return [
      { kind: "removed", text: before },
      { kind: "added", text: after },
    ];
  }
  const w = b.length + 1;
  const L = lcsTable(a, b);
  const out: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], t: string) => {
    const last = out[out.length - 1];
    if (last !== undefined && last.kind === kind)
      out[out.length - 1] = { kind, text: last.text + t };
    else out.push({ kind, text: t });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("same", a[i] ?? "");
      i++;
      j++;
    } else if ((L[(i + 1) * w + j] ?? 0) >= (L[i * w + j + 1] ?? 0))
      push("removed", a[i++] ?? "");
    else push("added", b[j++] ?? "");
  }
  while (i < a.length) push("removed", a[i++] ?? "");
  while (j < b.length) push("added", b[j++] ?? "");
  return out;
};
