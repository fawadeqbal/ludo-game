import { describe, expect, it } from "vitest";

import { clampCrop, cropSquare, fileProblem, linkProblem, moved, slugFrom, slugProblem, startCrop } from "./team";

describe("page address", () => {
  it("comes from the name", () => {
    expect(slugFrom("Haroon Iqbal")).toBe("haroon-iqbal");
    expect(slugFrom("  O'Neil,  Jr. ")).toBe("o-neil-jr");
    expect(slugFrom("فواد")).toBe("");
    expect(slugFrom("a".repeat(59) + " bc")).toBe("a".repeat(59));
  });
  it("is checked", () => {
    expect(slugProblem("haroon-iqbal", [])).toBeUndefined();
    expect(slugProblem("haroon-iqbal", ["haroon-iqbal"])).toMatch(/Someone else/);
    for (const bad of ["", "A", "a--b", "-a", "a/b", "a b"]) expect(slugProblem(bad, [])).toBeTruthy();
  });
});

describe("links and files", () => {
  it("takes https links with a name", () => {
    expect(linkProblem({ label: "Site", url: "https://example.com" })).toBeUndefined();
    expect(linkProblem({ label: "", url: "https://example.com" })).toMatch(/name/);
    expect(linkProblem({ label: "Site", url: "javascript:alert(1)" })).toMatch(/https/);
  });
  it("takes pictures up to 20 MB", () => {
    expect(fileProblem({ type: "image/png", size: 5e6 })).toBeUndefined();
    expect(fileProblem({ type: "image/svg+xml", size: 10 })).toMatch(/JPG/);
    expect(fileProblem({ type: "image/jpeg", size: 3e7 })).toMatch(/20 MB/);
  });
});

describe("cropping", () => {
  it("starts with the whole short side", () => {
    expect(cropSquare(1000, 1000, startCrop(1000, 1000))).toEqual({ left: 0, top: 0, size: 1000 });
    expect(cropSquare(2000, 1000, startCrop(2000, 1000))).toEqual({ left: 500, top: 0, size: 1000 });
    const tall = cropSquare(1000, 2000, startCrop(1000, 2000));
    expect(tall.size).toBe(1000);
    expect(tall.top).toBeCloseTo(300);
  });
  it("never leaves the picture", () => {
    for (const c of [{ x: -5, y: 9, zoom: 1 }, { x: 0, y: 0, zoom: 3 }, { x: 1, y: 1, zoom: 99 }]) {
      const s = cropSquare(640, 480, c);
      expect(s.left).toBeGreaterThanOrEqual(-1e-6);
      expect(s.top).toBeGreaterThanOrEqual(-1e-6);
      expect(s.left + s.size).toBeLessThanOrEqual(640 + 1e-6);
      expect(s.top + s.size).toBeLessThanOrEqual(480 + 1e-6);
    }
    expect(clampCrop(100, 100, { x: 0.5, y: 0.5, zoom: 0 }).zoom).toBe(1);
  });
});

describe("moving", () => {
  it("swaps neighbours and stops at the ends", () => {
    expect(moved(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(moved(["a", "b"], "a", -1)).toEqual(["a", "b"]);
    expect(moved(["a", "b"], "x", 1)).toEqual(["a", "b"]);
  });
});
