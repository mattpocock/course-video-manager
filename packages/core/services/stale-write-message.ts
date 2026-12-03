export const staleWriteMessage = (name: string): string =>
  `This ${name} changed elsewhere. Reload to see the latest.`;

export const isStaleWriteMessage = (message: string): boolean =>
  /^This [A-Z][A-Za-z ]* changed elsewhere\. Reload to see the latest\.$/.test(
    message
  );
