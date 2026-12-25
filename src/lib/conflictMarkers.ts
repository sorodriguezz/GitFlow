/**
 * Conflict markers, as the editor reads and settles them. The result is the file as it will be
 * written, markers included until each one is settled, so every choice is an edit of the text: what
 * was typed by hand and what the buttons do can never disagree.
 *
 * Both styles are read: git's own and diff3, which has the common ancestor too. A block has to be
 * whole and in order; a stray `=======`, such as the underline of a heading, is left alone.
 */

export interface ConflictBlock {
  /** First and last line, from zero, markers included. */
  from: number;
  to: number;
  /** The lines of each side, from the first to the one after the last. */
  ours: [number, number];
  base: [number, number] | null;
  theirs: [number, number];
}

export type Choice = "ours" | "theirs" | "ours-theirs" | "theirs-ours";

/** Line ends stay on their lines: a file that mixes them keeps each as it was. */
const split = (text: string) => text.split("\n");

function isMarker(line: string, char: string): boolean {
  const bare = line.endsWith("\r") ? line.slice(0, -1) : line;
  // Seven and no more: an eighth is somebody's text.
  return bare.startsWith(char.repeat(7)) && (bare.length === 7 || bare[7] === " ");
}

export function parseConflicts(text: string): ConflictBlock[] {
  const lines = split(text);
  const blocks: ConflictBlock[] = [];
  for (let from = 0; from < lines.length; from++) {
    if (!isMarker(lines[from], "<")) continue;
    let base = -1;
    let middle = -1;
    let to = -1;
    for (let i = from + 1; i < lines.length; i++) {
      if (middle < 0 && isMarker(lines[i], "<")) break;
      if (middle < 0 && base < 0 && isMarker(lines[i], "|")) base = i;
      else if (middle < 0 && isMarker(lines[i], "=")) middle = i;
      else if (middle >= 0 && isMarker(lines[i], ">")) {
        to = i;
        break;
      }
    }
    if (to < 0) continue;
    blocks.push({ from, to, ours: [from + 1, base < 0 ? middle : base], base: base < 0 ? null : [base + 1, middle], theirs: [middle + 1, to] });
    from = to;
  }
  return blocks;
}

export const linesOf = (text: string, [from, to]: [number, number]): string[] => split(text).slice(from, to);

/** The text with one block settled; everything else, exactly as it was. */
export function settle(text: string, block: ConflictBlock, choice: Choice): string {
  const lines = split(text);
  const side = { ours: lines.slice(...block.ours), theirs: lines.slice(...block.theirs) };
  const chosen = choice.split("-").flatMap((one) => side[one as "ours" | "theirs"]);
  return [...lines.slice(0, block.from), ...chosen, ...lines.slice(block.to + 1)].join("\n");
}
