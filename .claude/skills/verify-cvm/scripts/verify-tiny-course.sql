-- The Tiny Course, as `verify.sh tiny-course` seeds it (psql variables:
-- course, head, draft, name, source, clip_start, clip_end). One transaction.
--
-- Shaped as a Course is since main has no Draft (migration 0092): main's head
-- is a Commit holding one Section, Lesson, Video, Clip and Chapter, and the
-- `draft` Branch starts from it, its Draft a copy of that Commit whose every
-- row keeps its Lineage. The Video has a Clip, a body, a description and a
-- Chapter, so Publish readiness is clean and Autofill has nothing to do.
--
-- The triggers place both Commits: the head Commit, inserted with no Branch,
-- lands on main and moves main's head (`commit_on_branch`,
-- `commit_moves_head`); the Draft, inserted with no Branch, gets a `draft`
-- Branch owned by Matt whose head and Merge Base are main's head.
begin;
insert into "course-video-manager_course" (id, name)
  values (:'course', :'name');

insert into "course-video-manager_commit" (id, course_id, name, state)
  values (:'head', :'course', 'Tiny Course', 'committed');
insert into "course-video-manager_section" (id, lineage_id, commit_id, title, "order")
  values (gen_random_uuid(), gen_random_uuid(), :'head', 'Tiny Section', 1);
insert into "course-video-manager_lesson" (id, lineage_id, section_id, title, "order")
  select gen_random_uuid(), gen_random_uuid(), s.id, 'Tiny Lesson', 1
  from "course-video-manager_section" s where s.commit_id = :'head';
insert into "course-video-manager_video" (id, lineage_id, lesson_id, title, original_footage_path, body, video_description)
  select gen_random_uuid(), gen_random_uuid(), l.id, 'Explainer', :'source',
         'A few seconds of generated test footage, for verify-cvm.',
         'The Tiny Course: one Video, one Clip, a few seconds long.'
  from "course-video-manager_lesson" l
  join "course-video-manager_section" s on s.id = l.section_id and s.commit_id = :'head';
insert into "course-video-manager_clip" (id, lineage_id, video_id, video_filename, source_start_time, source_end_time, "order", text)
  select gen_random_uuid(), gen_random_uuid(), v.id, :'source', :clip_start, :clip_end, 'a1', 'Tiny Course test tone.'
  from "course-video-manager_video" v
  join "course-video-manager_lesson" l on l.id = v.lesson_id
  join "course-video-manager_section" s on s.id = l.section_id and s.commit_id = :'head';
insert into "course-video-manager_chapter" (id, lineage_id, video_id, name, "order")
  select gen_random_uuid(), gen_random_uuid(), v.id, 'Test tone', 'a0'  -- before the Clip's a1: the Video opens with a Chapter
  from "course-video-manager_video" v
  join "course-video-manager_lesson" l on l.id = v.lesson_id
  join "course-video-manager_section" s on s.id = l.section_id and s.commit_id = :'head';

-- The Draft: a copy of the head Commit, row for row, Lineage for Lineage.
insert into "course-video-manager_commit" (id, course_id, name, state)
  values (:'draft', :'course', 'draft', 'draft');
insert into "course-video-manager_section" (id, lineage_id, commit_id, title, "order")
  select gen_random_uuid(), s.lineage_id, :'draft', s.title, s."order"
  from "course-video-manager_section" s where s.commit_id = :'head';
insert into "course-video-manager_lesson" (id, lineage_id, section_id, title, "order")
  select gen_random_uuid(), l.lineage_id, ds.id, l.title, l."order"
  from "course-video-manager_lesson" l
  join "course-video-manager_section" hs on hs.id = l.section_id and hs.commit_id = :'head'
  join "course-video-manager_section" ds on ds.lineage_id = hs.lineage_id and ds.commit_id = :'draft';
insert into "course-video-manager_video" (id, lineage_id, lesson_id, title, original_footage_path, body, video_description)
  select gen_random_uuid(), v.lineage_id, dl.id, v.title, v.original_footage_path, v.body, v.video_description
  from "course-video-manager_video" v
  join "course-video-manager_lesson" hl on hl.id = v.lesson_id
  join "course-video-manager_section" hs on hs.id = hl.section_id and hs.commit_id = :'head'
  join "course-video-manager_lesson" dl on dl.lineage_id = hl.lineage_id
  join "course-video-manager_section" ds on ds.id = dl.section_id and ds.commit_id = :'draft';
insert into "course-video-manager_clip" (id, lineage_id, video_id, video_filename, source_start_time, source_end_time, "order", text)
  select gen_random_uuid(), c.lineage_id, dv.id, c.video_filename, c.source_start_time, c.source_end_time, c."order", c.text
  from "course-video-manager_clip" c
  join "course-video-manager_video" hv on hv.id = c.video_id
  join "course-video-manager_lesson" hl on hl.id = hv.lesson_id
  join "course-video-manager_section" hs on hs.id = hl.section_id and hs.commit_id = :'head'
  join "course-video-manager_video" dv on dv.lineage_id = hv.lineage_id
  join "course-video-manager_lesson" dl on dl.id = dv.lesson_id
  join "course-video-manager_section" ds on ds.id = dl.section_id and ds.commit_id = :'draft';
insert into "course-video-manager_chapter" (id, lineage_id, video_id, name, "order")
  select gen_random_uuid(), c.lineage_id, dv.id, c.name, c."order"
  from "course-video-manager_chapter" c
  join "course-video-manager_video" hv on hv.id = c.video_id
  join "course-video-manager_lesson" hl on hl.id = hv.lesson_id
  join "course-video-manager_section" hs on hs.id = hl.section_id and hs.commit_id = :'head'
  join "course-video-manager_video" dv on dv.lineage_id = hv.lineage_id
  join "course-video-manager_lesson" dl on dl.id = dv.lesson_id
  join "course-video-manager_section" ds on ds.id = dl.section_id and ds.commit_id = :'draft';

-- A dud Dropbox token when the clone has none: it reaches only the discard
-- port or your loopback stub.
insert into "course-video-manager_dropbox_auth" (id, access_token, refresh_token, expires_at)
  select 'verify-tiny-course', 'verify-dud-access', 'verify-dud-refresh', now() + interval '30 days'
  where not exists (select 1 from "course-video-manager_dropbox_auth");
commit;
