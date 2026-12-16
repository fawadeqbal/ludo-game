import { expect, test } from "vitest";
import { readFileSync } from "fs";
import { parseBuiltIn } from "@/features/app/api";
test("reads the game's lines", () => {
  const l = parseBuiltIn(readFileSync("../js/i18n.js", "utf8"));
  expect(l.length).toBeGreaterThan(200);
  expect(l.find((x) => x.en === "Not now")?.ur).toBe("ابھی نہیں");
  expect(l.find((x) => x.en === "That's your own code. Share it with friends instead")).toBeUndefined();
  expect(l.some((x) => x.en.includes("'"))).toBe(true);
});
