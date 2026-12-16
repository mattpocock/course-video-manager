-- Active Time spans name the page they were spent on, as its route pattern
-- (`/courses/:courseId`), never its ids (#3016). Additive: a nullable column,
-- no backfill, so every older span stays as it was with no route. Restore SQL
-- is in the PR.
ALTER TABLE "course-video-manager_active_time_span" ADD COLUMN "route" varchar(255);
