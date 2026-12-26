import { describe, expect, it } from "vitest";

import { eventText, fitted, follows, isSeenByPlayer, nextSteps, pictureProblem, type TicketMessage } from "./tickets";

const message = (m: Partial<TicketMessage>): TicketMessage => ({ id: 1, side: "staff", kind: "message", body: "Hi", files: [], authorId: "sara", author: "Sara", at: "2026-12-25T10:00:00Z", ...m });

describe("what happened", () => {
  it("names who did it", () => {
    expect(eventText(message({ kind: "status", body: "resolved" }))).toBe("Marked as solved by Sara");
    expect(eventText(message({ kind: "status", body: "resolved", side: "player", author: "Ali" }))).toBe("Marked as solved by the player");
    expect(eventText(message({ kind: "status", body: "closed", author: null }))).toBe("Closed after 7 days without a message");
    expect(eventText(message({ kind: "assigned", body: "Omar" }))).toBe("Given to Omar by Sara");
    expect(eventText(message({ kind: "assigned", body: "Sara" }))).toBe("Sara took this ticket");
    expect(eventText(message({ kind: "assigned", body: "" }))).toBe("Put back for anyone by Sara");
  });
});

describe("the talk", () => {
  it("names a person once for messages close together", () => {
    const first = message({});
    expect(follows(first, message({ at: "2026-12-25T10:05:00Z" }))).toBe(true);
    expect(follows(first, message({ at: "2026-12-25T10:20:00Z" }))).toBe(false);
    expect(follows(first, message({ kind: "note" }))).toBe(false);
    expect(follows(first, message({ authorId: "omar" }))).toBe(false);
    expect(follows(undefined, first)).toBe(false);
  });
  it("says seen only for the last answer, and never for a note", () => {
    const talk = [message({ side: "player" }), message({ at: "2026-12-25T10:05:00Z" }), message({ kind: "note", at: "2026-12-25T10:09:00Z" })];
    expect(isSeenByPlayer(talk, "2026-12-25T10:06:00Z")).toBe(true);
    expect(isSeenByPlayer(talk, "2026-12-25T10:04:00Z")).toBe(false);
    expect(isSeenByPlayer([...talk, message({ side: "player", at: "2026-12-25T10:10:00Z" })], "2026-12-25T10:11:00Z")).toBe(false);
    expect(isSeenByPlayer([], null)).toBe(false);
  });
});

describe("the next step", () => {
  it("fits the stage", () => {
    expect(nextSteps("open")).toEqual(["resolve", "close"]);
    expect(nextSteps("resolved")).toEqual(["reopen", "close"]);
    expect(nextSteps("closed")).toEqual(["reopen"]);
  });
});

describe("pictures", () => {
  it("get smaller, never larger", () => {
    expect(fitted(1080, 2400)).toEqual({ width: 720, height: 1600 });
    expect(fitted(300, 200)).toEqual({ width: 300, height: 200 });
  });
  it("up to three, and only pictures", () => {
    expect(pictureProblem({ type: "image/png", size: 10 }, 0)).toBeUndefined();
    expect(pictureProblem({ type: "image/png", size: 10 }, 3)).toMatch(/Up to 3/);
    expect(pictureProblem({ type: "image/gif", size: 10 }, 0)).toMatch(/JPG/);
    expect(pictureProblem({ type: "image/png", size: 21 * 1024 * 1024 }, 0)).toMatch(/20 MB/);
  });
});
