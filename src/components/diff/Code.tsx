import type { ReactNode } from "react";
import { overlay, type Token } from "../../lib/syntax";
import type { Span } from "../../lib/wordDiff";

/** A line of code with its colours and, over them, what is different in it. */
export function code(text: string, tokens: Token[] | null | undefined, spans: Span[] | null = null, word?: string): ReactNode {
  if (!tokens && !spans) return text;
  const parts = overlay(tokens ?? [{ text, kind: null }], spans ?? [{ text, changed: false }]);
  return parts.map((one, i) => {
    const changed = one.span.changed;
    if (!one.kind && !changed) return one.text;
    return (
      <span key={i} data-code={one.kind ?? undefined} style={{ color: one.kind ? `var(--cf-code-${one.kind})` : undefined, background: changed ? word : undefined, borderRadius: changed ? 2 : undefined }}>
        {one.text}
      </span>
    );
  });
}
