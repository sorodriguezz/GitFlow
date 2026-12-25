import { useState, type PointerEvent } from "react";
import { buttonClass } from "../common/Button";
import { useT } from "../../state/languageStore";
import { ask, type Anchor } from "../../state/promptStore";
import { patch } from "../../state/repoStore";
import { usePath } from "../../state/useRepo";

/** Lines of a file chosen by their numbers, to see where they come from. */
export function useLinesPicked(file: string, rev: string, count: number) {
  const t = useT();
  const path = usePath();
  const [range, setRange] = useState<[number, number] | null>(null);
  const [low, high] = range ? [Math.min(...range), Math.max(...range)] : [0, 0];
  const see = (from: number, to: number) => patch(path, { centre: { kind: "lines", path: file, rev, from, to } });

  const press = (event: PointerEvent, line: number) => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (event.shiftKey && range) return setRange([range[0], line]);
    if (range && low === line && high === line) return setRange(null);
    setRange([line, line]);
    const move = (e: globalThis.PointerEvent) => {
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-line]");
      if (over) setRange([line, Number(over.dataset.line)]);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  /** The same from the keyboard, or for many: by their numbers. */
  const askWhich = async (anchor: Anchor) => {
    const check = (value: string) => (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= count ? null : t("lines.wrong", { n: count }));
    const answer = await ask({
      anchor, title: t("lines.history"), confirmLabel: t("lines.see"),
      fields: [{ id: "from", label: t("lines.from"), initial: range ? String(low) : "", check }, { id: "to", label: t("lines.to"), initial: range ? String(high) : "", check }],
    });
    if (!answer) return;
    const [a, b] = [Number(answer.values.from), Number(answer.values.to)];
    see(Math.min(a, b), Math.max(a, b));
  };

  const number = (line: number, className: string) => (
    <span
      data-line={line}
      onPointerDown={(event) => press(event, line)}
      className={`shrink-0 cursor-pointer select-none text-right text-[11px] text-[var(--cf-text-faint)] hover:text-[var(--cf-text)] ${className} ${line >= low && line <= high ? "!bg-[var(--cf-accent-fill)] !text-[var(--cf-on-accent)]" : ""}`}
    >
      {line}
    </span>
  );
  const bar = range && (
    <div role="status" className="flex h-10 shrink-0 items-center gap-2 border-t border-[var(--cf-border)] px-3 text-[12.5px]">
      <span className="flex-1">{t("lines.picked", { n: high - low + 1, from: low, to: high })}</span>
      <button type="button" className={buttonClass({ variant: "ghost", size: "sm" })} onClick={() => setRange(null)}>{t("diff.unpick")}</button>
      <button type="button" className={buttonClass({ variant: "primary", size: "sm" })} onClick={() => see(low, high)}>{t("lines.see")}</button>
    </div>
  );
  return { number, bar, askWhich };
}
