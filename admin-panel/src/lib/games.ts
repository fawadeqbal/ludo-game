/** Game Night's games (js/games/*.js → id and title). */
export const GAME_TITLES: Record<string, string> = {
  double_six: "Double six dice",
  snakes: "Snakes and ladders",
  carrom: "Carrom",
  kat: "Kat",
};

export const gameTitle = (id: string | null | undefined) => (id ? (GAME_TITLES[id] ?? id.replace(/_/g, " ")) : "—");
