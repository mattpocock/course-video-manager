import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NodeContext } from "@effect/platform-node";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StorageRoots } from "@/packages/storage";
import { findClipsWithMissingFootage } from "./clip-source-files.server";

let base: string;
let d: string;
let e: string;
let roots: StorageRoots;

const put = (root: string, relative: string) => {
  const full = path.join(root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, "footage");
};

const clip = (id: string, videoFilename: string) => ({
  id,
  videoFilename,
  sourceStartTime: 0,
  sourceEndTime: 1,
});

type Words = Record<string, { start: number; end: number; text: string }[]>;

let askedFor: string[][];

const missing = (clips: ReturnType<typeof clip>[], words: Words = {}) =>
  Effect.runPromise(
    findClipsWithMissingFootage(clips, roots, (ids) => {
      askedFor.push([...ids]);
      return Effect.succeed(words);
    }).pipe(Effect.provide(NodeContext.layer))
  );

beforeEach(() => {
  askedFor = [];
  base = fs.mkdtempSync(path.join(os.tmpdir(), "clip-footage-"));
  d = path.join(base, "d");
  e = path.join(base, "e");
  fs.mkdirSync(d);
  fs.mkdirSync(e);
  roots = [d, e];
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe("findClipsWithMissingFootage", () => {
  it("lists only the Clips whose Footage is on no root, naming the offline root", async () => {
    put(d, "raw-footage/on-d.mkv");
    put(e, "raw-footage/on-e.mkv");
    // E: is unplugged.
    fs.rmSync(e, { recursive: true });

    expect(
      await missing([
        clip("a", "raw-footage/on-d.mkv"),
        clip("b", "raw-footage/on-e.mkv"),
        clip("c", `${d}/raw-footage/on-d.mkv`),
      ])
    ).toEqual({
      b: {
        headline: `Footage not found (${e} offline?)`,
        path: "raw-footage/on-e.mkv",
        // A temp-dir root is on no Windows drive: nothing to remount.
        remountCommands: [],
        words: [],
      },
    });
  });

  it("carries the missing Clips' Transcript Words, asking only for theirs", async () => {
    put(d, "raw-footage/here.mkv");
    const spoken = [{ start: 0.2, end: 0.5, text: "Hello" }];

    const found = await missing(
      [clip("a", "raw-footage/here.mkv"), clip("b", "raw-footage/gone.mkv")],
      { b: spoken }
    );

    expect(found.b?.words).toEqual(spoken);
    expect(askedFor).toEqual([["b"]]);
  });

  it("finds Footage on the second root, and leaves every file alone", async () => {
    put(e, "raw-footage/on-e.mkv");

    expect(await missing([clip("a", "raw-footage/on-e.mkv")])).toEqual({});
    expect(askedFor).toEqual([]);
    expect(fs.readFileSync(path.join(e, "raw-footage/on-e.mkv"), "utf8")).toBe(
      "footage"
    );
  });
});
