import { eq } from "drizzle-orm";
import { commits } from "../db/schema.js";

export const isDraftRow = eq(commits.commitState, "draft");
