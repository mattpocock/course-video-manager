import { Hono } from "hono";
import { authenticate } from "./auth.js";
import { agentRoutes } from "./routes/agent.js";
import { agentSessionRoutes } from "./routes/agent-session.js";
import { chapterRoutes } from "./routes/chapter.js";
import { clipMockupCommentRoutes } from "./routes/clip-mockup-comment.js";
import { clipMockupRoutes } from "./routes/clip-mockup.js";
import { clipRoutes } from "./routes/clip.js";
import { commitRoutes } from "./routes/commit.js";
import { courseRoutes } from "./routes/course.js";
import { courseMemberRoutes } from "./routes/course-member.js";
import { deliverableRoutes } from "./routes/deliverable.js";
import { diagramComponentRoutes } from "./routes/diagram-component.js";
import { diagramRoutes } from "./routes/diagram.js";
import { learningGoalRoutes } from "./routes/learning-goal.js";
import {
  loginLinkRoutes,
  loginRequestRoutes,
  loginRoutes,
} from "./routes/login.js";
import { lessonRoutes } from "./routes/lesson.js";
import { overlayRoutes } from "./routes/overlay.js";
import { pitchRoutes } from "./routes/pitch.js";
import { searchRoutes } from "./routes/search.js";
import { sectionRoutes } from "./routes/section.js";
import { shortRoutes } from "./routes/short.js";
import { userRoutes } from "./routes/user.js";
import { editLogRoutes } from "./routes/edit-log.js";
import { videoRoutes } from "./routes/video.js";
import { remoteRuntime, type RemoteRuntime } from "./runtime.js";
import { requireSchemaVersion } from "./version.js";

/**
 * The deployed RPC API.
 *
 * ONE ENDPOINT PER CLI VERB, grouped by domain noun. There is deliberately no
 * resource modelling here: the API's job is to be the CLI's transport, so
 * adding a command is one endpoint and no design discussion.
 *
 * Each noun is a sub-app in `./routes`, MOUNTED rather than registered one
 * statement at a time, because mounting is what carries the routes' types out
 * through `RemoteApp` — the CLI's client is derived from that type, so a
 * client/server mismatch is a compile error rather than a 404 on a box nobody
 * is watching.
 *
 * `createApp` takes the runtime as an argument so the CLI test harness can hand
 * it a PGlite-backed one and call `app.fetch` with no server and no port.
 */
export const createApp = (runtime: RemoteRuntime) =>
  new Hono()
    // Unauthenticated on purpose: it answers nothing about the domain, and a
    // weekly ping is what stops Vercel archiving the function.
    .get("/health", (c) => c.json({ ok: true as const }))
    .use("/login-request/*", requireSchemaVersion())
    .route("/login-request", loginRequestRoutes(runtime))
    .use("/login-link/*", requireSchemaVersion())
    .route("/login-link", loginLinkRoutes(runtime))
    // Registered BEFORE the groups so they cover every one of them, including
    // any added later — which is what the wildcard is for.
    //
    // Authentication comes FIRST: a caller that cannot prove who it is learns
    // nothing at all, not even which schema this app is on.
    .use("/rpc/*", authenticate(runtime))
    .use("/rpc/*", requireSchemaVersion())
    .route("/rpc/user", userRoutes(runtime))
    .route("/rpc/login", loginRoutes(runtime))
    .route("/rpc/agent", agentRoutes(runtime))
    .route("/rpc/edit-log", editLogRoutes(runtime))
    .route("/rpc/search", searchRoutes(runtime))
    .route("/rpc/course", courseRoutes(runtime))
    .route("/rpc/course-member", courseMemberRoutes(runtime))
    .route("/rpc/commit", commitRoutes(runtime))
    .route("/rpc/section", sectionRoutes(runtime))
    .route("/rpc/learning-goal", learningGoalRoutes(runtime))
    .route("/rpc/lesson", lessonRoutes(runtime))
    .route("/rpc/video", videoRoutes(runtime))
    .route("/rpc/agent-session", agentSessionRoutes(runtime))
    .route("/rpc/clip", clipRoutes(runtime))
    .route("/rpc/clip-mockup", clipMockupRoutes(runtime))
    .route("/rpc/clip-mockup-comment", clipMockupCommentRoutes(runtime))
    .route("/rpc/chapter", chapterRoutes(runtime))
    .route("/rpc/overlay", overlayRoutes(runtime))
    .route("/rpc/pitch", pitchRoutes(runtime))
    .route("/rpc/deliverable", deliverableRoutes(runtime))
    .route("/rpc/short", shortRoutes(runtime))
    .route("/rpc/diagram", diagramRoutes(runtime))
    .route("/rpc/diagram-component", diagramComponentRoutes(runtime));

/**
 * The app type the CLI's client is built from. The CLI imports THIS AND ONLY
 * THIS from `@cvm/remote` — a `import type`, so no server code is ever bundled
 * into what runs on the remote box.
 */
export type RemoteApp = ReturnType<typeof createApp>;

/** The production app, on the production runtime. */
export const app = createApp(remoteRuntime);

/**
 * The same app again, as the default export.
 *
 * `index.ts` was written to be the entry point and is still a valid one — but
 * Vercel's Hono preset chooses the entry itself, and it chooses THIS file:
 *
 *   Invalid export found in module "/var/task/apps/remote/app.js".
 *   The default export must be a function or server.
 *
 * That was the whole failure. Not a bad route and not a bad query: the platform
 * loaded the module it had picked and found nothing there it could serve.
 *
 * So both candidates default-export the app. Which one the preset selects then
 * stops being a thing this repo has to be right about, and a change to that
 * detection cannot take the API down again.
 */
export default app;
