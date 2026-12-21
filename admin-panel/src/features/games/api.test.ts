import { describe, expect, it } from "vitest";

import { lookFor, looksInUse, looksProblem, parseCoins, shortCoins, type GameSettings, type TableLook } from "./api";

describe("coin amounts", () => {
  it("reads what staff type", () => {
    expect(parseCoins("2500")).toBe(2500);
    expect(parseCoins("2,500")).toBe(2500);
    expect(parseCoins("2.5k")).toBe(2500);
    expect(parseCoins("1M")).toBe(1_000_000);
    expect(parseCoins("5 million")).toBe(5_000_000);
    expect(parseCoins("0")).toBeNull();
    expect(parseCoins("200m")).toBe(200_000_000);
    expect(parseCoins("5b")).toBe(5_000_000_000);
    expect(parseCoins("2.5 billion")).toBe(2_500_000_000);
    expect(parseCoins("1t")).toBe(1_000_000_000_000);
    expect(parseCoins("9007199254740991")).toBe(Number.MAX_SAFE_INTEGER);
    expect(parseCoins("9007199254740992")).toBeNull();
    expect(parseCoins("abc")).toBeNull();
  });
  it("writes short amounts like the game", () => {
    expect(shortCoins(100)).toBe("100");
    expect(shortCoins(25_000)).toBe("25K");
    expect(shortCoins(2_500_000)).toBe("2.5M");
    expect(shortCoins(1_250)).toBe("1,250");
  });
});

const L = (coins: number, name: string, c1 = "#112233"): TableLook => ({ coins, name, tagline: "", c1, c2: "#000000", icon: "" });
const looks = [L(100, "Harbour Club"), L(1000, "Velvet Room"), L(50, "Garden Café")];

describe("named tables", () => {
  it("finds the look a table wears", () => {
    expect(lookFor(looks, 100)?.name).toBe("Harbour Club");
    expect(lookFor(looks, 999)?.name).toBe("Harbour Club");
    expect(lookFor(looks, 5_000)?.name).toBe("Velvet Room");
    expect(lookFor(looks, 10)?.name).toBe("Garden Café");
  });
  it("checks the list like the database does", () => {
    expect(looksProblem(looks)).toBeNull();
    expect(looksProblem([])).toMatch(/at least one/);
    expect(looksProblem([L(10, "A"), L(10, "B")])).toMatch(/Two tables start at 10/);
    expect(looksProblem([L(10, "Hall"), L(20, " hall ")])).toMatch(/Two tables are called/);
    expect(looksProblem([L(10, "A", "red")])).toMatch(/Pick both colours/);
    expect(looksProblem([L(10, "")])).toMatch(/name of 1 to 24/);
    expect(looksProblem([{ ...L(10, "A"), icon: "<b>" }])).toMatch(/one emoji/);
  });
  it("shows where each look is used and flags twins", () => {
    const g = { title: "Double six", tables: [{ coins: 100, on: true }, { coins: 500, on: true }, { coins: 5000, on: false }], tfees: [{ coins: 1000, on: true }] } as GameSettings;
    const { use, twins } = looksInUse(looks, [g]);
    expect(use.get(100)?.map((x) => x.coins)).toEqual([100, 500]);
    expect(use.get(1000)).toEqual([{ game: "Double six", what: "fee", coins: 1000 }]);
    expect(twins).toEqual(["Double six: the 100 and 500 tables are both Harbour Club."]);
  });
});
