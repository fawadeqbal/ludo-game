import { describe, expect, it } from "vitest";

import { lookLabel, whyLabel } from "./catalog";

describe("whyLabel", () => {
  it("reads staff gifts with their note", () => {
    expect(whyLabel("admin:Sorry about the bug")).toEqual({ kind: "admin", label: "From the team", detail: "Sorry about the bug" });
    expect(whyLabel("admin:").detail).toBeUndefined();
  });
  it("names looks and items", () => {
    expect(whyLabel("buy:dice:ruby").detail).toBe("Ruby dice");
    expect(whyLabel("box:box_gold").detail).toBe("Golden box");
  });
  it("reads stash entries like the reward itself", () => {
    expect(whyLabel("stash:season:2026-11:gold").label).toBe("Season reward");
  });
  it("names a training prize", () => {
    expect(whyLabel("training:1").label).toBe("Training prize");
  });
  it("tells the Daily Shot's bonus from the day's coins", () => {
    expect(whyLabel("shot:day")).toEqual({ kind: "shot", label: "Daily Shot", detail: undefined });
    expect(whyLabel("shot:week").detail).toBe("7 days in a row");
  });
  it("keeps unknown reasons as they are", () => {
    expect(whyLabel("mystery").label).toBe("mystery");
  });
});

describe("lookLabel", () => {
  it("falls back to the id for looks it doesn't know", () => {
    expect(lookLabel("frame:gold")).toBe("Gold frame");
    expect(lookLabel("dice:newone")).toBe("newone dice");
  });
});
