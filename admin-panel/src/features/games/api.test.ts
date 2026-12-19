import { describe, expect, it } from "vitest";

import { parseCoins, shortCoins } from "./api";

describe("coin amounts", () => {
  it("reads what staff type", () => {
    expect(parseCoins("2500")).toBe(2500);
    expect(parseCoins("2,500")).toBe(2500);
    expect(parseCoins("2.5k")).toBe(2500);
    expect(parseCoins("1M")).toBe(1_000_000);
    expect(parseCoins("5 million")).toBe(5_000_000);
    expect(parseCoins("0")).toBeNull();
    expect(parseCoins("200m")).toBeNull();
    expect(parseCoins("abc")).toBeNull();
  });
  it("writes short amounts like the game", () => {
    expect(shortCoins(100)).toBe("100");
    expect(shortCoins(25_000)).toBe("25K");
    expect(shortCoins(2_500_000)).toBe("2.5M");
    expect(shortCoins(1_250)).toBe("1,250");
  });
});
