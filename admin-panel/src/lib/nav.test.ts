import { describe, expect, it } from "vitest";

import { isActive, NAV } from "./nav";

const item = (href: string) => NAV.flatMap((g) => g.items).find((i) => i.href === href)!;

describe("isActive", () => {
  it("matches with or without the trailing slash", () => {
    expect(isActive("/team/", item("/team"))).toBe(true);
    expect(isActive("/team", item("/team"))).toBe(true);
  });
  it("lights the most specific item only", () => {
    expect(isActive("/team/roles/", item("/team"))).toBe(false);
    expect(isActive("/team/roles/", item("/team/roles"))).toBe(true);
  });
  it("keeps Staff lit on a staff member's page", () => {
    expect(isActive("/team/member/", item("/team"))).toBe(true);
  });
  it("only lights the dashboard on /", () => {
    expect(isActive("/", item("/"))).toBe(true);
    expect(isActive("/audit/", item("/"))).toBe(false);
  });
});

describe("players nav", () => {
  it("lights Players on a player's page", () => {
    expect(isActive("/players/view/", item("/players"))).toBe(true);
    expect(isActive("/team/", item("/players"))).toBe(false);
  });
});
