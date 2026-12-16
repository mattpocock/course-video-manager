import { Button } from "@/components/ui/button";
import { toastOnReject } from "@/components/ui/toast";
import {
  courseListFilterOf,
  courseListHref,
  type CourseListFilter,
} from "@/features/course-list/course-list-filter";
import { cn } from "@/lib/utils";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { makeLoader } from "@/services/route-action.server";
import { Effect } from "effect";
import { ArchiveRestore, FolderGit2 } from "lucide-react";
import { Link, useFetcher, useSearchParams } from "react-router";
import type { Route } from "./+types/_app._index";

export const meta: Route.MetaFunction = () => {
  return [{ title: "CVM - Courses" }];
};

export const loader = makeLoader({
  effect: () =>
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const [courses, archivedCourses] = yield* Effect.all(
        [courseOps.getCourses(), courseOps.getArchivedCourses()],
        { concurrency: "unbounded" }
      );
      return {
        courses: courses.map((c) => ({ id: c.id, name: c.name })),
        archivedCourses: archivedCourses.map((c) => ({
          id: c.id,
          name: c.name,
        })),
      };
    }),
});

const FILTERS: readonly { filter: CourseListFilter; label: string }[] = [
  { filter: "active", label: "Active" },
  { filter: "archived", label: "Archived" },
];

/** The home page: every Course, active or archived. */
export default function Courses(props: Route.ComponentProps) {
  const [searchParams] = useSearchParams();
  const filter = courseListFilterOf(searchParams);
  const courses =
    filter === "archived"
      ? props.loaderData.archivedCourses
      : props.loaderData.courses;

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="p-8 max-w-3xl">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-3xl font-bold">Courses</h1>
          <div className="flex gap-1 rounded-lg border p-1">
            {FILTERS.map((f) => (
              <Button
                key={f.filter}
                asChild
                size="sm"
                variant={f.filter === filter ? "secondary" : "ghost"}
              >
                <Link to={courseListHref(f.filter)} preventScrollReset>
                  {f.label}
                </Link>
              </Button>
            ))}
          </div>
        </div>

        {courses.length === 0 ? (
          <p className="text-muted-foreground">
            {filter === "archived" ? "No archived courses." : "No courses."}
          </p>
        ) : (
          <div className="space-y-2">
            {courses.map((course) => (
              <CourseRow
                key={course.id}
                course={course}
                archived={filter === "archived"}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CourseRow({
  course,
  archived,
}: {
  course: { id: string; name: string };
  archived: boolean;
}) {
  const unarchiveFetcher = useFetcher();
  return (
    <div className="flex items-center justify-between border rounded-lg hover:bg-muted/50 transition-colors">
      <Link
        to={`/courses/${course.id}`}
        className={cn(
          "flex flex-1 items-center gap-3 px-4 py-3 font-medium min-w-0",
          archived && "text-muted-foreground"
        )}
      >
        <FolderGit2 className="w-4 h-4 flex-shrink-0" />
        <span className="truncate">{course.name}</span>
      </Link>
      {archived && (
        <Button
          variant="outline"
          size="sm"
          className="mr-3"
          onClick={() => {
            toastOnReject(
              unarchiveFetcher.submit(
                { archived: "false" },
                {
                  method: "post",
                  action: `/api/courses/${course.id}/archive`,
                }
              ),
              "Failed to unarchive the course"
            );
          }}
          disabled={unarchiveFetcher.state !== "idle"}
        >
          <ArchiveRestore className="w-4 h-4 mr-2" />
          Unarchive
        </Button>
      )}
    </div>
  );
}
