import { describe, expect, it } from "vitest";
import { toDate } from "@/packages/clock";
import { expiryFromForm, expiryLabel, isExpired } from "./agent-key-expiry";

describe("expiryFromForm", () => {
  it("is never when the Never box is ticked, whatever the days say", () => {
    expect(expiryFromForm({ expiresNever: "on", expiresInDays: "30" })).toBe(
      "never"
    );
  });

  it("is the days typed, else the 90-day default", () => {
    expect(expiryFromForm({ expiresInDays: "30" })).toBe(30);
    expect(expiryFromForm({ expiresInDays: "" })).toBe(90);
    expect(expiryFromForm({ expiresInDays: "-2" })).toBe(90);
    expect(expiryFromForm({})).toBe(90);
  });
});

describe("expiryLabel and isExpired", () => {
  const now = toDate("2026-12-17T12:00:00Z").getTime();

  it("show a key with no expiry as never, and never expired", () => {
    expect(expiryLabel(null)).toBe("never");
    expect(isExpired(null, now)).toBe(false);
  });

  it("show a dated key by its date, expired once it has passed", () => {
    expect(expiryLabel("2027-01-15T00:00:00Z")).toBe(
      toDate("2027-01-15T00:00:00Z").toLocaleDateString()
    );
    expect(isExpired("2026-12-17T11:00:00Z", now)).toBe(true);
    expect(isExpired(toDate("2026-12-18T00:00:00Z"), now)).toBe(false);
  });
});
