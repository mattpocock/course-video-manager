-- Drop lessons.dependencies (decision mattpocock/personal-wiki#1224). Since
-- spec #3097 nothing reads or writes Lesson Dependencies: all ordering comes
-- from the Learning Goal Dependencies.
--
-- Drops data (migration — Matt merges). Take the backup in the PR first: it
-- copies every non-NULL value into a table and pg_dumps it. The restore SQL
-- in the PR (run verbatim by migrations-drop-lesson-dependencies.test.ts)
-- adds the column back and fills it from that dump.
ALTER TABLE "course-video-manager_lesson" DROP COLUMN "dependencies";
