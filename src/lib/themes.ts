/** The two grounds, for the accent to be told apart on (`lib/accent.ts`). The page's colours live in
 *  `styles/theme.css`. */
export interface Ground {
  surface: string;
  text: string;
}

export const DARK: Ground = { surface: "#000000", text: "#f5f5f5" };
export const LIGHT: Ground = { surface: "#ffffff", text: "#0a0a0a" };
