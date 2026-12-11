export const LIST_HELP = `READS. List a Video's Animatic, its active Clip Mockups in timeline order, as
NDJSON (one compact JSON object per line; an empty Animatic prints nothing and
exits 0). Requires --video <videoId>.

A Video's Clips, Chapters and Clip Mockups share ONE timeline order. This
stream leaves the Clips out, and every row says where it sits among them:

  timelinePosition  the row's place on the WHOLE timeline, counting from 1
                    over Clips, Chapters and Clip Mockups alike. A gap
                    between two consecutive rows is the Clips (and, without
                    --with-chapters, the Chapters) that sit between them.
                    'cvm clip list --video <id>' prints the Clips in the
                    same order, with the ids 'add' and 'move' take as
                    --before / --after anchors.

Each Clip Mockup row's chapterId names the Chapter above it, or is null above
the first. Each says where its voice is (voiceStatus "pending" / "ready" /
"failed", voiceError), and durationEstimated is true while its
durationSeconds is a word-count guess. Archived (deleted) Clip Mockups are
always excluded; there is no flag to include them.

The line's POSITION in this stream, counted from 1, is how the author
addresses one in conversation ("number 14 is too dense") — pass it straight
back as '--video <id> --at 14' to 'update', 'move' or 'delete'. It counts
Clip Mockups ONLY, so filming a Clip never renumbers one. Read this stream top
to bottom rather than by id.

An unknown or archived --video is a not-found (exit 2).

Flags:
  --with-chapters  also print the Video's Chapters, each where it sits on the
                   timeline, and add two fields to EVERY row:

                   'type'      'clipMockup' or 'chapter'. The
                               discriminator: a reader never has to guess which
                               kind of row it holds, because the two shapes
                               differ (a Chapter has a 'name', no 'line', no
                               frame and no duration).
                   'position'  the '--at' number, 1..N over the CLIP MOCKUPS
                               ONLY, and null on a Chapter.

                   READ 'position' — NEVER COUNT THE LINES. Chapter rows sit in
                   this stream, so a line count runs ahead of the real position
                   and gives the wrong '--at' number for every Clip Mockup
                   below the first Chapter. That wrong number is what you would
                   pass to 'update', 'move' or 'delete', and what you would say
                   back to the author. The field makes the mistake impossible.

Every Clip Mockup row carries imagePath / audioPath (relative to
clip-mockups/{lineageId}/ on a Storage Root) and imageFile / audioFile — the same files as
ABSOLUTE paths, so you can open a frame without knowing where the store is.

Without --with-chapters the stream is Clip Mockups only, with no 'type' or
'position' field. So every pipeline written against it keeps working,
including the run-time sum below. A run time with voices still pending is
partly a guess: count them with the last example.

Examples:
  cvm clip-mockup list --video vid_123
  cvm clip-mockup list --video vid_123 | jq -r .line
  cvm clip-mockup list --video vid_123 | jq -s length
  cvm clip-mockup list --video vid_123 | jq -s 'map(.durationSeconds) | add'
  cvm clip-mockup list --video vid_123 | jq -s 'map(select(.voiceStatus != "ready")) | length'
  cvm clip-mockup list --video vid_123 --with-chapters
  cvm clip-mockup list --video vid_123 --with-chapters | jq -r '"\\(.position // "--") \\(.line // .name)"'`;
