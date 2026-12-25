import { useState } from "react";
import { FileQuestion } from "lucide-react";
import { buttonClass } from "../common/Button";
import { EmptyState } from "../common/EmptyState";
import { bytes, imageType } from "../../lib/fileStatus";
import * as git from "../../lib/tauri/commands";
import { useLoaded } from "../../lib/useLoaded";
import { run } from "../../state/repoStore";
import { complain } from "../../state/actions";
import { useLanguageStore, useT } from "../../state/languageStore";
import type { FileSide } from "../../types/domain";

export function Side({ path, title, side }: { path: string; title: string; side: FileSide }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const type = imageType(path);
  const [size, setSize] = useState("");
  return (
    <figure className="flex min-h-0 min-w-0 flex-1 flex-col">
      <figcaption className="flex h-8 shrink-0 items-center gap-2 border-b border-[var(--cf-border)] px-3 text-[12px]">
        <span className="font-medium">{title}</span>
        <span className="text-[var(--cf-text-muted)]">{side.exists ? [bytes(side.size, language), size].filter(Boolean).join(" · ") : t("diff.absent")}</span>
        {side.lfs && <span className="rounded bg-[var(--cf-hover)] px-1.5 text-[11px]">LFS{side.lfs.downloaded ? "" : ` · ${t("lfs.notHere")}`}</span>}
      </figcaption>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[repeating-conic-gradient(var(--cf-hover)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-4">
        {type && side.data ? (
          <img
            src={`data:${type};base64,${side.data}`}
            alt={title}
            onLoad={(event) => {
              const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
              setSize(w ? `${w} × ${h}` : "");
            }}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          side.exists && <span className="rounded bg-[var(--cf-surface)] px-2 py-1 text-[12px] text-[var(--cf-text-muted)]">{t(type ? "diff.tooBig" : "diff.noPreview")}</span>
        )}
      </div>
    </figure>
  );
}

/** What is not text: as pictures when it is one, and by its size when it is not. */
export function BinaryDiff({ path, file, oldFile, from, to, stamp, titles }: { path: string; file: string; oldFile: string; from: string | null; to: string | null; stamp: string; titles?: [string, string] }) {
  const t = useT();
  const none: FileSide = { exists: false, size: 0, data: null, lfs: null };
  const { data, error } = useLoaded(`sides ${path} ${file} ${from} ${to}`, stamp, () =>
    Promise.all([from ? git.gitFileSide(path, oldFile, from) : none, to ? git.gitFileSide(path, file, to) : none]),
  );
  if (error) return <EmptyState icon={FileQuestion} title={String(error)} />;
  if (!data) return null;
  const missing = data.some((one) => one.lfs && !one.lfs.downloaded);
  return (
    <div className="flex h-full flex-col">
      {missing && (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--cf-border)] px-3 py-2 text-[12.5px]">
          <p className="flex-1">{t("lfs.pointer")}</p>
          <button type="button" className={buttonClass({ size: "sm" })} onClick={() => void run(path, "lfs", () => git.gitLfsPull(path), (failure, code) => complain(path, failure, code))}>{t("lfs.pull")}</button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 divide-x divide-[var(--cf-border)]">
        <Side path={oldFile} title={titles?.[0] ?? t("diff.before")} side={data[0]} />
        <Side path={file} title={titles?.[1] ?? t("diff.after")} side={data[1]} />
      </div>
    </div>
  );
}
