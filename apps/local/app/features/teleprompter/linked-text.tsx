/**
 * Links on the glass. The Setup Instructions are markdown, so *finding* a link
 * is remark's job (see `script-markdown.tsx`); this is how one is shown once
 * found.
 */
import type { ReactNode } from "react";
import { linkStyle } from "./teleprompter-settings";

/** The scheme, where the address was written with one. */
const PROTOCOL = /^https?:\/\//i;

/**
 * The address with the parts nobody ever says stripped off — the protocol, a
 * leading `www.`, a trailing slash. Together they're a third of a very short
 * line. Empty when that's all there was, which is how "type https:// to start"
 * is told apart from an actual address.
 *
 * It is how an address reads on the glass, and it is never cut short beyond
 * that: you need to see which page a link opens before you click it mid-take.
 * A long one wraps instead (see `linkStyle`).
 */
export function bareAddress(url: string): string {
  return url
    .replace(PROTOCOL, "")
    .replace(/^www\./i, "")
    .replace(/\/$/, "");
}

/**
 * A link on the glass. Links are the one thing here worth clicking: mid-take
 * you open the page you're about to demo rather than read its address out. A
 * new window, always — the teleprompter must still be on the glass when you
 * come back.
 */
export function GlassLink(props: {
  href: string | undefined;
  children: ReactNode;
}) {
  return (
    <a href={props.href} target="_blank" rel="noreferrer" style={linkStyle()}>
      {props.children}
    </a>
  );
}
