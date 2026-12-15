/**
 * The repo's own Oxlint plugin, `local`. One rule per file in `rules/`, each
 * with a RuleTester suite beside it and a planted violation in `canary/`.
 */
import allowedDirectives from "./rules/allowed-directives.js";
import clipInserts from "./rules/clip-inserts.js";
import dbClients from "./rules/db-clients.js";
import durationFormat from "./rules/duration-format.js";
import entityLinks from "./rules/entity-links.js";
import fsWrites from "./rules/fs-writes.js";
import importTypeBans from "./rules/import-type-bans.ts";
import noCjsPaths from "./rules/no-cjs-paths.js";
import commitLanguage from "./rules/no-course-version.ts";
import noComments from "./rules/no-comments.ts";
import retiredPlanningNames from "./rules/no-retired-planning-names.ts";
import noOverloads from "./rules/no-overloads.js";
import noUnsafeAs from "./rules/no-unsafe-as.js";
import responseBody from "./rules/response-body.js";
import routesFolder from "./rules/routes-folder.js";
import scriptDbUrl from "./rules/script-db-url.js";

export default {
  meta: { name: "local" },
  rules: {
    "allowed-directives": allowedDirectives,
    "clip-inserts": clipInserts,
    "db-clients": dbClients,
    "duration-format": durationFormat,
    "entity-links": entityLinks,
    "fs-writes": fsWrites,
    "import-type-bans": importTypeBans,
    "no-cjs-paths": noCjsPaths,
    "no-comments": noComments,
    "no-course-version": commitLanguage,
    "no-overloads": noOverloads,
    "no-retired-planning-names": retiredPlanningNames,
    "no-unsafe-as": noUnsafeAs,
    "response-body": responseBody,
    "routes-folder": routesFolder,
    "script-db-url": scriptDbUrl,
  },
};
