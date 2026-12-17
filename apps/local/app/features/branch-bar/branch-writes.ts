const EVENT = "cvm:branch-write";
const CHANNEL = "cvm-branch-writes";

const channel = (): BroadcastChannel | null =>
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel(CHANNEL);

export function announceBranchWrite(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(EVENT));
  const out = channel();
  out?.postMessage("write");
  out?.close();
}

export function onBranchWrite(heard: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EVENT, heard);
  const inbox = channel();
  inbox?.addEventListener("message", heard);
  return () => {
    window.removeEventListener(EVENT, heard);
    inbox?.close();
  };
}
