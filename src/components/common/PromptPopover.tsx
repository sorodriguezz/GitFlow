import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismissOnOutside } from "../../lib/useDismissOnOutside";
import { useReturnFocus } from "../../lib/useFocusTrap";
import { useTriggerCloses } from "../../lib/useTriggerCloses";
import { usePromptStore, type Anchor, type Ask as Request } from "../../state/promptStore";
import { buttonClass } from "./Button";
import { Checkbox } from "./Checkbox";
import { fieldClass, popoverClass } from "./recipes";

const GAP = 10;
const EDGE = 8;
/** What is this near the top is a strip of the window: the question opens under it, not over its neighbours. */
const STRIPS = 130;

const rectOf = (anchor: Anchor) =>
  "getBoundingClientRect" in anchor ? anchor.getBoundingClientRect() : new DOMRect(anchor.x - GAP, anchor.y, 0, 0);

/** Asks for a name beside what was pressed: with one field, one line. It is as wide as what is written
 *  needs, so that a long name is read whole. Enter takes it; Escape, or a press anywhere else, leaves
 *  everything as it was. */
export function PromptPopover() {
  const request = usePromptStore((s) => s.request);
  // One per question: the answer to the last one is not where the next starts.
  return request && <Ask key={request.n} {...request} />;
}

function Ask({ title, anchor, fields, toggles = [], confirmLabel }: Request) {
  const respond = usePromptStore((s) => s.respond);
  const panel = useRef<HTMLFormElement>(null);
  const first = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((one) => [one.id, one.initial ?? ""])));
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(toggles.map((one) => [one.id, one.initial])));
  const [rect] = useState(() => rectOf(anchor));
  const [size, setSize] = useState({ width: 0, height: 0 });
  const cancel = useCallback(() => respond(null), [respond]);

  useReturnFocus();
  useTriggerCloses([panel], rect);
  useDismissOnOutside(true, cancel, [panel]);
  useLayoutEffect(() => {
    first.current?.focus();
    if (!fields[0]?.long) first.current?.select();
  }, []);
  // It grows with what is written and with what is wrong with it.
  useLayoutEffect(() => {
    const box = panel.current;
    if (box && (box.offsetWidth !== size.width || box.offsetHeight !== size.height)) setSize({ width: box.offsetWidth, height: box.offsetHeight });
  });

  const compact = fields.length === 1 && !fields[0].long && toggles.length === 0 && !title;
  const trimmed = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, fields.find((one) => one.id === key)?.raw && value.trim() ? value : value.trim()]));
  const wrong = fields.map((one) => (trimmed[one.id] ? (one.check?.(trimmed[one.id]) ?? null) : null));
  const ready = fields.every((one, i) => !wrong[i] && (one.optional || trimmed[one.id]));
  const { width, height } = size;
  const below = rect.height > 0 && rect.bottom < STRIPS;
  const fits = rect.right + GAP + width + EDGE <= window.innerWidth;
  const left = Math.max(EDGE, Math.min(below ? rect.left : fits ? rect.right + GAP : rect.left - GAP - width, window.innerWidth - width - EDGE));
  const top = Math.max(EDGE, Math.min(below ? rect.bottom + 6 : (rect.top + rect.bottom - height) / 2, window.innerHeight - height - EDGE));

  // With more than one, what each is for has to be readable once it is filled.
  const named = fields.length > 1;
  const inputs = fields.map((one, i) => one.long ? (
    <textarea
      key={one.id}
      ref={i === 0 ? first : undefined}
      value={values[one.id]}
      aria-label={one.label}
      placeholder={one.label}
      rows={Math.min(14, Math.max(4, values[one.id].split("\n").length + 1))}
      onChange={(event) => setValues({ ...values, [one.id]: event.target.value })}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        event.stopPropagation();
        panel.current?.requestSubmit();
      }}
      spellCheck={!one.raw}
      wrap={one.raw ? "off" : undefined}
      className={`block max-w-full resize-none rounded-md border border-[var(--cf-field-border)] bg-[var(--cf-field)] px-2.5 py-2 leading-relaxed outline-none ${one.raw ? "h-64 w-[560px] font-mono text-[12px]" : "w-[480px] text-[13px]"}`}
    />
  ) : (
    <div key={one.id} className="grid min-w-0 flex-1">
      {named && <span aria-hidden className="pb-1 text-[12px] text-[var(--cf-text-muted)]">{one.label}</span>}
      {/* What is written, unseen: it gives the field its width. */}
      <span aria-hidden className={`invisible col-start-1 ${named ? "row-start-2" : "row-start-1"} h-0 min-w-0 overflow-hidden whitespace-pre border border-transparent pl-2.5 text-[13px] ${one.options ? "pr-9" : "pr-4"}`}>{values[one.id] || one.label}</span>
      <input
        ref={i === 0 ? first : undefined}
        value={values[one.id]}
        aria-label={one.label}
        aria-invalid={wrong[i] !== null || undefined}
        placeholder={named ? undefined : one.label}
        spellCheck={false}
        autoComplete="off"
        list={one.options ? `${id}-${one.id}` : undefined}
        onChange={(event) => setValues({ ...values, [one.id]: event.target.value })}
        className={fieldClass({ size: "lg", className: `col-start-1 ${named ? "row-start-2" : "row-start-1"} w-full` })}
      />
      {one.options && (
        <datalist id={`${id}-${one.id}`}>
          {one.options.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      )}
      {wrong[i] && <p className="max-w-[340px] px-0.5 pt-1.5 text-[12px] leading-snug text-[var(--cf-danger)]">{wrong[i]}</p>}
    </div>
  ));
  const go = (
    <button type="submit" disabled={!ready} className={buttonClass({ variant: "primary", size: "lg" })}>
      {confirmLabel}
    </button>
  );

  return createPortal(
    <form
      ref={panel}
      role="dialog"
      aria-label={title ?? fields[0]?.label}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) respond({ values: trimmed, toggles: on });
      }}
      style={{ position: "fixed", left, top, width: "max-content", minWidth: compact ? 320 : 360, maxWidth: "min(620px, calc(100vw - 16px))" }}
      className={`cf-fade-in z-[9999] flex ${compact ? "items-start gap-2 !p-2" : "flex-col gap-2.5 !p-3.5"} ${popoverClass}`}
    >
      {title && <p className="max-w-[560px] break-words text-[13px] font-medium">{title}</p>}
      {inputs}
      {toggles.map((one) => (
        <label key={one.id} className="flex min-h-6 cursor-pointer items-center gap-2 text-[12.5px]">
          <Checkbox checked={on[one.id]} onChange={(next) => setOn({ ...on, [one.id]: next })} />
          {one.label}
        </label>
      ))}
      {compact ? go : <div className="mt-0.5 flex justify-end">{go}</div>}
    </form>,
    document.body,
  );
}
