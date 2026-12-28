import { ADDRESSING_HELP } from "./clip-mockup.help";

export const MOVE_HELP = `WRITES. Move a Clip Mockup on its own Video's timeline; its Chapter is then
the Chapter above its new place. Ordering only: no file on disk is read, written or moved, and
the line, the frame and the duration are all untouched. Needs the Video to be
in the Draft (exit 3 otherwise).

Clips, Chapters and Clip Mockups share one timeline order. Position it with
ONE of:
  --before <id>    immediately before that Clip, Chapter or Clip Mockup.
  --after <id>     immediately after that Clip, Chapter or Clip Mockup,
                   before whatever follows it — so '--after <clipId>' puts it
                   between that Clip and the next.
  --chapter <id>   after that Chapter's last item (Clips included).
  none             at the END of the Video.
Two of them together is invalid input (exit 3). An anchor id that is not on
this Video's timeline (unknown, archived, or another Video's) is a not-found
(exit 2); a Chapter of another Video is refused (exit 3). Anchors are ids, not
positions — read Clip Mockup and Chapter ids off 'list --with-chapters'
(its timelinePosition shows where the Clips fall), and Clip ids off
'cvm clip list --video <id>'.

On a SHORT, the first moment on the timeline (Clip or Clip Mockup) is its
Camera moment: moving a Code moment above it, or moving the Camera Clip Mockup
so a Code moment opens the Short, is invalid input (exit 3). Once a filmed
Clip opens the Short, every Clip Mockup is Code. Code moments reorder among
themselves freely.

Moving does not renumber anything the author has to track: 'list' and the
player re-read the new order, so the positions simply are what they now show.
The --at numbers count Clip Mockups only, so moving past a Clip changes none.

${ADDRESSING_HELP}

Echoes the moved row as one pretty JSON object.

Examples:
  cvm clip-mockup move --branch rework --before cm_123 cm_456
  cvm clip-mockup move --branch rework --after cm_123 --video vid_123 --at 14
  cvm clip-mockup move --branch rework --after clip_42 cm_456
  cvm clip-mockup move --branch rework --chapter ch_789 cm_456
  cvm clip-mockup move --branch rework --video vid_123 --at 1`;
