import { describe, it, expect } from "vitest";
import { ReducerTester } from "@/test-utils/reducer-tester";
import type { HostCommandRow } from "./palette-model";
import {
  createInitialPaletteState,
  paletteReducer,
  selectRootActions,
} from "./palette-reducer";

const summoned = (
  selection: {
    hasSelection?: boolean;
    savesComponents?: boolean;
    hostCommands?: HostCommandRow[];
  } = {}
): paletteReducer.Action => ({
  type: "palette-summoned",
  page: null,
  hasSelection: selection.hasSelection ?? false,
  selectedIcon: null,
  recentIcons: [],
  hostsDiagram: true,
  savesComponents: selection.savesComponents ?? true,
  hostCommands: selection.hostCommands ?? [],
});

const tester = () =>
  new ReducerTester(paletteReducer, createInitialPaletteState());

describe("a host's own rows", () => {
  const fixRow: HostCommandRow = {
    id: "add-missing-arrows",
    label: "Add all missing arrows (2)",
    hint: "Draw the dependencies the database has",
    icon: "plus",
  };

  it("lead the root list, and picking one runs it and closes the palette", () => {
    const t = tester().send(summoned({ hostCommands: [fixRow] }));
    const [first] = selectRootActions(t.getState());
    if (!first) throw new Error("no root rows");
    expect(first.label).toBe("Add all missing arrows (2)");
    expect(first.group).toBe("Planning");

    t.send({ type: "root-action-picked", action: first });

    expect(t.getState().open).toBe(false);
    expect(t.getEffects()).toEqual([
      { type: "run-host-command", id: "add-missing-arrows" },
    ]);
  });

  it("a host that doesn't save components never offers to save the selection", () => {
    const ids = selectRootActions(
      tester()
        .send(summoned({ hasSelection: true, savesComponents: false }))
        .getState()
    ).map((a) => a.id);

    expect(ids).not.toContain("save-component");
  });
});
