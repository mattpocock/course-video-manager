export const log = {
  info: (...values: readonly unknown[]): void => console.log(...values),
  warn: (...values: readonly unknown[]): void => console.warn(...values),
  error: (...values: readonly unknown[]): void => console.error(...values),
};
