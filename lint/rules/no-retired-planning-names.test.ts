import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";
import retiredPlanningNames from "./no-retired-planning-names.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const identifier = { messageId: "identifier" };
const string = { messageId: "string" };

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-retired-planning-names", retiredPlanningNames, {
  valid: [
    "const chapters = video.chapters;",
    "const heartbeatMs = 1000;",
    "const HEARTBEAT_INTERVAL = 5;",
    "function onHeartbeat() {}",
    "const upbeatTone = 1;",
    "const OFFBEAT_RHYTHM = 2;",
    'const table = createTable("chapter", {});',
    'const order = "title beats body";',
    "const t = `a beat of silence`;",
    "// a Clip Mockup lives inside a Chapter\nconst x = 1;",
    "const clipMockups = video.clipMockups;",
    'const i = index("clip_mockup_chapter_id_idx").on(table.chapterId);',
    'const i = index("clip_mockup_comment_chapter_id_idx");',
  ],
  invalid: [
    { code: "type Beat = { id: string };", errors: [identifier] },
    { code: "const beats = table();", errors: [identifier] },
    { code: "const id = row.beatId;", errors: [identifier] },
    { code: "const x = { beatIds: [] };", errors: [identifier] },
    { code: "const k = BEAT_KINDS[0];", errors: [identifier] },
    {
      code: "import { BeatOperationsService } from './x';",
      errors: [identifier],
    },
    { code: "function copyBeats() {}", errors: [identifier] },
    { code: "const el = <BeatList />;", errors: [identifier] },
    { code: "const c = schema.clipMockupChapters;", errors: [identifier] },
    { code: "type ClipMockupChapter = {};", errors: [identifier] },
    { code: "const id = comment.clipMockupChapterId;", errors: [identifier] },
    {
      code: 'const t = createTable("clip_mockup_chapter", {});',
      errors: [string],
    },
    { code: 'const t = createTable("beat", {});', errors: [string] },
    {
      code: 'const t = createTable("beat_learning_goal", {});',
      errors: [string],
    },
    {
      code: "const q = sql`DELETE FROM beat_learning_goal`;",
      errors: [string],
    },
    { code: 'const noun = "clip-mockup-chapter";', errors: [string] },
    { code: 'const kinds = ["video", "beat"];', errors: [string] },
  ],
});
