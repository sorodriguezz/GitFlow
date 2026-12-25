/** The filled background of the active item of a segmented control. Sits behind its label. */
export function ActivePill({ className = "", style }: { layoutId?: string; className?: string; style?: React.CSSProperties }) {
  return (
    <span
      aria-hidden
      style={style}
      className={`pointer-events-none absolute inset-0 rounded-md bg-[var(--cf-control)] shadow-[var(--cf-shadow-lift),0_0_0_1px_var(--cf-border)] dark:bg-[#222222] ${className}`}
    />
  );
}

/** The rule under the active tab of an underlined strip. */
export function ActiveUnderline(_: { layoutId?: string }) {
  return <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[var(--cf-accent-fill)]" />;
}
