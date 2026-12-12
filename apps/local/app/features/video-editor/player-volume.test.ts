import { describe, expect, it } from "vitest";
import {
  audibleVolume,
  muteToggled,
  parsePlayerVolume,
  volumeChosen,
} from "./player-volume";

describe("the player's volume", () => {
  it("mute silences it, and unmute brings back the level it had", () => {
    const muted = muteToggled(volumeChosen(0.4));
    expect(audibleVolume(muted)).toBe(0);
    expect(audibleVolume(muteToggled(muted))).toBe(0.4);
  });

  it("unmuting after the slider was dragged to silence is heard again", () => {
    expect(audibleVolume(muteToggled(volumeChosen(0)))).toBe(1);
  });

  it("moving the slider while muted is heard", () => {
    expect(volumeChosen(0.6)).toEqual({ level: 0.6, muted: false });
  });

  it("plays at full volume when what is stored cannot be read", () => {
    for (const raw of ["", "junk", "null", '{"level":7}', '{"level":"1"}']) {
      expect(audibleVolume(parsePlayerVolume(raw))).toBe(1);
    }
    expect(parsePlayerVolume('{"level":0.3,"muted":true}')).toEqual({
      level: 0.3,
      muted: true,
    });
  });
});
