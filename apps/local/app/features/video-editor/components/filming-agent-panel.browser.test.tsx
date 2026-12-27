import { userEvent } from "@vitest/browser/context";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { delay } from "@/packages/clock";
import {
  createInitialFilmingAgentState,
  type filmingAgentReducer,
} from "../filming-agent-reducer";
import { FilmingAgentPanel } from "./filming-agent-panel";

type State = filmingAgentReducer.State;

const fakeFilmingAgentSuggestion = (turn: number) =>
  `Turn ${turn}: now let's look at the **next step** in the plan.`;

const reply = (turn: number): filmingAgentReducer.Entry => ({
  kind: "reply",
  text: `Got it. <suggestion>${fakeFilmingAgentSuggestion(turn)}</suggestion>`,
});

const message = (text: string): filmingAgentReducer.Entry => ({
  kind: "author-message",
  text,
});

const longConversation = (turns: number) =>
  Array.from({ length: turns }, (_, i) => [
    message(`Question ${i + 1}`),
    reply(i + 1),
  ]).flat();

const stateWith = (entries: filmingAgentReducer.Entry[]): State => ({
  ...createInitialFilmingAgentState({ videoId: "v1", videoTitle: "Video" }),
  entries,
});

const streaming = (state: State, text: string): State => ({
  ...state,
  turn: {
    id: 1,
    status: "streaming",
    text,
    suggested: false,
    entryCount: state.entries.length,
  },
});

function Panel(props: { state: State; onSendMessage?: (t: string) => void }) {
  return (
    <div style={{ height: 400, display: "flex", flexDirection: "column" }}>
      <FilmingAgentPanel
        state={props.state}
        onRefresh={() => {}}
        onClear={() => {}}
        onRetry={() => {}}
        onSendMessage={props.onSendMessage ?? (() => {})}
        onToggleSource={() => {}}
        onContextClick={() => {}}
        onContextDismiss={() => {}}
        onFilesPicked={() => {}}
      />
    </div>
  );
}

const log = () => {
  const scroller = document.querySelector<HTMLElement>(
    '[role="log"][aria-label="Filming Agent conversation"] > div'
  );
  if (!scroller) throw new Error("no Filming Agent conversation");
  return scroller;
};
const distanceFromBottom = () => {
  const el = log();
  return el.scrollHeight - el.scrollTop - el.clientHeight;
};
const atBottom = () =>
  expect.poll(distanceFromBottom, { timeout: 3000 }).toBeLessThan(2);

const scrollToTop = async () => {
  log().scrollTop = 0;
  await expect.poll(() => log().scrollTop).toBe(0);
  await delay(300);
};

describe("FilmingAgentPanel sticks to the bottom", () => {
  it("opens on a saved conversation at the bottom", async () => {
    render(<Panel state={stateWith(longConversation(20))} />);
    await atBottom();
    expect(log().scrollHeight).toBeGreaterThan(log().clientHeight);
  });

  it("keeps a new entry and each streamed chunk in view at the bottom", async () => {
    const start = stateWith(longConversation(20));
    const screen = render(<Panel state={start} />);
    await atBottom();

    const more = stateWith([...start.entries, message("Another"), reply(21)]);
    screen.rerender(<Panel state={more} />);
    await atBottom();

    const words = "a longer streamed reply ".repeat(40);
    for (let i = 1; i <= 4; i++) {
      screen.rerender(
        <Panel state={streaming(more, words.slice(0, i * 200))} />
      );
      await atBottom();
    }
  });

  it("stays put when scrolled up, and sticks again back at the bottom", async () => {
    const start = stateWith(longConversation(20));
    const screen = render(<Panel state={start} />);
    await atBottom();

    await scrollToTop();
    screen.rerender(
      <Panel state={stateWith([...start.entries, reply(21), reply(22)])} />
    );
    await delay(500);
    expect(log().scrollTop).toBe(0);
    await expect
      .element(screen.getByRole("button", { name: "Scroll to the bottom" }))
      .toBeInTheDocument();

    log().scrollTop = log().scrollHeight;
    await atBottom();
    await expect
      .element(screen.getByRole("button", { name: "Scroll to the bottom" }))
      .not.toBeInTheDocument();
    screen.rerender(
      <Panel
        state={stateWith([...start.entries, reply(21), reply(22), reply(23)])}
      />
    );
    await atBottom();
  });

  it("sticks again after sending a message", async () => {
    const start = stateWith(longConversation(20));
    const onSendMessage = vi.fn();
    const screen = render(
      <Panel state={start} onSendMessage={onSendMessage} />
    );
    await atBottom();
    await scrollToTop();

    await userEvent.type(
      screen.getByLabelText("Say to the Filming Agent"),
      "Next one{Enter}"
    );
    expect(onSendMessage).toHaveBeenCalledWith("Next one");
    screen.rerender(
      <Panel
        state={stateWith([...start.entries, message("Next one")])}
        onSendMessage={onSendMessage}
      />
    );
    await atBottom();
  });
});
