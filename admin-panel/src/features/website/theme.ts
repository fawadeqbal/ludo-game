/** The boards the website can wear, for the swatches: [name, felt, felt2]. The colours the website uses are worked out in site/lib/theme.mjs, and theme.test.ts keeps the two in step. */
export const BOARDS = {
  classic: ["Classic red", "#9b1b2e", "#c42a40"],
  midnight: ["Midnight", "#12121f", "#2a2a4a"],
  emerald: ["Emerald", "#0f5a33", "#1a7946"],
  ocean: ["Ocean", "#0d3f6b", "#1a6aa8"],
  royal: ["Royal purple", "#3d145e", "#6a2a9a"],
  wood: ["Wood", "#6b4220", "#916333"],
  sunset: ["Sunset", "#6e1f3a", "#b5483e"],
  sakura: ["Sakura", "#6a1f45", "#a8406e"],
  desert: ["Desert", "#6e3c14", "#95581f"],
  arctic: ["Arctic", "#0f4458", "#1e6c8b"],
  galaxy: ["Galaxy", "#140c30", "#3a2780"],
  arcade: ["Arcade", "#080818", "#1c1c48"],
  onyx: ["Royal Onyx", "#0f0e13", "#2b2832"],
  mughal: ["Mughal Garden", "#0b4232", "#16684b"],
  truck: ["Truck Art", "#6f0b32", "#a81249"],
} as const;

export type SiteBoard = keyof typeof BOARDS;
export type SiteMode = "light" | "dark" | "auto";
export interface SiteLook {
  board: SiteBoard;
  mode: SiteMode;
}

export const MODES: { value: SiteMode; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "auto", label: "Like the visitor's phone" },
];

/** The website in a theme that isn't saved yet: only the tab that opens it shows it. */
export const tryUrl = (site: string, look: SiteLook) => `${site}/?${new URLSearchParams({ theme: look.board, mode: look.mode, notrack: "1" })}`;
