import { describe, expect, it } from "vitest";
import { atZoom } from "../src/scripts/mapstyle";
import { GLOW_LEGEND } from "../src/scripts/nightglow";

describe("the map's keys", () => {
  it("draws a key as strongly as the layer is at that zoom", () => {
    const stops = [5, 0.9, 13, 0.5];
    expect(atZoom(stops, 3)).toBe(0.9);
    expect(atZoom(stops, 9)).toBeCloseTo(0.7);
    expect(atZoom(stops, 13)).toBeCloseTo(0.5);
    expect(atZoom(stops, 18)).toBe(0.5);
  });
  it("starts the lights key where light starts being drawn", () => {
    expect(GLOW_LEGEND[0]![0]).toBe(0);
    expect(GLOW_LEGEND.at(-1)![0]).toBe(1);
  });
});
