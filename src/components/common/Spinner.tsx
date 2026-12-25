import { LoaderCircle } from "lucide-react";

/** `plain` is the colour of the text around it: inside a filled button the accent is the ground. */
export function Spinner({ size = 13, plain = false }: { size?: number; plain?: boolean }) {
  return <LoaderCircle size={size} aria-hidden className={`shrink-0 animate-spin motion-reduce:animate-none ${plain ? "" : "text-[var(--cf-accent)]"}`} />;
}
