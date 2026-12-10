import { describe, expect, it } from "vitest";
import { requestFilming } from "./filming-toggle";

describe("requestFilming", () => {
  it("turns Filming on", () => {
    expect(
      requestFilming({ filming: false, holdsRecordingSession: false }, true)
    ).toEqual({ filming: true, refusal: null });
  });

  it("turns Filming off while no Recording Session holds the recorder", () => {
    expect(
      requestFilming({ filming: true, holdsRecordingSession: false }, false)
    ).toEqual({ filming: false, refusal: null });
  });

  it("refuses to turn Filming off while a Recording Session holds the recorder, so the session is never dropped silently", () => {
    const result = requestFilming(
      { filming: true, holdsRecordingSession: true },
      false
    );

    expect(result.filming).toBe(true);
    expect(result.refusal).toMatch(/Stop the Recording Session/);
  });
});
