const segmentOf = (part: string): string | null => {
  if (part === "_index" || part.startsWith("_")) return null;
  if (part === "$") return "*";
  const name = part.endsWith("_") ? part.slice(0, -1) : part;
  return name.startsWith("$") ? `:${name.slice(1)}` : name;
};

export const routePattern = (routeId: string): string => {
  if (!routeId.startsWith("routes/")) return "/";
  const segments = routeId
    .slice("routes/".length)
    .split(".")
    .flatMap((part) => segmentOf(part) ?? []);
  return `/${segments.join("/")}`;
};
