export const now = (): Date => new Date();

export const nowMs = (): number => Date.now();

export const toDate = (value: string | number): Date => new Date(value);

export const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export const after = (ms: number, run: () => void): (() => void) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

export const every = (ms: number, run: () => void): (() => void) => {
  const id = setInterval(run, ms);
  return () => clearInterval(id);
};
