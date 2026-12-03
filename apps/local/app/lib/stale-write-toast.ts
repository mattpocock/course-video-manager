import { toast } from "@/components/ui/toast";

export function toastStaleWrite(message: string): void {
  toast.error(message, {
    id: "stale-write",
    duration: Infinity,
    action: { label: "Reload", onClick: () => window.location.reload() },
  });
}
