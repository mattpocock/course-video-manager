/**
 * Reading the links back out of rendered glass.
 *
 * The glass's markdown is asserted against this shape, so every link it renders
 * is held to the same standard.
 */
export type RenderedLink = {
  attrs: string;
  href: string;
  text: string;
};

/** Every anchor the renderer produced, in document order. */
export function links(html: string): RenderedLink[] {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => {
    const attrs = match[1]!;
    return {
      attrs,
      href: /href="([^"]*)"/.exec(attrs)?.[1] ?? "",
      text: match[2]!,
    };
  });
}
