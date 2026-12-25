/** The interface's one colour, picked by the user. `neutral` is the ground's own ink. */
export type Accent = "neutral" | `#${string}`;

export const ACCENTS: { id: Accent; name: "neutral" | "blue" | "teal" | "green" | "yellow" | "orange" | "red" | "violet" | "pink" }[] = [
  { id: "neutral", name: "neutral" },
  { id: "#2f6bff", name: "blue" },
  { id: "#0e9aa7", name: "teal" },
  { id: "#1f9d55", name: "green" },
  { id: "#eab308", name: "yellow" },
  { id: "#f2701d", name: "orange" },
  { id: "#e23d3d", name: "red" },
  { id: "#7c5cff", name: "violet" },
  { id: "#e64a9b", name: "pink" },
];

export function parseAccent(value: string | null | undefined): Accent {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? (value.toLowerCase() as Accent) : "neutral";
}

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const hex = (color: Rgb) => `#${color.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;

function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** The colour, moved towards `ink` only as far as `ratio` against `ground` asks. */
function readable(color: string, ground: string, ink: string, ratio: number, steps = 20): string {
  const [from, to] = [rgb(color), rgb(ink)];
  for (let step = 0; step <= steps; step++) {
    const mixed = hex(from.map((channel, at) => channel + ((to[at] - channel) * step) / steps) as Rgb);
    if (contrast(mixed, ground) >= ratio) return mixed;
  }
  return ink;
}

/** The ground, moved towards the colour until it stands out from itself by `ratio`. A fixed share of the
 *  colour would not do: a quarter of a blue is a tint on white and nothing on black. */
const tint = (color: string, ground: string, ratio: number) => readable(ground, ground, color, ratio, 100);

/** What an accent paints with on a ground: any colour picked stays legible on white and on black. */
export function accentColors(accent: Accent, ground: { surface: string; text: string }) {
  const ink = accent === "neutral" ? ground.text : accent;
  const dark = luminance(ground.surface) < 0.5;
  // A colour as dark as the ground has to be lifted before it can tint it.
  const visible = readable(ink, ground.surface, ground.text, 3);
  const soft = tint(visible, ground.surface, dark ? 1.6 : 1.18);
  const tab = tint(visible, ground.surface, dark ? 1.75 : 1.24);
  if (accent === "neutral") return { text: ground.text, fill: ground.text, onFill: ground.surface, soft, tab };
  // A colour white almost reads on is taken down the little it needs; the rest carry black.
  const white = contrast(accent, "#ffffff") >= 3.9;
  // Enough to see a button's edge.
  const fill = readable(white ? readable(accent, "#ffffff", "#000000", 4.5) : accent, ground.surface, ground.text, 1.6);
  return {
    // It is also written on its own tint.
    text: readable(accent, soft, ground.text, 4.5),
    fill,
    onFill: contrast(fill, "#ffffff") >= 4.5 ? "#ffffff" : "#000000",
    soft,
    tab,
  };
}

export function applyAccent(accent: Accent, ground: { surface: string; text: string }) {
  const root = document.documentElement.style;
  const { text, fill, onFill, soft, tab } = accentColors(accent, ground);
  root.setProperty("--cf-accent", text);
  root.setProperty("--cf-accent-fill", fill);
  root.setProperty("--cf-on-accent", onFill);
  root.setProperty("--cf-accent-soft", soft);
  root.setProperty("--cf-tab", tab);
}
