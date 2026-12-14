# Keyboard shortcuts

The detail behind "Section review keeps the Video page's keys" in
[`CODING_STANDARDS.md`](../CODING_STANDARDS.md).

The author watches an Animatic in the Video Editor, among the Video's Clips, with
the keys he walks a filmed Video with (`features/video-editor/hooks/use-keyboard-shortcuts.ts`):
SPACE plays and pauses where the playhead is, RETURN plays the selected item
from its start, the arrows move the selection and do not touch playback, HOME and
END go to the ends, L and K are 2x and 1x.

One pair differs ON PURPOSE: ARROW LEFT and ARROW RIGHT. With Filming on they
are a second UP and DOWN. With Filming OFF, on a Video with Clip Mockups, the
Video page does Section review (#2955): LEFT and RIGHT step the PLAYHEAD through
Clips and Clip Mockups, because the author is watching the picture and a
selection does not move it. They and CTRL+LEFT/RIGHT walk on into other Videos:
RIGHT on the last item opens the next Video with Clip Mockups from the top, LEFT
in the first second of the first one opens the previous one at its end, and CTRL makes the same walk by
Section. C turns the subtitles on and off, and the rate L and K choose is
remembered. The editor's reducer decides it, from the Videos around this one
(`features/video-editor/section-review/video-state-reducer-review.ts`, with the
walk's rules in `features/animatic/animatic-course-walk.ts`). UP and DOWN keep
their meaning.

Every keyboard surface shares one guard for when a key is not the page's to take —
`app/hooks/should-ignore-keyboard-shortcut.ts`. A new keyboard surface uses it
rather than writing its own test for inputs, Monaco and dialogs.

Global Search's Ctrl/Cmd+K (`features/global-search/global-search-shortcut.ts`,
mounted in the app layout) is the one key that deliberately does NOT use that
guard: it is taken from anywhere under the app layout, inputs and dialogs
included, so the key that opened Global Search always closes it. Holding it down
toggles once (auto-repeats are ignored). Because of it, the Video page's K and L act only bare: with Ctrl or Cmd held, K is Global Search's and L
is left to the browser (its address bar), never 1x or 2x. Global Search does not
take Ctrl+L.

The diagram palette (`features/diagrams/palette/use-palette.ts`, decided in
`palette-shortcuts.ts`) is the one key that goes BEFORE Global Search's
Cmd/Ctrl+K. It listens on `window` in the capture phase and stops what it takes,
so Global Search's document listener never sees that press. In the playground,
which is only the editor, it takes Cmd/Ctrl+K and Cmd/Ctrl+F from anywhere. On
the thumbnail page it takes them only while the tldraw canvas has focus (or the
palette is open): from anywhere else on that page, Cmd/Ctrl+K is Global Search's
and Cmd/Ctrl+F is the browser's find-in-page, as on every other page.

A surface that lives INSIDE a dialog — the Article Writer preview, whose L and K
step through its ChooseScreenshot placeholders — cannot use that guard whole, so
it uses the guard's `isTypingTarget` half and scopes itself to keys from its own
dialog. The Video page refuses every key from a dialog, so the two
L/K meanings never both act on one press. The writer's bottom bar has keys the
same way (`features/article-writer/writer-shortcuts.ts`): F runs Fix, and
Ctrl+Enter (or Cmd+Enter) does nothing while the model streams, presses Go on an
empty Body, and otherwise runs Apply. Each acts exactly when its button would.
