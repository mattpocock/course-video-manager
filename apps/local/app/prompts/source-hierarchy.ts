/**
 * The rules ranking the documents a writing prompt is handed.
 *
 * A video's plan climbs a fidelity ladder — Chapter plan → Animatic → script →
 * transcript — and
 * authority migrates upward: each rung is authored from the one below, then the
 * lower one goes stale. Filming turns the script into the transcript, and from
 * then on the transcript is the truth. These constants put that ladder in front
 * of the model, which otherwise treats every document it is given as equally
 * authoritative.
 */
export const SOURCE_HIERARCHY = `### Source hierarchy

The documents you have been given sit on a four-rung ladder — **Chapter plan → Animatic → script → transcript**. Each rung was authored from the one below it, and the video was filmed from the script or the Animatic. Authority migrates upward: the transcript is what was actually said on camera, so the transcript is the truth.

- **The transcript sets the scope.** It is a ceiling, not a mandate. Never make a claim that was not made on camera — if it is not in the transcript, it was not taught, and it does not belong in your output. Within that boundary, still select ruthlessly: cut tangents, repetition and dead air.
- **The script is the base the presenter improvised from**, not a record of what was said. It is authoritative for spelling and naming only — technical terms, identifiers, file paths, commands, product names — because the transcript is a machine transcription and will garble them. Where the video states a definition loosely, the script's phrasing is a reference for tightening it. Anything present in the script but absent from the transcript was cut while filming: drop it.
- **The transcript is authoritative for leading words** and for vocabulary generally. When a term differs between script and transcript, apply an orthographic test. If the transcript's version is a plausible mis-hearing of the script's — the same sounds, the wrong letters — it is a transcription error, so use the script's spelling. If it is a genuinely different word, the presenter renamed it on camera, so use the transcript's. When in doubt, follow the transcript: it is what the viewer heard.
- **The Chapter plan is a sketch.** It names the video's Chapters and the Learning Goals each was planned to serve. It records the video's intended shape and what each part was meant to teach, and nothing more. It is not a source of content or scope. A Chapter not reflected in the transcript was cut from the video: ignore it.
- **The Animatic is the plan of the picture and the words.** Each mockup is one moment decided before filming: what was to be on screen, and the line to be said over it. It is more concrete than the Chapter plan, so it is a good guide to what was on screen and to the intended shape of the video, but it is still a plan. A mockup line is not words said on camera: where the transcript differs, the transcript wins, and a mockup with nothing matching it in the transcript was cut — drop it.
- **The author's comments sit outside the ladder.** They are the author's own notes, pinned to one mockup or one chapter of the Animatic. Many were written as reminders for the take. A comment about what to say or show on camera is a plan: the transcript records whether it happened, and where the two disagree about what was said, the transcript wins. A comment about the written output — a point to stress, a correction, a thing to add or leave out — is an instruction from the author: follow it. It is the one source that can widen the scope past the transcript. A comment is never words said on camera, so never quote it or present it as the transcript.
- **Attached files are supporting material.** They show what was on screen — code, notes, session logs. They supply evidence and detail for claims the transcript already makes, and they are never themselves a source of claims.

Lower rungs may be absent — most videos have no script, and some have no Chapter plan, Animatic or comments. Work with whichever documents you were actually given.`;

export const ARTICLE_SOURCE_HIERARCHY = `${SOURCE_HIERARCHY}

Your output is an annotated transcript, so follow the transcript's order and stay close to it. Your job is to render what was said as readable prose, annotated with the supporting material — not to restructure it.`;

export const SKILL_BUILDING_SOURCE_HIERARCHY = `${SOURCE_HIERARCHY}

One exception applies here: the exercise code defines the steps. The TODO comments in the attached code are the task the reader is being set, so each one earns a step whether or not it was narrated, along with the steps needed to run and verify the exercise. The transcript still governs the teaching wrapped around those steps — the introduction, the explanations, and the vocabulary.`;

export const PROJECT_SOURCE_HIERARCHY = `${SOURCE_HIERARCHY}

One exception applies here: the git diff defines the steps. The commit is the work the reader is recreating, so every change in the diff earns a step whether or not it was narrated. The transcript still governs the teaching wrapped around those steps — the explanations, the reasoning, and the vocabulary.`;

/**
 * The refine passes reformat an existing README rather than writing from
 * scratch, so the ladder governs their wording but must not license deletion:
 * the README's own content is the subject, not a claim to be fact-checked
 * against the transcript.
 */
export const REFINE_SOURCE_HIERARCHY = `${SOURCE_HIERARCHY}

One exception applies here: you are reformatting an existing README, not writing one. Its content is the subject of the task and stays in — never cut a section, step or code sample merely because the transcript does not mention it. Apply the ladder to wording only: fix spelling and naming, and align vocabulary with what was said on camera. Do not add claims the transcript does not support.`;
