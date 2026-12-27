import { useState } from "react";
import { Link, useFetcher } from "react-router";
import { ArrowLeft, GitBranch, Trash2, UserMinus } from "lucide-react";
import type {
  BranchesPage as BranchesPageData,
  ClosedBranchRow,
  OpenBranchRow,
} from "@cvm/core/services/branches-page";
import { toDate } from "@cvm/core/features/time/clock";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { withBranch } from "@/features/branch-bar/branch-param";
import type { BranchChangeRequest } from "@cvm/core/services/change-request-page";

export type BranchesIntent =
  | "create"
  | "delete"
  | "add-editor"
  | "remove-editor"
  | "update"
  | "open-change-request";

export type BranchesActionResult = { readonly error: string | null };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const dateOf = (at: Date) => toDate(at.valueOf()).toLocaleDateString();

function useBranchesFetcher() {
  const fetcher = useFetcher<BranchesActionResult>();
  const submit = (
    fields: { intent: BranchesIntent } & Record<string, string>
  ) => void fetcher.submit(fields, { method: "post" });
  return {
    fetcher,
    submit,
    busy: fetcher.state !== "idle",
    error: fetcher.data?.error ?? null,
  };
}

function CreateBranchForm() {
  const { fetcher, busy, error } = useBranchesFetcher();
  return (
    <fetcher.Form method="post" className="mb-8 flex items-end gap-3">
      <input type="hidden" name="intent" value="create" />
      <div className="flex flex-col gap-1">
        <Label htmlFor="branch-name">New Branch</Label>
        <Input
          id="branch-name"
          name="name"
          placeholder="rework-intro"
          autoComplete="off"
        />
      </div>
      <Button type="submit" disabled={busy}>
        <GitBranch className="mr-2 size-4" />
        Create Branch
      </Button>
      {error && <p className="pb-2 text-sm text-destructive">{error}</p>}
    </fetcher.Form>
  );
}

function Editors({ branch }: { branch: OpenBranchRow }) {
  const { fetcher, submit, busy, error } = useBranchesFetcher();
  return (
    <div className="flex flex-col gap-1">
      {branch.editors.length === 0 && !branch.canManageEditors && (
        <span className="text-muted-foreground">None</span>
      )}
      {branch.editors.map((editor) => (
        <span key={editor} className="inline-flex items-center gap-1">
          {editor}
          {branch.canManageEditors && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1"
              aria-label={`Remove ${editor} as a Branch Editor of ${branch.name}`}
              disabled={busy}
              onClick={() =>
                submit({
                  intent: "remove-editor",
                  name: branch.name,
                  person: editor,
                })
              }
            >
              <UserMinus className="size-3.5" />
            </Button>
          )}
        </span>
      ))}
      {branch.canManageEditors && (
        <fetcher.Form
          key={branch.editors.join(",")}
          method="post"
          className="flex items-center gap-1"
        >
          <input type="hidden" name="intent" value="add-editor" />
          <input type="hidden" name="name" value={branch.name} />
          <Input
            name="person"
            className="h-7 w-28 text-xs"
            placeholder="user name"
            aria-label={`Branch Editor to add to ${branch.name}`}
          />
          <Button type="submit" size="sm" variant="outline" disabled={busy}>
            Add Editor
          </Button>
        </fetcher.Form>
      )}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}

