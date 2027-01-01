export function FreeVideoBadge({ free }: { free: boolean }) {
  if (!free) return null;
  return (
    <span className="inline-flex items-center rounded-sm bg-emerald-500/15 px-1 text-[10px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
      Free
    </span>
  );
}
