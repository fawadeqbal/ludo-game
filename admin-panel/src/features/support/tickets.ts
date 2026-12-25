/** What the panel calls things in a support ticket, and the small rules of its pages. The database checks everything again (0087_support_tickets.sql). */

export type TicketTopic = "account" | "coins" | "game" | "bug" | "player" | "other";
export type TicketStatus = "open" | "in_progress" | "waiting" | "resolved" | "closed";
export type TicketPriority = "low" | "normal" | "high" | "urgent";

export const TOPIC_NAMES: Record<TicketTopic, string> = {
  account: "Account",
  coins: "Coins and items",
  game: "A game",
  bug: "Something broken",
  player: "Another player",
  other: "Something else",
};
export const STATUS_NAMES: Record<TicketStatus, string> = { open: "New", in_progress: "In progress", waiting: "Waiting for player", resolved: "Resolved", closed: "Closed" };
export const STATUS_TONE = { open: "warn", in_progress: "primary", waiting: "info", resolved: "ok", closed: "neutral" } as const;
export const PRIORITY_NAMES: Record<TicketPriority, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };
export const PRIORITY_TONE = { urgent: "bad", high: "warn", normal: "neutral", low: "outline" } as const;

export const LIMITS = { body: 2000, pictures: 3 } as const;

export interface TicketMessage {
  id: number;
  side: "player" | "staff";
  kind: "message" | "note" | "status" | "assigned";
  body: string;
  files: string[];
  authorId: string | null;
  author: string | null;
  at: string;
}

export const isDone = (s: TicketStatus) => s === "resolved" || s === "closed";

/** What happened, in the middle of the talk: "Resolved by Sara". */
export function eventText(m: Pick<TicketMessage, "side" | "kind" | "body" | "author">): string {
  const who = m.side === "player" ? "the player" : m.author;
  const by = who ? ` by ${who}` : "";
  if (m.kind === "assigned") return m.body ? (m.body === m.author ? `${m.body} took this ticket` : `Given to ${m.body}${by}`) : `Put back for anyone${by}`;
  if (m.body === "resolved") return `Marked as solved${by}`;
  // Closing by itself, a week after it was solved, has nobody's name on it.
  if (m.body === "closed") return who ? `Closed${by}` : "Closed after 7 days without a message";
  if (m.body === "reopened") return `Opened again${by}`;
  return `Changed to ${STATUS_NAMES[m.body as TicketStatus]?.toLowerCase() ?? m.body}${by}`;
}

/** Written by the same person soon after, so it needs no name of its own. */
export const follows = (before: TicketMessage | undefined, m: TicketMessage) =>
  !!before && before.kind === m.kind && before.side === m.side && before.authorId === m.authorId && new Date(m.at).getTime() - new Date(before.at).getTime() < 10 * 60_000;

/** Has the player looked since the last answer? */
export function isSeenByPlayer(messages: TicketMessage[], playerSeenAt: string | null): boolean {
  const last = messages.findLast((m) => m.kind === "message");
  return last?.side === "staff" && !!playerSeenAt && new Date(playerSeenAt) >= new Date(last.at);
}

export type NextStep = "resolve" | "close" | "reopen";

/** What someone who may close tickets can do with one now. */
export const nextSteps = (s: TicketStatus): NextStep[] => (s === "closed" ? ["reopen"] : s === "resolved" ? ["reopen", "close"] : ["resolve", "close"]);

/** The longest side of a picture from the panel. The text on a screenshot stays readable. */
export const PICTURE_SIDE = 1600;
export const PICTURE_MAX_BYTES = 4 * 1024 * 1024;
export const PICK_MAX_BYTES = 20 * 1024 * 1024;

/** How large a w × h picture is saved. Never larger than it was. */
export function fitted(w: number, h: number, side = PICTURE_SIDE) {
  const scale = Math.min(1, side / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Why a picked file can't be sent, or undefined. */
export function pictureProblem(f: { type: string; size: number }, already: number): string | undefined {
  if (already >= LIMITS.pictures) return `Up to ${LIMITS.pictures} pictures with a message.`;
  if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return "Choose a JPG, PNG or WebP picture.";
  if (f.size > PICK_MAX_BYTES) return "That picture is over 20 MB. Choose a smaller one.";
  return undefined;
}
