export const COURSE_ROLES = ["revenue", "audience", "internal"] as const;

export type CourseRole = (typeof COURSE_ROLES)[number];
