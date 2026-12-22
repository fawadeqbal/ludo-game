import { describe, expect, it } from "vitest";

import { linkProblem } from "./app-download";

describe("linkProblem", () => {
  it("takes the newest-release link and a plain APK link", () => {
    expect(linkProblem("https://github.com/fawadeqbal/game-night-app/releases/latest", true)).toBeUndefined();
    expect(linkProblem("https://github.com/fawadeqbal/game-night-app/releases/download/v1.0.0/app.apk", true)).toBeUndefined();
    expect(linkProblem(" https://example.com/app.apk ", true)).toBeUndefined();
  });
  it("needs a link only when the download is on", () => {
    expect(linkProblem("", false)).toBeUndefined();
    expect(linkProblem("", true)).toMatch(/Add the download link/);
  });
  it("refuses links that aren't https or have spaces", () => {
    expect(linkProblem("http://example.com/app.apk", false)).toMatch(/https/);
    expect(linkProblem("https://example.com/my app.apk", false)).toMatch(/spaces/);
    expect(linkProblem("javascript:alert(1)", false)).toMatch(/https/);
  });
  it("points out GitHub pages that aren't the app", () => {
    expect(linkProblem("https://github.com/fawadeqbal/game-night-app", true)).toMatch(/releases\/latest/);
    expect(linkProblem("https://github.com/fawadeqbal/game-night-app/releases", true)).toMatch(/releases\/latest/);
    expect(linkProblem("https://github.com/fawadeqbal/game-night-app/releases/tag/v1.0.0", true)).toMatch(/releases\/latest/);
  });
});
