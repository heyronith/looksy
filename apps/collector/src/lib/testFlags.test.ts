import { describe, expect, it } from "vitest";
import { resolveTestFlags, scaledMs } from "./testFlags";

describe("resolveTestFlags debug (06.0f)", () => {
  it("enables debug only when ?debug=1", () => {
    expect(resolveTestFlags({ search: "" }).debug).toBe(false);
    expect(resolveTestFlags({ search: "?foo=1" }).debug).toBe(false);
    expect(resolveTestFlags({ search: "?debug=1" }).debug).toBe(true);
    expect(resolveTestFlags({ search: "?debug=0" }).debug).toBe(false);
    expect(
      resolveTestFlags({ search: "?debug=1&accept=1" }).debug,
    ).toBe(true);
  });
});

describe("resolveTestFlags acceptance switches (06.0f)", () => {
  it("ignores accept and timeScale in production (no VITE_ACCEPTANCE)", () => {
    const flags = resolveTestFlags({
      search: "?accept=1&timeScale=0.05",
      viteAcceptance: undefined,
      viteTimeScale: "0.05",
    });
    expect(flags.acceptance).toBe(false);
    expect(flags.timeScale).toBe(1);
  });

  it("ignores accept/timeScale when VITE_ACCEPTANCE is not exactly 1", () => {
    const flags = resolveTestFlags({
      search: "?accept=1&timeScale=0.05",
      viteAcceptance: "0",
    });
    expect(flags.acceptance).toBe(false);
    expect(flags.timeScale).toBe(1);
  });

  it("honors accept and timeScale only in acceptance builds", () => {
    const off = resolveTestFlags({
      search: "",
      viteAcceptance: "1",
      viteTimeScale: "0.05",
    });
    expect(off.acceptance).toBe(false);
    // Env time scale applies in acceptance builds even without ?accept=
    expect(off.timeScale).toBe(0.05);

    const on = resolveTestFlags({
      search: "?accept=1&timeScale=0.1",
      viteAcceptance: "1",
    });
    expect(on.acceptance).toBe(true);
    expect(on.timeScale).toBe(0.1);

    const defaultScale = resolveTestFlags({
      search: "?accept=1",
      viteAcceptance: "1",
    });
    expect(defaultScale.acceptance).toBe(true);
    expect(defaultScale.timeScale).toBe(0.05);
  });

  it("clamps timeScale to [0.01, 1] in acceptance builds", () => {
    expect(
      resolveTestFlags({
        search: "?timeScale=0",
        viteAcceptance: "1",
      }).timeScale,
    ).toBe(1);
    expect(
      resolveTestFlags({
        search: "?timeScale=2",
        viteAcceptance: "1",
      }).timeScale,
    ).toBe(1);
    expect(
      resolveTestFlags({
        search: "?timeScale=0.01",
        viteAcceptance: "1",
      }).timeScale,
    ).toBe(0.01);
  });
});

describe("scaledMs", () => {
  it("applies timeScale", () => {
    const flags = resolveTestFlags({
      search: "?accept=1&timeScale=0.05",
      viteAcceptance: "1",
    });
    expect(scaledMs(1000, flags)).toBe(50);
  });
});
