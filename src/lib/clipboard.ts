import { isTypingTarget } from "./keys";
import { translate } from "../state/languageStore";
import { pushErrorToast, useToastStore } from "../state/toastStore";

/** Text to the clipboard. WebKit allows `navigator.clipboard` only inside what it counts as a user
 *  gesture; a copy that runs a tick later is refused there and goes the older way. */
export async function writeClipboardText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    const field = document.createElement("textarea");
    field.value = text;
    field.style.cssText = "position:fixed;opacity:0";
    const focused = document.activeElement;
    document.body.append(field);
    field.select();
    const copied = document.execCommand("copy");
    field.remove();
    if (focused instanceof HTMLElement) focused.focus();
    if (!copied) throw error;
  }
}

/** Copies and says so: for what has no place of its own to say it, as an entry of a menu. A button says
 *  it on itself (`CopyButton`). */
export async function copyText(text: string): Promise<void> {
  try {
    await writeClipboardText(text);
  } catch (error) {
    return pushErrorToast(error);
  }
  const short = text.length <= 120 && !text.includes("\n");
  useToastStore.getState().pushToast(short ? translate("common.copiedThis", { text: /^[0-9a-f]{40,64}$/.test(text) ? text.slice(0, 7) : text }) : translate("common.copied"), "success", { key: "copied", lifetimeMs: 2500 });
}

const PATCH = /^(diff --git |--- \S|Index: |From [0-9a-f]{40} )/m;

/** A patch pasted where there is nothing to write in is asked to be applied. */
export function onPatchPasted(take: (text: string) => void): () => void {
  const elsewhere = () => !isTypingTarget(document.activeElement) && !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]');
  const paste = (event: ClipboardEvent) => {
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!elsewhere() || !PATCH.test(text) || !/^(@@ |GIT binary patch|(new|deleted) file mode|rename from )/m.test(text)) return;
    event.preventDefault();
    take(text);
  };
  // WebKit offers no pasting outside a field unless the page says that it knows what to do with it.
  const before = (event: Event) => elsewhere() && event.preventDefault();
  document.addEventListener("paste", paste);
  document.addEventListener("beforepaste", before);
  return () => {
    document.removeEventListener("paste", paste);
    document.removeEventListener("beforepaste", before);
  };
}
