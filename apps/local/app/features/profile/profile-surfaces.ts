import type { Profile } from "@/packages/env/profile";

export type SidebarEntry =
  | "search"
  | "courses"
  | "diagrams"
  | "shorts"
  | "streaming"
  | "videos"
  | "av-calibration"
  | "imported-footage"
  | "storage"
  | "agents"
  | "account"
  | "footage-stats"
  | "feedback";

const PLANNING_SURFACES: readonly {
  entry: SidebarEntry;
  routes: readonly string[];
}[] = [
  { entry: "search", routes: ["/api/global-search"] },
  {
    entry: "courses",
    routes: [
      "/",
      "/courses/:id",
      "/courses/:id/sections/:id",
      "/courses/:id/planning",
      "/courses/:id/archived-lessons",
      "/courses/:id/members",
      "/courses/:id/branches",
      "/courses/:id/changelog",
      "/archived-courses",
      "/api/course-editor",
      "/api/active-time",
      "/api/courses/add-course",
      "/api/courses/:id/rename-course",
      "/api/courses/:id/update-memory",
      "/api/courses/:id/archive",
      "/api/courses/:id/planning-goals",
      "/api/courses/:id/planning-dependencies",
      "/api/courses/:id/planning-diagram",
      "/api/courses/:id/planning-import",
      "/api/courses/:id/branch-bar",
      "/api/lessons/:id/unarchive",
      "/api/videos/delete",
      "/api/videos/:id/script",
    ],
  },
  { entry: "agents", routes: ["/agents"] },
  {
    entry: "account",
    routes: [
      "/account",
      "/sign-in",
      "/sign-out",
      "/login-links/:secret",
      "/login-requests/:code",
    ],
  },
];

const PLANNING_ENTRIES: ReadonlySet<SidebarEntry> = new Set(
  PLANNING_SURFACES.map((surface) => surface.entry)
);

const PLANNING_ROUTES: readonly (readonly string[])[] =
  PLANNING_SURFACES.flatMap((surface) => surface.routes).map(segments);

function segments(pathname: string): readonly string[] {
  return pathname.split("/").filter((segment) => segment !== "");
}

const pagePath = (pathname: string): string => {
  if (pathname === "/_root.data") return "/";
  return pathname.endsWith(".data") ? pathname.slice(0, -5) : pathname;
};

const matches = (pattern: readonly string[], path: readonly string[]) =>
  pattern.length === path.length &&
  pattern.every((segment, i) => segment.startsWith(":") || segment === path[i]);

export const routeAllowed = (profile: Profile, pathname: string): boolean => {
  switch (profile) {
    case "full":
      return true;
    case "planning": {
      const path = segments(pagePath(pathname));
      return PLANNING_ROUTES.some((pattern) => matches(pattern, path));
    }
  }
};

export const surfaceShown = (
  profile: Profile,
  entry: SidebarEntry
): boolean => {
  switch (profile) {
    case "full":
      return true;
    case "planning":
      return PLANNING_ENTRIES.has(entry);
  }
};

export const PLANNING_404_TITLE = "Not available on the planning profile";

export const planningNotFoundMessage = (pathname: string): string =>
  `${PLANNING_404_TITLE}: ${pathname}. This machine (CVM_PROFILE=planning) runs Courses, Learning Goals, the Planning Diagram, Agents and sign-in only.`;
