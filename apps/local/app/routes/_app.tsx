import { AppSidebar } from "@/components/app-sidebar";
import { RemountCommand } from "@/components/remount-command";
import { GlobalUploadProgress } from "@/features/upload-manager/global-upload-progress";
import { UploadProvider } from "@/features/upload-manager/upload-context";
import { LiveStreamProvider } from "@/features/streaming/live-stream-context";
import { LiveIndicator } from "@/features/streaming/live-indicator";
import { GlobalSearchProvider } from "@/features/global-search/global-search";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { makeLoader } from "@/services/route-action.server";
import { onlyRootFilterChanged } from "@/features/storage/root-filter";
import { onlySearchChanged } from "@/features/list-search/list-search";
import { onlyPlayerChanged } from "@/features/imported-footage/player-url";
import { offlineStorageRoots } from "@/services/storage-root-availability.server";
import {
  createInitialOfflineRootsBannerState,
  offlineRootsBannerReducer,
  offlineRootsShown,
} from "@/features/storage/offline-roots-banner-reducer";
import { Button } from "@/components/ui/button";
import { XIcon } from "lucide-react";
import { useEffect, useReducer } from "react";
import { getFootageStats } from "@cvm/core/services/db-footage-stats.server";
import { serverProfile } from "@/features/profile/profile-route-middleware.server";
import { surfaceShown } from "@/features/profile/profile-surfaces";
import { PlanningProfileIndicator } from "@/features/profile/planning-profile-indicator";
import { Effect } from "effect";
import {
  Outlet,
  useLoaderData,
  useMatches,
  type ShouldRevalidateFunction,
} from "react-router";

export const loader = makeLoader({
  effect: () =>
    Effect.gen(function* () {
      const db = yield* DrizzleService;
      const courseOps = yield* CourseOperationsService;
      const profile = serverProfile;
      // The two reads run side by side, so the stats add only what they take
      // beyond the Courses query (a few ms; see db-footage-stats.server.ts).
      const [topCourses, footageStats, offlineRoots] = yield* Effect.all(
        [
          courseOps.getTopActiveCourses(3),
          // Days start at midnight where the app runs: the author's machine.
          !surfaceShown(profile, "footage-stats")
            ? Effect.succeed(null)
            : getFootageStats(db, {
                now: new Date(),
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              }).pipe(
                // A sidebar extra must not take every page down with it.
                Effect.catchTag("UnknownDBServiceError", (error) =>
                  Effect.logWarning("Footage stats failed", error.cause).pipe(
                    Effect.as(null)
                  )
                )
              ),
          // Cached and cheap: an unplugged drive shows as one banner on
          // every page, not as a page that fails.
          offlineStorageRoots,
        ],
        { concurrency: "unbounded" }
      );
      return {
        topCourses: topCourses.map((c) => ({ id: c.id, name: c.name })),
        footageStats,
        offlineRoots,
        profile,
      };
    }),
});

/**
 * Also reload on every move to a new page, not only after a form submit, so
 * the sidebar's footage stats pick up a take recorded on the page just left.
 * It runs alongside the new page's own loader. Toggling the Storage Root
 * filter (#2431) or typing in a list's search box (#2512) only filters what
 * the page already has: no reload. Nor does the Imported Footage page's
 * search (#2537), a GET form that only changes `q` and runs that page's own
 * loader, or picking a hit to play there.
 */
export const shouldRevalidate: ShouldRevalidateFunction = ({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}) =>
  (formMethod === undefined || formMethod.toUpperCase() === "GET") &&
  (onlyRootFilterChanged(currentUrl, nextUrl) ||
    onlySearchChanged(currentUrl, nextUrl) ||
    onlyPlayerChanged(currentUrl, nextUrl))
    ? false
    : defaultShouldRevalidate || currentUrl.pathname !== nextUrl.pathname;

/**
 * One line per Offline Storage Root, naming the drive and what to do, with
 * the command that remounts it ready to copy. Its X hides it until the page
 * reloads or another Storage Root goes offline (#2558).
 */
function OfflineStorageRootsBanner() {
  const { offlineRoots } = useLoaderData<typeof loader>();
  const [state, dispatch] = useReducer(
    offlineRootsBannerReducer,
    undefined,
    createInitialOfflineRootsBannerState
  );
  const rootsKey = offlineRoots.map(({ root }) => root).join("\n");
  // Bridges the layout loader's word on which Storage Roots are offline.
  useEffect(() => {
    dispatch({
      type: "offline-roots-heard",
      roots: rootsKey === "" ? [] : rootsKey.split("\n"),
    });
  }, [rootsKey]);
  const shown = offlineRootsShown(state, offlineRoots);
  if (shown.length === 0) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 border-b border-amber-500/40 bg-amber-500/20 px-4 py-2 text-sm text-amber-600"
    >
      <div className="flex-1 min-w-0">
        {shown.map(({ root, message, remountCommand }) => (
          <div key={root} className="space-y-1 py-0.5">
            <p>{message}</p>
            {remountCommand !== null && (
              <RemountCommand command={remountCommand} />
            )}
          </div>
        ))}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-amber-600 hover:bg-amber-500/20"
        aria-label="Dismiss the Offline Storage Roots warning"
        onClick={() =>
          dispatch({
            type: "banner-dismissed",
            roots: shown.map(({ root }) => root),
          })
        }
      >
        <XIcon className="size-4" />
      </Button>
    </div>
  );
}

export default function AppLayout() {
  const { profile } = useLoaderData<typeof loader>();
  const matches = useMatches();
  const isFullscreen = matches.some(
    (m) => (m.handle as { fullscreen?: boolean } | undefined)?.fullscreen
  );

  // The Job stream (`/api/jobs/events`) opens here, not in the root: the
  // teleprompter and Diagram Playground windows show no uploads, and each
  // long-lived stream holds one of the browser's six connections to the
  // app, which every CVM window shares.
  //
  // The Live Stream surface lives here too, so the picked Broadcast (and the
  // Live Stream) outlive the Streaming tab.
  //
  // So does Global Search (Ctrl/Cmd+K): every page under this layout has it,
  // and the Diagram Playground, which keeps that key for its own Command
  // Palette, does not.
  return (
    <UploadProvider>
      <LiveStreamProvider>
        <GlobalSearchProvider>
          {profile === "planning" ? (
            <PlanningProfileIndicator />
          ) : (
            <GlobalUploadProgress />
          )}
          <div className="flex min-h-screen">
            <AppSidebar variant={isFullscreen ? "floating" : "rail"} />
            <div className="flex-1 min-w-0 flex flex-col">
              <LiveIndicator />
              <OfflineStorageRootsBanner />
              <Outlet />
            </div>
          </div>
        </GlobalSearchProvider>
      </LiveStreamProvider>
    </UploadProvider>
  );
}
