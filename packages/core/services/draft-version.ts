import { eq } from "drizzle-orm";
import { courseVersions } from "../db/schema.js";

export const isDraftVersion = eq(courseVersions.commitState, "draft");
