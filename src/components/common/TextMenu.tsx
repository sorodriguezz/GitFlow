import { useEffect, useState } from "react";
import { ClipboardPaste, Copy, Scissors, TextSelect } from "lucide-react";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { onTextMenu } from "../../lib/browserManners";
import { copyText } from "../../lib/clipboard";
import { pasteIntoPage } from "../../lib/tauri/commands";
import { useT } from "../../state/languageStore";
import { errorText, pushErrorToast } from "../../state/toastStore";

const FIELD = 'textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="range"]):not([type="color"]):not([type="file"]), [contenteditable="true"]';

interface Field {
  focus: () => void;
  selectAll: () => void;
  /** Something is selected, and may be shown. */
  copies: boolean;
  writable: boolean;
}

function fieldAt(node: Element): Field | null {
  const element = node.closest<HTMLElement>(FIELD);
  if (!element) return null;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    // `null` for the kinds that do not say (numbers, e-mails): let the command decide.
    const range = element.selectionStart === null || element.selectionStart !== element.selectionEnd;
    return {
      focus: () => element.focus(),
      selectAll: () => element.select(),
      copies: range && element.type !== "password",
      writable: !element.readOnly && !element.disabled,
    };
  }
  return {
    focus: () => element.focus(),
    selectAll: () => void document.execCommand("selectAll"),
    copies: !(window.getSelection()?.isCollapsed ?? true),
    writable: true,
  };
}

async function paste(): Promise<void> {
  if (await pasteIntoPage()) return;
  if (document.execCommand("paste")) return;
  document.execCommand("insertText", false, await navigator.clipboard.readText());
}

/** Cut, copy and paste with the right button, wherever there is text and no menu of its own. */
export function TextMenu() {
  const t = useT();
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  useEffect(
    () =>
      onTextMenu((event) => {
        if (!(event.target instanceof Element)) return;
        const field = fieldAt(event.target);
        const show = (items: MenuItem[]) => setMenu({ x: event.clientX, y: event.clientY, items });
        if (field) {
          const act = (run: () => unknown) => () => {
            field.focus();
            void Promise.resolve(run()).catch((e: unknown) => pushErrorToast(errorText(e)));
          };
          show([
            ...(field.writable ? [{ label: t("app.edit.cut"), icon: Scissors, disabled: !field.copies, onClick: act(() => document.execCommand("cut")) }] : []),
            { label: t("app.edit.copy"), icon: Copy, disabled: !field.copies, onClick: act(() => document.execCommand("copy")) },
            ...(field.writable ? [{ label: t("app.edit.paste"), icon: ClipboardPaste, onClick: act(paste) }] : []),
            { label: t("app.edit.selectAll"), icon: TextSelect, separated: true, onClick: act(field.selectAll) },
          ]);
          return;
        }
        const selection = window.getSelection();
        const text = selection?.toString() ?? "";
        if (!text || !selection?.containsNode(event.target, true)) return;
        show([{ label: t("app.edit.copy"), icon: Copy, onClick: () => void copyText(text) }]);
      }),
    [t],
  );

  return menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />;
}
