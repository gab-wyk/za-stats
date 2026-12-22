import type { Point } from "../lib/geo";

/** A circle of radius m around p as a 96-point polygon (equirectangular: fine at 1 km). */
export function circle(p: Point, m: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const dLat = m / 111_320;
  const dLon = m / (111_320 * Math.cos((p.lat * Math.PI) / 180));
  const ring: [number, number][] = [];
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * 2 * Math.PI;
    ring.push([p.lon + dLon * Math.cos(a), p.lat + dLat * Math.sin(a)]);
  }
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
}

export function pinElement(letter?: string): HTMLElement {
  const pin = document.createElement("div");
  pin.className = letter ? "spot-pin spot-pin-letter" : "spot-pin";
  pin.setAttribute("aria-hidden", "true");
  if (letter) pin.textContent = letter;
  return pin;
}
