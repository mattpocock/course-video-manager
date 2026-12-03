import { toast, toastError } from "@/components/ui/toast";
import { StaleWriteRefused } from "./post-row-save";

export function toastStaleWrite(message: string): void {
  toast.error(message, {
    id: "stale-write",
    duration: Infinity,
    action: { label: "Reload", onClick: () => window.location.reload() },
  });
}

export function toastIfStaleThenRethrow(error: unknown): never {
  if (error instanceof StaleWriteRefused) toastStaleWrite(error.message);
  throw error;
}

export const toastSaveFailed =
  (fallback: string) =>
  (error: unknown): void => {
    if (error instanceof StaleWriteRefused) toastStaleWrite(error.message);
    else toastError(error, fallback);
  };
