import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { BOARDS, tryUrl } from "./theme";

describe("the website's theme", () => {
  it("has the same boards and colours as the website", () => {
    const source = readFileSync(resolve(process.cwd(), "../site/lib/theme.mjs"), "utf8");
    const rows = [...source.matchAll(/^ {2}(\w+): \['([^']+)', '(#\w{6})', '(#\w{6})'/gm)].map((m) => [m[1], [m[2], m[3], m[4]]]);
    expect(Object.fromEntries(rows)).toEqual(BOARDS);
  });
  it("opens the website in a theme without counting the visit", () => {
    expect(tryUrl("https://example.com", { board: "midnight", mode: "auto" })).toBe("https://example.com/?theme=midnight&mode=auto&notrack=1");
  });
});
