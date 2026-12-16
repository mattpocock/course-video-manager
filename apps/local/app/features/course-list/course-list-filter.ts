export type CourseListFilter = "active" | "archived";

const PARAM = "show";

export const courseListFilterOf = (
  params: URLSearchParams
): CourseListFilter =>
  params.get(PARAM) === "archived" ? "archived" : "active";

export const courseListHref = (filter: CourseListFilter): string =>
  filter === "archived" ? `/?${PARAM}=archived` : "/";
