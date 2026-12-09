import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";
import commitLanguage from "./no-course-version.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const identifier = { messageId: "identifier" };
const comment = { messageId: "comment" };
const string = { messageId: "string" };
const allowManifestKey = [{ allowedKeys: ["courseVersionId"] }];

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-course-version", commitLanguage, {
  valid: [
    "const draftOrCommitId = commits.id;",
    "const s = sections.commitId;",
    'const column = varchar("commit_id");',
    'const table = createTable("commit", {});',
    "const t = `commit_one_publishing_uniq`;",
    'const subject = "course-version";',
    {
      code: 'const key = "courseVersionId";',
      options: allowManifestKey,
    },
    "// a Commit, copied from the Draft\nconst x = 1;",
    "const versionId = 1;",
    {
      code: "const doc = { courseVersionId: input.commitId };",
      options: allowManifestKey,
    },
    {
      code: "const id = doc.courseVersionId;",
      options: allowManifestKey,
    },
    {
      code: "type Manifest = { courseVersionId: string };",
      options: allowManifestKey,
    },
    {
      code: "// course.json's courseVersionId carries the Commit id\nconst x = 1;",
      options: allowManifestKey,
    },
  ],
  invalid: [
    { code: 'const column = varchar("course_version_id");', errors: [string] },
    {
      code: 'const table = createTable("course_version", {});',
      errors: [string],
    },
    { code: "const t = `course_version_one_pending_uniq`;", errors: [string] },
    {
      code: "const q = sql`SELECT * FROM ${t} JOIN course_version_x`;",
      errors: [string],
    },
    { code: 'const key = "repoVersionId";', errors: [string] },
    { code: "type CourseVersion = { id: string };", errors: [identifier] },
    { code: "const courseVersions = table();", errors: [identifier] },
    { code: "const id = section.repoVersionId;", errors: [identifier] },
    { code: "const repo = section.repoVersion.repo;", errors: [identifier] },
    { code: "const x = { repoVersionId: 1 };", errors: [identifier] },
    {
      code: "import { getCourseVersionById } from './x';",
      errors: [identifier],
    },
    { code: "function f(repoVersionId: string) {}", errors: [identifier] },
    { code: "const el = <CourseVersionRow />;", errors: [identifier] },
    {
      code: "// reads the CourseVersion's sections\nconst x = 1;",
      errors: [comment],
    },
    {
      code: "/** Lock the courseVersion row. */\nconst x = 1;",
      errors: [comment],
    },
    {
      code: "const courseVersionId = doc.id;",
      options: allowManifestKey,
      errors: [identifier],
    },
    {
      code: "const { courseVersionId } = doc;",
      options: allowManifestKey,
      errors: [identifier],
    },
    {
      code: "// courseVersionId stays, but not the CourseVersion\nconst x = 1;",
      options: allowManifestKey,
      errors: [comment],
    },
  ],
});
