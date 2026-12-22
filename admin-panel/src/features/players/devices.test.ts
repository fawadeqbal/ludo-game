import { describe, expect, it } from "vitest";

import { deviceMemory, deviceName, deviceSystem, deviceVersion } from "./devices";

describe("device words", () => {
  it("names the maker once", () => {
    expect(deviceName({ platform: "android", brand: "samsung", model: "SM-A546E" })).toBe("Samsung SM-A546E");
    expect(deviceName({ platform: "android", brand: "Redmi", model: "Redmi Note 12" })).toBe("Redmi Note 12");
    expect(deviceName({ platform: "ios", brand: "Apple", model: "iPhone 15 Pro" })).toBe("iPhone 15 Pro");
    expect(deviceName({ platform: "android", brand: null, model: null })).toBe("Android phone");
  });
  it("leaves out what the phone didn't say", () => {
    expect(deviceSystem({ platform: "android", os: null })).toBe("Android");
    expect(deviceVersion({ version: "1.4.1", build: "38" })).toBe("1.4.1 (38)");
    expect(deviceVersion({ version: null, build: "38" })).toBe("—");
    expect(deviceMemory(7680)).toBe("7.5 GB");
    expect(deviceMemory(null)).toBe("—");
  });
});
