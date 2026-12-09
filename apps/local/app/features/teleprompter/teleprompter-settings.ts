/**
 * How the teleprompter looks.
 *
 * The type is fixed. It was tuned against the real Prompter panel and settled;
 * a teleprompter that looks different every take is worse than one that looks
 * merely good, so these are constants, not controls. Change them here.
 */

export const TYPE = {
  fontFamily:
    'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontSize: 26,
  /**
   * Light. Through beam-splitter glass a heavy face blooms and the counters
   * fill in; bold is reserved for the words the script actually marks bold.
   * 300 is as far down as the system stack goes with a real cut — below that
   * the browser synthesises, which thins the strokes unevenly.
   */
  fontWeight: 300,
  /**
   * Generous. Light justified type on a narrow measure needs the horizontal
   * white between words to be clearly outweighed by the white between lines,
   * or the eye starts reading down the gaps instead of across the line.
   */
  lineHeight: 1.65,
  letterSpacing: 0,
  /** Measure in `ch`. Short lines are the biggest teleprompter lever there is. */
  measure: 25,
  /**
   * Warm rather than white: easier on the eye through beam-splitter glass.
   *
   * Colours here are Tailwind palette variables rather than hexes — Tailwind v4
   * publishes the whole scale as CSS custom properties, so inline styles can
   * name the same colours the classNames do.
   */
  color: "var(--color-orange-100)",
  /**
   * What the script marks bold. Cool against the warm body, so emphasis is
   * visible in peripheral vision before you reach the words — weight alone only
   * registers once you're looking straight at it.
   */
  boldColor: "var(--color-sky-300)",
  /**
   * Cues are stage directions, not lines — read at a glance and never aloud.
   * Small enough that the eye registers "not my words" before it reads them,
   * and still large enough to take in without leaning towards the glass.
   *
   * Relative to whatever the cue sits in, not to the body size: a cue inside a
   * heading is already set smaller than the body, and an aside that came out
   * larger than the line it interrupts would do the opposite of its job.
   */
  cueScale: 0.6,
  /**
   * Grey, and deliberately the coolest, quietest thing on the glass: cues sit
   * inside sentences the reader is speaking, so they have to fall away in
   * peripheral vision rather than compete with the line being delivered.
   */
  cueColor: "var(--color-neutral-400)",
  /**
   * An `<instructions>` region, against the body size. Instructions are
   * notes to the teacher — setup at the desk, what to do and show mid-take —
   * and their commands are copied out, never said aloud. A step above a cue, which is too small to read a list of commands
   * from, and still clearly below the lines you speak.
   */
  instructionsScale: 0.72,
  /**
   * Quieter than the body and warmer than a cue: legible as instructions, but
   * never confused with a line to deliver.
   */
  instructionsColor: "var(--color-neutral-300)",
  /**
   * How wide an `<instructions>` region runs, in `vw`. Its commands and paths run long,
   * and it is glanced at, never read aloud line by line, so it takes the width
   * the short spoken measure gives up.
   */
  instructionsWidth: 92,
  /**
   * The same cool as bold, because a link is emphasis of a kind — the underline
   * is what says "this one is clickable", and it's the only underline on the
   * glass, so it doesn't have to shout.
   */
  linkColor: "var(--color-sky-300)",
  /** Where the live line sits, as a % of viewport height. */
  readLine: 42,
} as const;

export function textStyle(): React.CSSProperties {
  return {
    fontFamily: TYPE.fontFamily,
    fontSize: `${TYPE.fontSize}px`,
    fontWeight: TYPE.fontWeight,
    lineHeight: TYPE.lineHeight,
    letterSpacing: `${TYPE.letterSpacing}em`,
    color: TYPE.color,
    // Left, so the eye returns to the same x on every line. Justifying fixes
    // the right edge too, but on a measure this narrow it buys that by
    // stretching word-spaces, and the rivers that opens are worse to read past
    // than a ragged edge you never look at.
    textAlign: "left",
    // A URL or a file path is one unbreakable "word" far wider than the
    // measure, and left to itself it runs off the right of the glass — off the
    // panel entirely, since the glass clips rather than scrolls sideways.
    // Breaking mid-word is ugly and keeps every character on the glass; losing
    // the end of the line is neither.
    overflowWrap: "anywhere",
    // The window as a whole is inert to the pointer — `select-none` on the
    // teleprompter shell in `app/routes/teleprompter.tsx`, because the glass
    // lives reflected in front of a lens and a stray drag highlighting the
    // chrome is pure noise. The words themselves are the exception: a line of
    // script is as often something to paste elsewhere as something to read
    // aloud, so everything set in this type opts back in.
    // Inline, so it beats that class wherever this style lands.
    userSelect: "text",
  };
}

/**
 * How a link looks on the glass. Underlined rather than merely coloured: the
 * teleprompter is watched from arm's length through beam-splitter glass, where
 * a hue shift alone doesn't read as "you can click this".
 */
export function linkStyle(): React.CSSProperties {
  return {
    color: TYPE.linkColor,
    textDecoration: "underline",
    // The body weight is light, so a default-thickness rule sits heavier than
    // the letters it belongs to.
    textDecorationThickness: "1px",
    textUnderlineOffset: "0.18em",
    // Shown whole, so a long address breaks wherever it has to rather than
    // running off a short measure.
    overflowWrap: "anywhere",
  };
}

/**
 * How a cue looks, wherever it appears — a block of its own, or mid-sentence.
 * One definition so the two never drift apart on the glass.
 */
export function cueStyle(): React.CSSProperties {
  return {
    fontSize: `${TYPE.cueScale}em`,
    fontStyle: "italic",
    color: TYPE.cueColor,
  };
}
