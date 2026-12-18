/**
 * The home page map: South Africa, and a tap anywhere opens that spot on /place/.
 * The search box beside it is scripts/search.ts.
 */
import { inSouthAfrica } from "../lib/geo";
import { placeHref } from "../lib/paths";
import { maplibre, palette } from "./areamap";
import { buildStyle } from "./mapstyle";

const SA: [[number, number], [number, number]] = [
  [16.3, -35.0],
  [33.0, -22.0],
];

export async function initHomeMap(): Promise<void> {
  const box = document.getElementById("home-map");
  if (!box) return;
  try {
    const ml = await maplibre();
    const card = document.querySelector<HTMLElement>(".home-card");
    const wide = window.matchMedia("(min-width: 50rem)").matches;
    // Keep the country clear of the search card: beside it on wide screens, below it on phones.
    const cardBox = card?.getBoundingClientRect();
    const padding = wide
      ? { top: 40, bottom: 60, right: 80, left: Math.round((cardBox?.right ?? 460) + 24) }
      : { top: Math.round((cardBox?.bottom ?? 260) + 16), bottom: 70, left: 12, right: 12 };
    const map = new ml.Map({
      container: box,
      style: buildStyle(palette()),
      bounds: SA,
      fitBoundsOptions: { padding },
      minZoom: 3.5,
      maxBounds: [
        [8, -40],
        [40, -16],
      ],
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    // On phones the search card covers the top of the map, so the zoom buttons sit at the bottom.
    map.addControl(new ml.NavigationControl({ showCompass: false }), wide ? "top-right" : "bottom-right");
    map.getCanvas().style.cursor = "crosshair";
    map.on("click", (e) => {
      const p = { lat: e.lngLat.lat, lon: e.lngLat.lng };
      if (!inSouthAfrica(p)) return;
      // Show where the pin lands before the next page opens.
      const pin = document.createElement("div");
      pin.className = "spot-pin";
      pin.setAttribute("aria-hidden", "true");
      new ml.Marker({ element: pin, anchor: "bottom" }).setLngLat(e.lngLat).addTo(map);
      location.assign(placeHref(p));
    });
  } catch (err) {
    console.warn("Map failed", err);
    box.classList.add("home-map-failed");
  }
}
