/** The letter git itself gives a change, and its colour. The letter says it without the colour. */
const LETTERS: Record<string, [string, string]> = {
  added: ["A", "var(--cf-success)"],
  untracked: ["U", "var(--cf-success)"],
  modified: ["M", "var(--cf-warning)"],
  deleted: ["D", "var(--cf-danger)"],
  renamed: ["R", "var(--cf-blue)"],
  copied: ["C", "var(--cf-blue)"],
  typechange: ["T", "var(--cf-warning)"],
  conflicted: ["!", "var(--cf-danger)"],
};
export const statusMark = (status: string): { letter: string; color: string } => {
  const [letter, color] = LETTERS[status] ?? ["M", "var(--cf-warning)"];
  return { letter, color };
};

export function bytes(size: number, language: string): string {
  const units = ["B", "KB", "MB", "GB"];
  let at = 0;
  let value = size;
  while (value >= 1024 && at < units.length - 1) {
    value /= 1024;
    at++;
  }
  return `${value.toLocaleString(language, { maximumFractionDigits: at && value < 100 ? 1 : 0 })} ${units[at]}`;
}

const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", ico: "image/x-icon", avif: "image/avif", svg: "image/svg+xml" };
export const imageType = (path: string): string | null => IMAGES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? null;
