import type { LearningGoalDependency } from "./types";

export function findPrerequisitePath(
  dependencies: readonly LearningGoalDependency[],
  fromId: string,
  toId: string
): string[] | null {
  const next = new Map<string, string[]>();
  for (const { prerequisiteId, dependentId } of dependencies) {
    const list = next.get(prerequisiteId) ?? [];
    list.push(dependentId);
    next.set(prerequisiteId, list);
  }
  const cameFrom = new Map<string, string | null>([[fromId, null]]);
  const queue = [fromId];
  for (
    let current = queue.shift();
    current !== undefined;
    current = queue.shift()
  ) {
    if (current === toId) return pathTo(cameFrom, toId);
    for (const neighbour of next.get(current) ?? []) {
      if (cameFrom.has(neighbour)) continue;
      cameFrom.set(neighbour, current);
      queue.push(neighbour);
    }
  }
  return null;
}

function pathTo(cameFrom: Map<string, string | null>, toId: string) {
  const path: string[] = [];
  let at: string | null | undefined = toId;
  while (at !== null && at !== undefined) {
    path.unshift(at);
    at = cameFrom.get(at);
  }
  return path;
}
