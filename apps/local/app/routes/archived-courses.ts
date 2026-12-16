import { redirect } from "react-router";
import { courseListHref } from "@/features/course-list/course-list-filter";

export const loader = () => redirect(courseListHref("archived"), 301);
