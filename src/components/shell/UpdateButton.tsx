import { ArrowDownToLine } from "lucide-react";
import { buttonClass } from "../common/Button";
import { Spinner } from "../common/Spinner";
import { useLanguageStore, useT } from "../../state/languageStore";
import { useUpdateStore } from "../../state/updateStore";

/** There when there is a newer version, and nothing otherwise. */
export function UpdateButton({ className = "" }: { className?: string }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const { version, done, install } = useUpdateStore();
  if (!version) return null;
  const percent = new Intl.NumberFormat(language, { style: "percent" }).format(done ?? 0);
  return (
    <button type="button" disabled={done !== null} aria-busy={done !== null} onClick={() => void install()} className={buttonClass({ variant: "primary", className: `tabular-nums disabled:opacity-100 ${className}` })}>
      {done === null ? <ArrowDownToLine size={13} aria-hidden /> : <Spinner size={13} plain />}
      {done === null ? t("update.to", { version }) : done < 1 ? t("update.coming", { percent }) : t("update.installing")}
    </button>
  );
}
