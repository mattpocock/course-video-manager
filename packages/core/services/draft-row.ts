import { eq } from "drizzle-orm";
import { courseVersions } from "../db/schema.js";

export const isDraftRow = eq(courseVersions.commitState, "draft");
