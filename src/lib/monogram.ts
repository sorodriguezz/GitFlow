/** Two letters that stand for a workspace where there is no room for its name. */
export function monogram(name: string): string {
  const words = name.split(/[\s._\-/]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}

/** One for each name, in order. Two that would read the same differ in the second letter while there is one to use. */
export function monograms(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const first = monogram(name);
    const letters = [...name.toUpperCase().replace(/[\s._\-/]+/g, "")];
    const own = [first, ...letters.slice(1).map((letter) => letters[0] + letter)].find((one) => !taken.has(one)) ?? first;
    taken.add(own);
    return own;
  });
}
