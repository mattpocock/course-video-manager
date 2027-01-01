import { Option, Schema } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";
import { useFetchers, useNavigation } from "react-router";
import type { BranchBar, VideoBranchBar } from "@cvm/core/services/branch-bar";
import { httpRequest } from "@/packages/http";
import { every } from "@/packages/clock";
import { branchBarUrl, type BranchBarAddress } from "./branch-href";
import { announceBranchWrite, onBranchWrite } from "./branch-writes";

const Option_ = Schema.Struct({
  param: Schema.NullOr(Schema.String),
  label: Schema.String,
  current: Schema.Boolean,
  videoId: Schema.optional(Schema.NullOr(Schema.String)),
});

const BarSchema = Schema.Struct({
  courseId: Schema.String,
  courseName: Schema.String,
  param: Schema.NullOr(Schema.String),
  branch: Schema.String,
  readOnly: Schema.Boolean,
  head: Schema.NullOr(
    Schema.Struct({ shortId: Schema.String, summary: Schema.String })
  ),
  uncommittedChanges: Schema.NullOr(Schema.Number),
  commitsAhead: Schema.NullOr(Schema.Number),
  canRename: Schema.Boolean,
  uncommitted: Schema.Array(Schema.String),
  unresolvedConflicts: Schema.NullOr(Schema.Number),
  canCommit: Schema.Boolean,
  changeRequest: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      state: Schema.Literal("open", "merged", "closed"),
    })
  ),
  options: Schema.Array(Option_),
});

const decodeBar = Schema.decodeUnknownOption(Schema.NullOr(BarSchema));

const POLL_MS = 30_000;

const isWrite = (method: string | undefined) =>
  method !== undefined && method.toUpperCase() !== "GET";

function useSubmitting(): boolean {
  const fetchers = useFetchers();
  const navigation = useNavigation();
  return (
    fetchers.some((f) => f.state !== "idle" && isWrite(f.formMethod)) ||
    (navigation.state !== "idle" && isWrite(navigation.formMethod))
  );
}

export function useBranchBar(
  address: BranchBarAddress
): BranchBar | VideoBranchBar | null | undefined {
  const url = branchBarUrl(address);
  const [bar, setBar] = useState<BranchBar | VideoBranchBar | null>();
  const latest = useRef(url);
  latest.current = url;

  const read = useCallback(async () => {
    try {
      const response = await httpRequest(url);
      if (!response.ok) return;
      const decoded = decodeBar(await response.json());
      if (latest.current === url && Option.isSome(decoded)) {
        setBar(decoded.value);
      }
    } catch {}
  }, [url]);

  useEffect(() => {
    setBar(undefined);
    void read();
  }, [read]);

  useEffect(() => onBranchWrite(() => void read()), [read]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void read();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const stop = every(POLL_MS, onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      stop();
    };
  }, [read]);

  const submitting = useSubmitting();
  const wasSubmitting = useRef(false);
  useEffect(() => {
    if (wasSubmitting.current && !submitting) announceBranchWrite();
    wasSubmitting.current = submitting;
  }, [submitting]);

  return bar;
}
