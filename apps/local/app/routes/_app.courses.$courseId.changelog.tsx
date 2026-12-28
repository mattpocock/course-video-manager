import { Button } from "@/components/ui/button";
import { useFocusRevalidate } from "@/hooks/use-focus-revalidate";
import { generateChangelog } from "@/services/changelog-service";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { makeAction, makeLoader } from "@/services/route-action.server";
import { mainHeadOf } from "@/services/main-head.server";
import { revertFromCommitList } from "@/services/publish-page-revert.server";
import { CommitHistoryPanel } from "@/features/publish/commit-history-panel";
import { toCommitHistory } from "@/features/publish/commit-history";
import { isCommit } from "@cvm/core/services/commit";
import { Effect } from "effect";
import { ArrowLeft } from "lucide-react";
import Markdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import { data, Link } from "react-router";
import type { Route } from "./+types/_app.courses.$courseId.changelog";

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const commitOps = yield* CommitOperationsService;

      const courseId = params.courseId ?? "";
      const [repo, commits, listed, mainHead] = yield* Effect.all(
        [
          courseOps.getCourseById(courseId),
          commitOps.getCommitsWithStructure(courseId),
          commitOps.getDraftAndCommits(courseId),
          mainHeadOf(courseId),
        ],
        { concurrency: "unbounded" }
      );
      const changelog = generateChangelog(commits);

      return {
        repo,
        changelog,
        commitHistory: toCommitHistory(listed.filter(isCommit), mainHead),
      };
    }),
});

export const action = makeAction({
  input: "formData",
  effect: ({ payload }) =>
    Effect.gen(function* () {
      const field = (name: string): unknown =>
        Reflect.get(Object(payload), name);
      const intent = field("intent");
      const commitId = field("commitId");
      const confirmed = field("confirmed");
      if (intent !== "revert") {
        return yield* Effect.die(data("Unknown intent", { status: 400 }));
      }
      return yield* revertFromCommitList({
        commitId: typeof commitId === "string" ? commitId : "",
        confirmed: confirmed === "yes",
      });
    }),
});

export default function Component(props: Route.ComponentProps) {
  const { repo, changelog, commitHistory } = props.loaderData;

  useFocusRevalidate({ enabled: true });

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-3xl mx-auto p-6">
        <div className="mb-6">
          <Link to={`/courses/${repo.id}`}>
            <Button variant="ghost" size="sm">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to {repo.name}
            </Button>
          </Link>
        </div>

        <CommitHistoryPanel courseId={repo.id} commits={commitHistory} />

        <div className="prose dark:prose-invert max-w-none">
          <Markdown rehypePlugins={[rehypeRaw]}>{changelog}</Markdown>
        </div>
      </div>
    </div>
  );
}
