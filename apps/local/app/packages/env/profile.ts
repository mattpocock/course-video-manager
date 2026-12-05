/**
 * The Profile entry point: which of CVM's surfaces this machine runs, read
 * from `CVM_PROFILE`.
 *
 * - `full` (unset, and the author's desktop): everything, filming, Footage,
 *   the recorder, the Sidecar, exports and posting.
 * - `planning` (a laptop with no footage): Courses and their structure,
 *   Learning Goals, the Planning Diagram and API Tokens. No Sidecar, so never
 *   the `sidecar_lease`; no recorder or Stream Deck hub; no Storage Roots
 *   needed; every other route a 404.
 *
 * Small and alias-free, so the Vite config, the Sidecar and the Stream Deck
 * forwarder read it too.
 */
import { resolveRepoEnvValue } from "./lib/repo-env";

export const PROFILES = ["full", "planning"] as const;

export type Profile = (typeof PROFILES)[number];

export const PROFILE_ENV_KEY = "CVM_PROFILE";

/**
 * `CVM_PROFILE` as a Profile: unset or blank is `full`, so the desktop is
 * unchanged. Any other value throws, naming it, so a typo stops the boot
 * rather than quietly running the full profile on a laptop.
 */
export const parseProfile = (raw: string | undefined): Profile => {
  const value = raw?.trim() ?? "";
  if (value === "") return "full";
  const profile = PROFILES.find((candidate) => candidate === value);
  if (profile !== undefined) return profile;
  throw new Error(
    `${PROFILE_ENV_KEY}="${value}" is not a profile. Use one of: ${PROFILES.join(", ")} (unset means full). See the README.`
  );
};

/**
 * This process's Profile: a `CVM_PROFILE` already set, else the repo-root
 * `.env` (the Stream Deck forwarder never loads it into `process.env`).
 * Throws on an unknown value.
 */
export const readProfile = (): Profile =>
  parseProfile(resolveRepoEnvValue(PROFILE_ENV_KEY));
