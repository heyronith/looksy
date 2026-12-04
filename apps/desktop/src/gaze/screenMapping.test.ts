import { describe, expect, it } from "vitest";
import {
  assessDisplayPolicy,
  calibrationToSameWindowKeyboard,
  mapToDesktopGlobal,
  mapToFloatingKeyboard,
  meanKeyWidthPx,
  resolveKeyboardPlaneElement,
  settingsCssToKeyboard,
} from "./screenMapping";

describe("screenMapping", () => {
  it("maps calibration → same-window keyboard without clamping overshoot", () => {
    const cal = { left: 0, top: 0, width: 1000, height: 500 };
    const kb = { left: 100, top: 400, width: 800, height: 200 };
    const onKey = calibrationToSameWindowKeyboard({ x: 0.5, y: 0.5 }, cal, kb)!;
    expect(onKey.x).toBeCloseTo((500 - 100) / 800);
    expect(onKey.y).toBeCloseTo((250 - 400) / 200);
    expect(onKey.y).toBeLessThan(0);

    const overshoot = settingsCssToKeyboard({ x: 950, y: 650 }, kb);
    expect(overshoot.x).toBeGreaterThan(1);
    expect(overshoot.y).toBeGreaterThan(1);
  });

  it("resolves .keyboard-plane rather than the outer wrapper", () => {
    const plane = { id: "plane" } as unknown as HTMLElement;
    const wrapper = { id: "wrapper" } as unknown as HTMLElement;
    const root = {
      querySelector: (sel: string) => {
        if (sel.includes("keyboard-plane")) return plane;
        return wrapper;
      },
    } as unknown as ParentNode;
    expect(resolveKeyboardPlaneElement(root)).toBe(plane);
    expect(resolveKeyboardPlaneElement(root)).not.toBe(wrapper);
  });

  it("computes mean key width in CSS pixels from plane width", () => {
    const kb = { left: 0, top: 0, width: 1000, height: 300 };
    expect(meanKeyWidthPx([{ width: 0.08 }, { width: 0.1 }], kb)).toBeCloseTo(90);
    expect(meanKeyWidthPx([{ width: 0.08 }], null)).toBeNull();
  });

  it("marks floating keyboard and desktop-global mapping unsupported", () => {
    expect(mapToFloatingKeyboard().supported).toBe(false);
    expect(mapToDesktopGlobal().supported).toBe(false);
  });

  it("rejects extended / multi-origin displays", () => {
    expect(assessDisplayPolicy({ width: 1920, height: 1080, isExtended: true }).supported).toBe(
      false,
    );
    expect(
      assessDisplayPolicy({ width: 1920, height: 1080, availLeft: -1920, availTop: 0 })
        .supported,
    ).toBe(false);
    expect(assessDisplayPolicy({ width: 1920, height: 1080 }).supported).toBe(true);
  });
});
