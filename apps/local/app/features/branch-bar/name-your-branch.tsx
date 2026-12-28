import { useState } from "react";
import { Schema } from "effect";
import { useNavigate } from "react-router";
import { GitBranch, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { postAction } from "@/lib/post-action";
import { withBranch } from "./branch-param";

const NamedBranch = Schema.Struct({
  courseId: Schema.String,
  branch: Schema.String,
  videoId: Schema.NullOr(Schema.String),
});
export type NamedBranch = typeof NamedBranch.Type;

export const namedBranchHref = (named: NamedBranch): string =>
  named.videoId === null
    ? withBranch(`/courses/${encodeURIComponent(named.courseId)}`, named.branch)
    : `/videos/${encodeURIComponent(named.videoId)}/edit`;

export type NameYourBranchOn =
  | { readonly kind: "video"; readonly videoId: string }
  | { readonly kind: "course"; readonly courseId: string };

const nameBranchUrl = (on: NameYourBranchOn): string =>
  on.kind === "video"
    ? `/api/videos/${encodeURIComponent(on.videoId)}/name-branch`
    : `/api/courses/${encodeURIComponent(on.courseId)}/name-branch`;

const COPY = {
  video: {
    title: "main is read-only: name a Branch to film or edit this Video",
    description:
      "main is read-only. Your Branch starts from main and opens this Video on it, ready to film.",
  },
  course: {
    title: "main is read-only: name a Branch to edit this Course",
    description:
      "main is read-only. Your Branch starts from main and opens this Course on it, ready to edit.",
  },
} as const;

export function NameYourBranch(props: { on: NameYourBranchOn }) {
  const copy = COPY[props.on.kind];
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setRefusal(null);
  };

  const submit = async (form: FormData) => {
    setPending(true);
    setRefusal(null);
    try {
      const named = Schema.decodeUnknownSync(NamedBranch)(
        await postAction(nameBranchUrl(props.on), form)
      );
      setOpen(false);
      await navigate(namedBranchHref(named));
    } catch (error) {
      setRefusal(
        (error instanceof Error && error.message) ||
          "The Branch was not created."
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={copy.title}
        className="flex items-center gap-1.5 rounded bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
      >
        <GitBranch className="size-3.5" aria-hidden />
        Name your Branch
      </button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Name your Branch</DialogTitle>
            <DialogDescription>{copy.description}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(new FormData(e.currentTarget));
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="branch-name">Branch name</Label>
              <Input
                id="branch-name"
                name="name"
                placeholder="rework-intro"
                autoFocus
                required
              />
              {refusal && (
                <p role="alert" className="text-sm text-red-500">
                  {refusal}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  "Create Branch"
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
