/**
 * Names the game shows for items, looks and wallet entries (from js/app.js).
 * The database keeps only ids; the panel shows these names next to them.
 * Anything new or unknown falls back to its id, so a stale copy never breaks a page.
 */
export const ITEM_NAMES: Record<string, string> = {
  boost: "Coin boost",
  reroll: "Challenge swap",
  freeze: "Streak freeze",
  dice_reroll: "Dice re-roll",
  box_lucky: "Lucky box",
  box_gold: "Golden box",
  box_diamond: "Diamond box",
};

export const KIND_NAMES: Record<string, string> = { dice: "Dice", theme: "Board", frame: "Frame", title: "Title", sound: "Sounds", stickers: "Sticker pack" };

const LOOKS: Record<string, Record<string, string>> = {
  dice: { classic: "Classic", ruby: "Ruby", ocean: "Ocean", emerald: "Emerald", marble: "Marble", ice: "Ice", midnight: "Midnight", candy: "Candy", neon: "Neon", wood: "Oak", gold: "Gold", galaxy: "Galaxy", lava: "Lava" },
  theme: { classic: "Red felt", emerald: "Green felt", ocean: "Blue felt", midnight: "Midnight", sunset: "Sunset", royal: "Royal purple", sakura: "Sakura", desert: "Desert", arctic: "Arctic", wood: "Wooden table", galaxy: "Galaxy", arcade: "Arcade" },
  frame: { none: "No frame", silver: "Silver", ice: "Ice", neon: "Neon", gold: "Gold", rainbow: "Rainbow", fire: "Fire", loyal: "Loyal", champion: "Champion" },
  title: { none: "No title", rookie: "Rookie", regular: "Regular", veteran: "Veteran", winner: "Winner", royalty: "Dice royalty", loyal: "Loyal", finalist: "Finalist", champion: "Champion", collector: "Collector", roller: "High roller", legend: "Legend" },
  sound: { classic: "Settings pack", arcade: "Arcade", chimes: "Chimes" },
  stickers: { party: "Party pack", royal: "Royal pack" },
};

export const itemName = (id: string) => ITEM_NAMES[id] ?? id;
export const lookName = (kind: string, id: string) => LOOKS[kind]?.[id] ?? id;
/** "dice:ruby" → "Ruby dice" */
export const lookLabel = (key: string) => {
  const [kind, id] = key.split(":");
  return `${lookName(kind, id)} ${(KIND_NAMES[kind] ?? kind).toLowerCase()}`;
};

const WHY: Record<string, string> = {
  game: "Game",
  game_boost: "Game (boosted)",
  challenge: "Daily challenge",
  all_challenges: "All challenges done",
  daily: "Daily reward",
  calendar: "Monthly calendar",
  buy: "Bought a look",
  item: "Bought an item",
  swap: "Challenge swap",
  stake: "Stake",
  pot: "Won the pot",
  refund: "Refund",
  fee: "Tournament fee",
  prize: "Tournament prize",
  champion: "Champion prize",
  season: "Season reward",
  level: "Level reward",
  topup: "Free top-up",
  exchange: "Gems to coins",
  lucky: "Lucky dice",
  stash: "From the stash",
  activity: "Activity",
  shop: "Shop offer",
  gift: "Free gift",
  training: "Training prize",
  shot: "Daily Shot",
  reroll: "Dice re-roll",
  referral: "Invite reward",
  invited: "Invite gift",
  box: "Opened a box",
  admin: "From the team",
  other: "Other",
};

/** A wallet entry's reason ("game:ABCDEF", "admin:Sorry about the bug") as staff read it. */
export function whyLabel(why: string): { label: string; detail?: string; kind: string } {
  const raw = why.startsWith("stash:") ? why.slice(6) : why;
  const [kind, ...rest] = raw.split(":");
  const detail = rest.join(":");
  if (kind === "admin") return { kind, label: WHY.admin, detail: detail || undefined };
  if (kind === "buy" && rest.length === 2) return { kind, label: WHY.buy, detail: lookLabel(rest.join(":")) };
  if (kind === "calendar" && rest[1]) return { kind, label: WHY.calendar, detail: `Day ${rest[1]}` };
  if (kind === "shot") return { kind, label: WHY.shot, detail: detail === "week" ? "7 days in a row" : undefined };
  if ((kind === "item" || kind === "box") && rest[0]) return { kind, label: WHY[kind], detail: itemName(rest[0]) };
  return { kind, label: WHY[kind] ?? why, detail: detail || undefined };
}

/** Daily challenges, as the game words them (CH in js/app.js). The goal is part of the text, so it can't change. */
export const CHALLENGE_NAMES: Record<string, string> = {
  play3: "Play 3 games",
  win2: "Win 2 games",
  dsix2: "Hit 2 double sixes",
  lastroll: "Win a chase on your last roll",
  chain1: "Roll a double six and keep the chain",
  score20: "Score 20 or more in one roll",
  ladders3: "Climb 3 ladders in Snakes and ladders",
  snakewin: "Win a game of Snakes and ladders",
};
export const challengeName = (id: string) => CHALLENGE_NAMES[id] ?? id;

/** How a look is earned instead of bought. */
const NEEDS: Record<string, string> = {
  w10: "Win 10 games",
  w50: "Win 50 games",
  g25: "Play 25 games",
  g100: "Play 100 games",
  loyal: "7-day daily streak",
  final: "Reach a tournament final",
  champ: "Win a tournament",
  own12: "Own 12 bought looks",
};
export const needName = (need: string | null) => (need && need !== "gems" ? (NEEDS[need] ?? need) : null);

/** What an activity counts, in the time it runs (a day, a week, or all time for milestones). */
export const METRIC_NAMES: Record<string, string> = {
  games: "Games played",
  wins: "Games won",
  dice: "Double six games",
  snakes: "Snakes and ladders games",
  carrom: "Carrom games",
  dsix: "Double sixes rolled",
  stakes: "Games with a stake",
  pots: "Pots won",
  daily: "Daily rewards claimed",
  lucky: "Lucky dice plays",
  level: "Level reached",
  friends: "Friends",
  titles: "Tournaments won",
  streak: "Best daily streak",
  referrals: "Friends invited who played",
};
export const metricName = (m: string) => METRIC_NAMES[m] ?? m;
