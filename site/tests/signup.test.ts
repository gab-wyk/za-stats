import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireResponsibleParty, responsibleParty, signupTarget, SIGNUP_LISTS } from "../src/lib/signup";

describe("privacy responsible party (1R)", () => {
  const named = { PUBLIC_RESPONSIBLE_PARTY: "A. Owner", PUBLIC_RESPONSIBLE_CONTACT: "owner@example.org" };
  it("needs both a name and a contact", () => {
    expect(responsibleParty(named)).toEqual({ name: "A. Owner", contact: "owner@example.org" });
    expect(responsibleParty({ PUBLIC_RESPONSIBLE_PARTY: "A. Owner" })).toBeNull();
    expect(responsibleParty({ PUBLIC_RESPONSIBLE_PARTY: " ", PUBLIC_RESPONSIBLE_CONTACT: "x" })).toBeNull();
  });
  it("collects nothing, and needs no party, when no sign-up target is set", () => {
    expect(signupTarget({})).toBeNull();
    expect(signupTarget({ PUBLIC_SIGNUP_EMAIL: "waitlist@za-stats.invalid" })).toBeNull();
    // The deploy workflow with no owner variables: it must build.
    expect(requireResponsibleParty({ ZASTATS_RELEASE: "1", PUBLIC_SIGNUP_URL: "" })).toBeNull();
  });
  it("fails any build that sets a sign-up target without naming the party", () => {
    expect(() => requireResponsibleParty({ PUBLIC_SIGNUP_URL: "https://forms.example/x" })).toThrow(
      /responsible party/,
    );
    expect(() => requireResponsibleParty({ PUBLIC_SIGNUP_EMAIL: "lists@example.org" })).toThrow(
      /responsible party/,
    );
    expect(requireResponsibleParty({ ...named, PUBLIC_SIGNUP_URL: "https://forms.example/x" })?.name).toBe(
      "A. Owner",
    );
  });
  it("says what the list is for", () => {
    expect(SIGNUP_LISTS.alerts.forArea("Sea Point", "Cape Town")).toContain("Sea Point");
  });
});

/** scripts/check-release.mjs on a two-page fixture site: both deploy paths. */
describe("check-release: sign-up only with a named party", () => {
  const site = (pages: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "zastats-release-"));
    for (const [p, html] of Object.entries(pages)) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), html);
    }
    mkdirSync(join(dir, "map"), { recursive: true });
    writeFileSync(join(dir, "map", "index.html"), "<title>Map</title>");
    return dir;
  };
  const run = (dir: string, env: Record<string, string> = {}) =>
    spawnSync(process.execPath, ["scripts/check-release.mjs", dir], {
      env: { PATH: process.env.PATH ?? "", ...env },
      encoding: "utf8",
    });
  const noCollect = "<p data-no-collection>za-stats collects no personal information</p>";
  const named = "<p data-responsible-party>A. Owner</p><section data-lists></section>";
  const box = '<section class="signup" data-signup="alerts"><form></form></section>';

  it("passes with no owner variables and no sign-up box", () => {
    const r = run(site({ "index.html": "<title>Home</title>", "privacy/index.html": noCollect }));
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
  it("fails a sign-up box without a named party", () => {
    const r = run(site({ "index.html": `<title>Home</title>${box}`, "privacy/index.html": noCollect }));
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/responsible party/);
  });
  it("fails a sign-up target in the environment without a named party", () => {
    const r = run(site({ "index.html": "<title>Home</title>", "privacy/index.html": noCollect }), {
      PUBLIC_SIGNUP_URL: "https://forms.example/x",
    });
    expect(r.status).toBe(1);
  });
  it("fails any .invalid address", () => {
    const r = run(
      site({ "index.html": '<a href="mailto:x@za-stats.invalid">x</a>', "privacy/index.html": noCollect }),
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/\.invalid/);
  });
  it("passes a sign-up box once the party is named", () => {
    const r = run(site({ "index.html": `<title>Home</title>${box}`, "privacy/index.html": named }));
    expect(r.status).toBe(0);
  });
});
