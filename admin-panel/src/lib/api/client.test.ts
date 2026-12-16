import { describe, expect, it } from "vitest";

import { toApiError, toCsv } from "./client";

describe("toApiError", () => {
  it("maps a missing permission to a forbidden error", () => {
    const e = toApiError({ code: "42501", message: "You don't have access to this", hint: "players.ban" });
    expect(e.status).toBe(403);
    expect(e.isForbidden).toBe(true);
    expect(e.details).toEqual({ permission: "players.ban" });
  });
  it("tells non-staff apart", () => {
    expect(toApiError({ code: "42501", message: "x", hint: "not_staff" }).code).toBe("NOT_STAFF");
  });
  it("treats a missing sign-in as 401", () => {
    expect(toApiError({ code: "28000", message: "Sign in first" }).status).toBe(401);
    expect(toApiError({ code: "PGRST301", message: "JWT expired" }).status).toBe(401);
  });
  it("keeps the database's own message for bad input", () => {
    const e = toApiError({ code: "22023", message: "Price must be 1 or more" });
    expect(e.status).toBe(422);
    expect(e.message).toBe("Price must be 1 or more");
  });
  it("reports a network failure", () => {
    expect(toApiError({ message: "Failed to fetch" }).code).toBe("NETWORK");
  });
});

describe("toCsv", () => {
  it("quotes cells that need it", () => {
    expect(toCsv([{ a: "x", b: 'say "hi", ok' }])).toBe('a,b\nx,"say ""hi"", ok"');
  });
  it("is empty for no rows", () => {
    expect(toCsv([])).toBe("");
  });
});
