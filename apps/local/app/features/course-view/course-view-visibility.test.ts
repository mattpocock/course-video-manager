import { describe, expect, it } from "vitest";
import {
  DEFAULT_VISIBILITY,
  parseVisibilityPrefs,
  resolveEffectiveVisibility,
  VISIBILITY_TREE,
  type VisibilityKey,
} from "./course-view-visibility";

describe("resolveEffectiveVisibility", () => {
  it("1. is fully visible under the default preferences", () => {
    const effective = resolveEffectiveVisibility(DEFAULT_VISIBILITY);
    for (const node of VISIBILITY_TREE) {
      expect(effective[node.key]).toBe(true);
    }
  });

  it("2. hides a child whose own preference is off, without touching siblings", () => {
    const prefs = { ...DEFAULT_VISIBILITY, lessonPriorities: false };
    const effective = resolveEffectiveVisibility(prefs);
    expect(effective.lessonPriorities).toBe(false);
    expect(effective.lessonTypes).toBe(true);
    expect(effective.lessons).toBe(true);
  });

  it("3. cascades a hidden parent down to every descendant", () => {
    const prefs = { ...DEFAULT_VISIBILITY, lessons: false };
    const effective = resolveEffectiveVisibility(prefs);
    expect(effective.lessons).toBe(false);
    expect(effective.lessonDescriptions).toBe(false);
    expect(effective.lessonPriorities).toBe(false);
    expect(effective.lessonTypes).toBe(false);
    expect(effective.todoMarkers).toBe(false);
    expect(effective.videos).toBe(false);
    // Two levels down (Video warnings is a child of Videos, which is a child
    // of Lessons) — the cascade has to walk the whole ancestor chain, not
    // just the immediate parent.
    expect(effective.videoWarnings).toBe(false);
  });

  it("5. leaves an unrelated branch alone when a sibling subtree is hidden", () => {
    const prefs = { ...DEFAULT_VISIBILITY, lessons: false };
    const effective = resolveEffectiveVisibility(prefs);
    expect(effective.learningGoals).toBe(true);
    expect(effective.learningGoalDescriptions).toBe(true);
    expect(effective.sectionDescriptions).toBe(true);
  });

  it("6. keeps a child's own preference intact for when its parent comes back on", () => {
    // Turning a parent off and back on shouldn't clobber a child's own
    // stored preference — resolveEffectiveVisibility only reads `prefs`, so
    // this documents that the parent flag alone decides the cascade.
    const childOff = {
      ...DEFAULT_VISIBILITY,
      videos: false,
      videoWarnings: false,
    };
    expect(resolveEffectiveVisibility(childOff).videoWarnings).toBe(false);

    const parentBackOn = { ...childOff, videos: true };
    expect(resolveEffectiveVisibility(parentBackOn).videoWarnings).toBe(false);
    expect(resolveEffectiveVisibility(parentBackOn).videos).toBe(true);
  });

  it("7. every VISIBILITY_TREE key round-trips through the cascade", () => {
    const effective = resolveEffectiveVisibility(DEFAULT_VISIBILITY);
    const keys = VISIBILITY_TREE.map((n) => n.key);
    const uniqueKeys = new Set<VisibilityKey>(keys);
    expect(uniqueKeys.size).toBe(keys.length);
    for (const key of keys) {
      expect(effective).toHaveProperty(key);
    }
  });
});

describe("parseVisibilityPrefs", () => {
  it("offers no Dependencies option", () => {
    expect(VISIBILITY_TREE.map((n) => n.label)).not.toContain("Dependencies");
  });

  it("loads a stored setting that still carries the old dependencies key, ignoring it", () => {
    const prefs = parseVisibilityPrefs(
      JSON.stringify({ dependencies: false, lessonPriorities: false })
    );
    expect(prefs).toEqual({ ...DEFAULT_VISIBILITY, lessonPriorities: false });
    expect(prefs).not.toHaveProperty("dependencies");
  });
});
