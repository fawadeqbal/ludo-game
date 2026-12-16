import { describe, expect, it } from "vitest";
import { format } from "./format";

describe("format.short", () => {
  it("keeps exact numbers below a million", () => {
    expect(format.short(0)).toBe("0");
    expect(format.short(106568)).toBe("106,568");
    expect(format.short(999999)).toBe("999,999");
  });
  it("shortens millions, billions and trillions, rounding down", () => {
    expect(format.short(1_000_000)).toBe("1M");
    expect(format.short(1_999_999)).toBe("1.9M");
    expect(format.short(34_560_000)).toBe("34.5M");
    expect(format.short(106_568_000)).toBe("106M");
    expect(format.short(1_250_000_000)).toBe("1.2B");
    expect(format.short(5e12)).toBe("5T");
    expect(format.short(-2_500_000)).toBe("-2.5M");
    expect(format.signedShort(2_500_000)).toBe("+2.5M");
    expect(format.short(null)).toBe("—");
  });
});
