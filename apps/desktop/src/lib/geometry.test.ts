import { describe, expect, it } from "vitest";
import { parseKeyboardLayoutV1, ContractValidationError } from "./contracts";
import { cssBoxCenter, keyCssBox, normalizedToPixel, pixelToNormalized } from "./geometry";
import { loadCanonicalQwertyLayout } from "./keyboardLayout";

describe("keyboard geometry", () => {
  it("maps centers and dimensions to CSS percentages", () => {
    const box = keyCssBox(0.5, 0.5, 0.2, 0.1);
    expect(box.left).toBeCloseTo(40);
    expect(box.top).toBeCloseTo(45);
    expect(box.width).toBeCloseTo(20);
    expect(box.height).toBeCloseTo(10);
    const center = cssBoxCenter(box);
    expect(center.x).toBeCloseTo(0.5);
    expect(center.y).toBeCloseTo(0.5);
  });

  it("round-trips pixel mapping for the keyboard plane", () => {
    const { px, py } = normalizedToPixel(0.25, 0.75, 10, 20, 400, 200);
    expect(px).toBeCloseTo(110);
    expect(py).toBeCloseTo(170);
    const back = pixelToNormalized(px, py, 10, 20, 400, 200);
    expect(back.x).toBeCloseTo(0.25);
    expect(back.y).toBeCloseTo(0.75);
  });

  it("loads canonical fixture with coordinate_system and stable key geometry", () => {
    const layout = loadCanonicalQwertyLayout();
    expect(layout.schema_version).toBe(1);
    expect(layout.coordinate_system.space).toBe("normalized_top_left");
    expect(layout.keys.length).toBeGreaterThan(20);

    for (const key of layout.keys) {
      const box = keyCssBox(key.x, key.y, key.width, key.height);
      const center = cssBoxCenter(box);
      expect(center.x).toBeCloseTo(key.x);
      expect(center.y).toBeCloseTo(key.y);
      expect(box.width / 100).toBeCloseTo(key.width);
      expect(box.height / 100).toBeCloseTo(key.height);
    }
  });

  it("rejects layouts missing coordinate_system", () => {
    expect(() =>
      parseKeyboardLayoutV1({
        schema_version: 1,
        layout_id: "broken",
        layout_version: 1,
        keys: [{ id: "a", label: "A", x: 0.5, y: 0.5, width: 0.1, height: 0.1 }],
      }),
    ).toThrow(ContractValidationError);
  });

  it("rejects non-finite key geometry", () => {
    expect(() =>
      parseKeyboardLayoutV1({
        schema_version: 1,
        layout_id: "broken",
        layout_version: 1,
        coordinate_system: { space: "normalized_top_left", min: 0, max: 1 },
        keys: [{ id: "a", label: "A", x: Number.NaN, y: 0.5, width: 0.1, height: 0.1 }],
      }),
    ).toThrow(ContractValidationError);
  });
});
