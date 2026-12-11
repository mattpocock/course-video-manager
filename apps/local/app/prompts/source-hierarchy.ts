/**
 * The rules ranking the documents a writing prompt is handed.
 *
 * A video's plan climbs a fidelity ladder — Chapter plan → transcript — and
 * authority migrates upward: each rung is authored from the one below, then
 * the lower one goes stale. The transcript is one stream in timeline order: a
 * Clip Mockup's line stands where its Clip will go, unmarked, until filming
 * replaces it (spec #2944). These constants put that ladder in front
 * of the model, which otherwise treats every document it is given as equally
 * authoritative.
 */
export const SOURCE_HIERARCHY = `### Source hierarchy

The documents you have been given sit on a two-rung ladder — **Chapter plan → transcript**. The transcript was authored from the Chapter plan. Authority migrates upward: the transcript is what is said in the video, so the transcript is the truth.

- **The transcript sets the scope.** It is a ceiling, not a mandate. Never make a claim that was not made on camera — if it is not in the transcript, it was not taught, and it does not belong in your output. Within that boundary, still select ruthlessly: cut tangents, repetition and dead air.
- **The transcript is authoritative for leading words** and for vocabulary generally: it is what the viewer heard.
- **The Chapter plan is a sketch.** It names the video's Chapters and the Learning Goals each was planned to serve. It records the video's intended shape and what each part was meant to teach, and nothing more. It is not a source of content or scope. A Chapter not reflected in the transcript was cut from the video: ignore it.
- **The author's comments sit outside the ladder.** They are the author's own notes, the «comment: …» markers in the transcript: each is about the line just before it, or, at the start of a paragraph, about that chapter. Many were written as reminders for the take. A comment about what to say or show on camera is a plan: the transcript records whether it happened, and where the two disagree about what was said, the transcript wins. A comment about the written output — a point to stress, a correction, a thing to add or leave out — is an instruction from the author: follow it. It is the one source that can widen the scope past the transcript. A comment is never words said on camera, so never quote it or present it as the transcript.
- **Attached files are supporting material.** They show what was on screen — code, notes, session logs. They supply evidence and detail for claims the transcript already makes, and they are never themselves a source of claims.

Lower rungs may be absent — some videos have no Chapter plan or comments. Work with whichever documents you were actually given.`;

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
