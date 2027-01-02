# shellcheck shell=bash
# Sourced by verify.sh. The Tiny Course: the one Course an agent may Publish
# (or Export, or hand any other encode Job) on a clone.
#
# A real Course from the template is dozens of Videos of dozens of Clips each,
# and a Publish encodes every one of them: that once took the machine to the
# edge of its memory. `tiny-course <run>` makes a Course of one Section, one
# Lesson, one Video and one Clip of a few seconds of generated test footage,
# in this run's clone only, and prints its id and its publish page.

# Seconds of generated footage, and the Clip cut from it. The export pads the
# last Clip, so the source runs past the Clip's end.
TINY_SOURCE_SECONDS=5
TINY_CLIP_START=0.5
TINY_CLIP_END=3.0
TINY_COURSE_NAME='Verify Tiny Course'
# Its own application_name, so the Write Ledger names the seed apart from
# the server and the sidecar.
TINY_COURSE_APP=cvm-verify-tiny-course

tiny_uuid() { cat /proc/sys/kernel/random/uuid; }

cmd_tiny_course() {
  local dir; dir="$(run_dir)"
  [ "$(run_mode "$dir")" = test-clone ] ||
    die "tiny-course seeds a test clone only — this run is on PRODUCTION, where nothing is ever Published"
  command -v ffmpeg > /dev/null || die "tiny-course needs ffmpeg on PATH to make its footage"

  # The footage lives in the run's scratch, like every other file a run makes.
  local media="$dir/scratch/tiny-course" source
  mkdir -p "$media"
  source="$media/source.mp4"
  if [ ! -s "$source" ]; then
    ffmpeg -nostdin -hide_banner -loglevel error -y \
      -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=$TINY_SOURCE_SECONDS" \
      -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=$TINY_SOURCE_SECONDS" \
      -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest "$source" ||
      die "ffmpeg could not make the Tiny Course's footage at $source"
  fi

  local course head draft
  course="$(tiny_uuid)"; head="$(tiny_uuid)"; draft="$(tiny_uuid)"

  # One transaction, in verify-tiny-course.sql: main's head Commit holds the
  # Course, and the `draft` Branch's Draft is a copy of it (main has no Draft
  # since migration 0092). A dud Dropbox token goes in too when the clone has
  # none.
  psql_clone_write "$dir" "$TINY_COURSE_APP" \
    -v course="$course" -v head="$head" -v draft="$draft" \
    -v name="$TINY_COURSE_NAME" -v source="$source" \
    -v clip_start="$TINY_CLIP_START" -v clip_end="$TINY_CLIP_END" \
    -f "$(dirname "${BASH_SOURCE[0]}")/verify-tiny-course.sql" ||
    die "could not seed the Tiny Course into $(run_clone_name "$dir")"

  echo "$course" > "$dir/tiny-course.id"
  log "tiny-course: seeded '$TINY_COURSE_NAME' into $(run_clone_name "$dir") — 1 Video, 1 Clip of $(awk "BEGIN{print $TINY_CLIP_END-$TINY_CLIP_START}")s"
  log "  footage:  $source"
  log "  publish:  $(run_base)/courses/$course/publish  (main's head Commit)"
  log "  edit:     the 'draft' Branch (cvm --branch draft, or ?branch=draft)"
  log "  course id alone on stdout, and in $dir/tiny-course.id"
  echo "$course"
}
