/**
 * Icons for the places counted around a spot (the place and spots pages).
 *
 * Colour says which of the six groups a place is counted in, so the map matches the counts beside
 * it; the white line drawing inside says what the place is. Every colour carries a white icon at
 * better than 4.5:1, and groups never rely on red against green alone: the drawing tells them apart.
 * Pure strings, so the map (as images), the key and the counts list all use the same drawings.
 */
import { INK_2, PLACE, WHITE } from "./palette";
import type { PlaceGroup } from "./live/categories";

export type Family = "food" | "shop" | "health" | "learn" | "comm" | "other";

export const FAMILIES: { key: Family; label: string; colour: string; glyph: Glyph }[] = [
  { key: "food", label: "Food, groceries and drink", colour: PLACE.food, glyph: "food" },
  { key: "shop", label: "Shops, banks and services", colour: PLACE.shop, glyph: "shop" },
  { key: "health", label: "Health care", colour: PLACE.health, glyph: "clinic" },
  { key: "learn", label: "Schools and colleges", colour: PLACE.learn, glyph: "school" },
  { key: "comm", label: "Parks, sport, worship and community", colour: PLACE.comm, glyph: "park" },
  { key: "other", label: "Transport, lodging and other", colour: PLACE.other, glyph: "bus" },
];

export const FAMILY_OF: Record<PlaceGroup, Family> = {
  food: "food",
  groceries: "food",
  shops: "shop",
  money: "shop",
  cars: "shop",
  beauty: "shop",
  health: "health",
  learning: "learn",
  leisure: "comm",
  worship: "comm",
  public: "comm",
  stay: "other",
  transport: "other",
  other: "other",
};

export function family(group: PlaceGroup): (typeof FAMILIES)[number] {
  const key = FAMILY_OF[group] ?? "other";
  return FAMILIES.find((f) => f.key === key) ?? FAMILIES[5]!;
}

/** Stroke drawings on a 24-unit grid, drawn white with round caps. */
export const GLYPHS = {
  food: "M7 3v7a2 2 0 0 0 2 2v9M11 3v7a2 2 0 0 1-2 2M9 3v5M16 21V3c-2.2 1.2-3 4-3 7h3",
  cafe: "M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5v2.5M12 3.5v2.5",
  grocery: "M2.5 4h2.6l2.3 10.5h10.2l2.2-7.5H6.3M8.6 19.6h.8M16.6 19.6h.8",
  shop: "M5 8h14l-1 13H6zM9 8V6.5a3 3 0 0 1 6 0V8",
  bank: "M3 10h18M12 3l9 5H3zM5.5 10v8M10 10v8M14 10v8M18.5 10v8M3 21h18",
  fuel: "M5 21V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v16M3 21h13M5 10h9M14 8l3.5 3.5V17a1.5 1.5 0 0 0 3 0V9L17 6",
  beauty: "M6 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8.5 8.5 20 19M8.5 15.5 20 5",
  clinic: "M12 4.5v15M4.5 12h15",
  hospital: "M7 4.5v15M17 4.5v15M7 12h10",
  pharmacy: "M8.6 15.4l6.8-6.8M5.6 18.4a4 4 0 0 1 0-5.7l7.1-7.1a4 4 0 0 1 5.7 5.7l-7.1 7.1a4 4 0 0 1-5.7 0z",
  school: "M2 9.5 12 5l10 4.5-10 4.5zM6 11.5V16c3.5 2.5 8.5 2.5 12 0v-4.5M22 9.5V15",
  college: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5M8 7h7",
  park: "M12 22v-5M12 2.5 6.5 10.5h3L5 17h14l-4.5-6.5h3z",
  sport: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5l4 2.9-1.5 4.7h-5L8 10.4z",
  worship: "M12 2v4M10 4h4M5 21v-9l7-5 7 5v9M10 21v-5h4v5",
  civic: "M3 9h18M12 3l9 4.5H3zM6 9v9M10 9v9M14 9v9M18 9v9M3 20h18",
  police: "M12 3l8 3v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z",
  bus: "M6 3h12a2 2 0 0 1 2 2v11H4V5a2 2 0 0 1 2-2zM4 10h16M7 19.5V16M17 19.5V16M7.8 13h.4M15.8 13h.4",
  train:
    "M7 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM5 10h14M8 21l2-4M16 21l-2-4",
  lodging: "M3 19V6M3 14h18v5M21 14v-2a3 3 0 0 0-3-3h-7v5M6.8 11.5h.4",
  other: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
} as const;

export type Glyph = keyof typeof GLYPHS;

/** The drawing for one listing, from its group and its (labelled) Overture category. */
export function glyphFor(group: PlaceGroup, category: string): Glyph {
  const c = category.toLowerCase();
  switch (group) {
    case "food":
      return /caf|coffee|tea|bakery|juice|smoothie/.test(c) ? "cafe" : "food";
    case "groceries":
      return "grocery";
    case "shops":
      return "shop";
    case "money":
      return "bank";
    case "cars":
      return "fuel";
    case "beauty":
      return "beauty";
    case "health":
      if (/pharmac|chemist|drug/.test(c)) return "pharmacy";
      if (/hospital/.test(c)) return "hospital";
      return "clinic";
    case "learning":
      return /college|universit|campus|tutor/.test(c) ? "college" : "school";
    case "leisure":
      return /park|garden|nature|playground|beach|trail|campground/.test(c) ? "park" : "sport";
    case "worship":
      return "worship";
    case "public":
      return /police/.test(c) ? "police" : "civic";
    case "stay":
      return "lodging";
    case "transport":
      return /train|rail|^station$/.test(c) ? "train" : "bus";
    default:
      return "other";
  }
}

/** A round marker: disc in the group colour, white ring, white drawing; `size` CSS pixels across. */
export function markerSvg(glyph: Glyph, colour: string, size = 28): string {
  const pad = 3;
  const r = size / 2 - pad;
  const c = size / 2;
  const g = r * 1.27;
  const s = (g / 24).toFixed(4);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<circle cx="${c}" cy="${c}" r="${r}" fill="${colour}" stroke="${WHITE}" stroke-width="2"/>` +
    `<g transform="translate(${(c - g / 2).toFixed(2)} ${(c - g / 2).toFixed(2)}) scale(${s})">` +
    `<path d="${GLYPHS[glyph]}" fill="none" stroke="${WHITE}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</g></svg>`
  );
}

/** The image id a map uses for one marker. */
export const iconId = (fam: Family | "hub", glyph: Glyph) => `pi-${fam}-${glyph}`;

/** Getting around: where the ways go, in the same icons as the same kinds of place elsewhere. */
export const DESTINATIONS = {
  hub: { family: "hub", glyph: "civic", colour: INK_2 },
  hospital: { family: "health", glyph: "hospital", colour: PLACE.health },
  station: { family: "other", glyph: "train", colour: PLACE.other },
  mall: { family: "shop", glyph: "shop", colour: PLACE.shop },
} as const satisfies Record<string, { family: Family | "hub"; glyph: Glyph; colour: string }>;