function DeleteBranch({ branch }: { branch: OpenBranchRow }) {
  const [open, setOpen] = useState(false);
  const { submit, busy, error } = useBranchesFetcher();
  const unnamed = branch.uncommittedChanges - branch.uncommitted.length;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive"
        onClick={() => setOpen(true)}
      >
        <Trash2 className="mr-1 size-4" />
        Delete
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Branch "{branch.name}"?</DialogTitle>
            <DialogDescription>
              {branch.uncommittedChanges === 0
                ? "It has no uncommitted changes. Its Commits stay in its history."
                : `Its ${plural(branch.uncommittedChanges, "uncommitted change")} will be lost. Its Commits stay in its history.`}
            </DialogDescription>
          </DialogHeader>
          {branch.uncommitted.length > 0 && (
            <ul
              aria-label="Uncommitted changes that will be lost"
              className="max-h-48 list-disc overflow-y-auto pl-5 text-sm"
            >
              {branch.uncommitted.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
              {unnamed > 0 && <li>and {plural(unnamed, "more change")}</li>}
            </ul>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => submit({ intent: "delete", name: branch.name })}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function UpdateFromMain({ branch }: { branch: OpenBranchRow }) {
  const { submit, busy, error } = useBranchesFetcher();
  return (
    <span className="inline-flex flex-col items-end">
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => submit({ intent: "update", name: branch.name })}
      >
        Update from main
      </Button>
      {error && (
        <span className="max-w-64 text-xs text-destructive">{error}</span>
      )}
    </span>
  );
}

const changeRequestUrl = (courseId: string, cr: BranchChangeRequest) =>
  `/courses/${encodeURIComponent(courseId)}/change-requests/${encodeURIComponent(cr.id)}`;

function ChangeRequestLink({
  courseId,
  changeRequest,
}: {
  courseId: string;
  changeRequest: BranchChangeRequest;
}) {
  return (
    <Link
      to={changeRequestUrl(courseId, changeRequest)}
      className="text-foreground hover:underline"
    >
      {changeRequest.title}
    </Link>
  );
}

function OpenChangeRequest({ branch }: { branch: OpenBranchRow }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const { submit, busy, error } = useBranchesFetcher();
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Open Change Request
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open a Change Request for "{branch.name}"</DialogTitle>
            <DialogDescription>
              It asks for the Branch's {plural(branch.commitsAhead, "Commit")}{" "}
              to land on main. Anyone with Can Merge merges it.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cr-title-${branch.name}`}>Title</Label>
              <Input
                id={`cr-title-${branch.name}`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cr-description-${branch.name}`}>
                Description
              </Label>
              <textarea
                id={`cr-description-${branch.name}`}
                className="min-h-20 rounded-md border bg-transparent px-3 py-2 text-sm"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                submit({
                  intent: "open-change-request",
                  name: branch.name,
                  title,
                  description,
                })
              }
            >
              Open
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function OpenBranch({
  courseId,
  branch,
}: {
  courseId: string;
  branch: OpenBranchRow;
}) {
  return (
    <tr className="border-t align-top" aria-label={`Branch ${branch.name}`}>
      <td className="py-2 pr-4">
        <Link
          to={withBranch(
            `/courses/${encodeURIComponent(courseId)}`,
            branch.name
          )}
          className="inline-flex items-center gap-1 font-medium hover:underline"
        >
          <GitBranch className="size-3.5" aria-hidden />
          {branch.name}
        </Link>
        <div className="text-xs text-muted-foreground">
          created {dateOf(branch.createdAt)} ·{" "}
          <Link
            to={withBranch(
              `/courses/${encodeURIComponent(courseId)}/conflicts`,
              branch.name
            )}
            className="hover:underline"
          >
            Conflicts
          </Link>
        </div>
      </td>
      <td className="py-2 pr-4">{branch.owner ?? "nobody"}</td>
      <td className="py-2 pr-4">
        <Editors branch={branch} />
      </td>
      <td className="py-2 pr-4" aria-label="Uncommitted changes">
        {plural(branch.uncommittedChanges, "uncommitted change")}
      </td>
      <td className="py-2 pr-4" aria-label="Commits ahead of main">
        {plural(branch.commitsAhead, "Commit")} ahead
      </td>
      <td className="py-2 pr-4" aria-label="main">
        {branch.mainMoved ? (
          <span className="text-amber-600 dark:text-amber-400">
            main has moved
          </span>
        ) : (
          <span className="text-muted-foreground">up to date</span>
        )}
      </td>
      <td
        className="py-2 pr-4 text-muted-foreground"
        aria-label="Change Request"
      >
        {branch.changeRequest !== null ? (
          <ChangeRequestLink
            courseId={courseId}
            changeRequest={branch.changeRequest}
          />
        ) : branch.commitsAhead > 0 ? (
          <OpenChangeRequest branch={branch} />
        ) : (
          "none"
        )}
      </td>
      <td className="py-2 text-right">
        <span className="inline-flex items-start gap-1">
          {branch.canEdit && branch.mainMoved && (
            <UpdateFromMain branch={branch} />
          )}
          {branch.canDelete && <DeleteBranch branch={branch} />}
        </span>
      </td>
    </tr>
  );
}

function ClosedBranch({
  courseId,
  branch,
}: {
  courseId: string;
  branch: ClosedBranchRow;
}) {
  return (
    <tr
      className="border-t text-muted-foreground"
      aria-label={`Closed Branch ${branch.name}`}
    >
      <td className="py-2 pr-4 font-medium text-foreground">{branch.name}</td>
      <td className="py-2 pr-4">{branch.owner ?? "nobody"}</td>
      <td className="py-2 pr-4">{branch.state}</td>
      <td className="py-2 pr-4">{branch.closedBy ?? "unknown"}</td>
      <td className="py-2 pr-4">{dateOf(branch.closedAt)}</td>
      <td className="py-2 pr-4" aria-label="Change Request">
        {branch.changeRequest === null ? (
          "none"
        ) : (
          <ChangeRequestLink
            courseId={courseId}
            changeRequest={branch.changeRequest}
          />
        )}
      </td>
      <td className="py-2 pr-4 font-mono text-xs" aria-label="Merge Commit">
        {branch.changeRequest?.mergeCommit ?? ""}
      </td>
    </tr>
  );
}

export function BranchesPage({ page }: { page: BranchesPageData }) {
  const { course, open, closed } = page;
  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="max-w-6xl p-8">
        <Link to={`/courses/${encodeURIComponent(course.id)}`}>
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 size-4" />
            Back to {course.name}
          </Button>
        </Link>
        <h1 className="mb-2 flex items-center gap-2 text-2xl font-bold">
          <GitBranch className="size-6" />
          Branches
        </h1>
        <p className="mb-6 text-sm text-muted-foreground">
          Each Branch is a full copy of the Course with its own Draft. Every
          Member sees every Branch; only its owner, its Branch Editors and
          Admins edit it, and only its owner and Admins delete it.
        </p>
        {page.canCreate && <CreateBranchForm key={open.length} />}
        <h2 className="mb-2 text-lg font-semibold">Open</h2>
        {open.length === 0 ? (
          <p className="mb-8 text-muted-foreground">No open Branches.</p>
        ) : (
          <table className="mb-8 w-full text-left text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th className="pb-2 pr-4">Branch</th>
                <th className="pb-2 pr-4">Owner</th>
                <th className="pb-2 pr-4">Editors</th>
                <th className="pb-2 pr-4">Uncommitted</th>
                <th className="pb-2 pr-4">Ahead of main</th>
                <th className="pb-2 pr-4">main</th>
                <th className="pb-2 pr-4">Change Request</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {open.map((branch) => (
                <OpenBranch
                  key={branch.name}
                  courseId={course.id}
                  branch={branch}
                />
              ))}
            </tbody>
          </table>
        )}
        <h2 className="mb-2 text-lg font-semibold">Closed</h2>
        {closed.length === 0 ? (
          <p className="text-muted-foreground">No closed Branches.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th className="pb-2 pr-4">Branch</th>
                <th className="pb-2 pr-4">Owner</th>
                <th className="pb-2 pr-4">State</th>
                <th className="pb-2 pr-4">Closed by</th>
                <th className="pb-2 pr-4">Closed</th>
                <th className="pb-2 pr-4">Change Request</th>
                <th className="pb-2 pr-4">Merge Commit</th>
              </tr>
            </thead>
            <tbody>
              {closed.map((branch, i) => (
                <ClosedBranch
                  key={`${branch.name}-${i}`}
                  courseId={course.id}
                  branch={branch}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
