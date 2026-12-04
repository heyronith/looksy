import { describe, expect, it } from "vitest";
import {
  coverLayout,
  mirrorDisplayX,
  videoNormToDisplay,
} from "./previewGeometry";

describe("previewGeometry cover mapping", () => {
  it("maps 16:9 video into a 16:9 display without crop offset", () => {
    const video = { width: 1280, height: 720 };
    const display = { width: 640, height: 360 };
    const layout = coverLayout(video, display);
    expect(layout.offsetX).toBeCloseTo(0);
    expect(layout.offsetY).toBeCloseTo(0);
    const center = videoNormToDisplay(0.5, 0.5, video, display);
    expect(center.x).toBeCloseTo(320);
    expect(center.y).toBeCloseTo(180);
  });

  it("crops a 4:3 video inside a 16:9 display (vertical cover crop)", () => {
    const video = { width: 640, height: 480 }; // 4:3
    const display = { width: 640, height: 360 }; // 16:9 box
    const layout = coverLayout(video, display);
    // scale = max(640/640, 360/480) = 1 → content 640×480, offsetY = (360-480)/2 = -60
    expect(layout.scale).toBeCloseTo(1);
    expect(layout.contentWidth).toBeCloseTo(640);
    expect(layout.contentHeight).toBeCloseTo(480);
    expect(layout.offsetX).toBeCloseTo(0);
    expect(layout.offsetY).toBeCloseTo(-60);

    const top = videoNormToDisplay(0.5, 0, video, display);
    const mid = videoNormToDisplay(0.5, 0.5, video, display);
    expect(top.x).toBeCloseTo(320);
    expect(top.y).toBeCloseTo(-60);
    expect(mid.y).toBeCloseTo(180);
  });

  it("crops a 16:9 video inside a taller 4:3-ish display", () => {
    const video = { width: 1280, height: 720 };
    const display = { width: 400, height: 400 };
    const layout = coverLayout(video, display);
    // scale = max(400/1280, 400/720) = 400/720
    expect(layout.scale).toBeCloseTo(400 / 720);
    expect(layout.offsetY).toBeCloseTo((400 - 720 * (400 / 720)) / 2);
    const top = videoNormToDisplay(0.5, 0, video, display);
    expect(top.x).toBeCloseTo(200);
  });

  it("mirrors display X around the preview center", () => {
    expect(mirrorDisplayX(100, 640)).toBe(540);
    expect(mirrorDisplayX(320, 640)).toBe(320);
  });
});
