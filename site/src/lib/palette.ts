/**
 * Every colour the maps and drawings use, by what it stands for. The pages' own colours are in
 * styles/system.css; scripts/check-design.mjs fails the build when a colour is written anywhere else,
 * and when the ones both files hold (ink, white, the crime ramp) drift apart.
 */

/* Shared with system.css */
export const INK = "#141414";
export const WHITE = "#ffffff";
export const INK_2 = "#595959";
/** No figure for this measure, or no cluster: darker than the land, so it never passes for the lowest fifth. */
export const NO_FIGURE = "#d2d2d2";
/** Violent crime per resident, lowest fifth to highest: the --ramp-crime tokens. */
export const CRIME_FILLS = ["#fde0d9", "#f6a493", "#e05a41", "#b42318", "#6c210d"];
export const CLEAR = "rgba(0,0,0,0)";

/* Lines on the map: one colour for each thing a line can mean. The spot's own circle is INK. */
/** What a figure covers: a police precinct, ward or municipality. */
export const BOUNDARY = "#8a5a00";
/** The way there, on foot or by car. */
export const ROUTE = "#001489";
/** A distance that is only a straight line, always dashed: the owner asked for red. */
export const STRAIGHT_LINE = "#e03c31";
/** Country and provinces; districts step back. */
export const BORDER = "#4d4d4d";
export const BORDER_2 = "#8c8c8c";

/* Kinds of place, on pins, counts and lists alike */
export const PLACE = {
  food: "#b45309",
  shop: "#1f5fae",
  health: "#b01030",
  learn: "#8a2f86",
  comm: "#2f6b45",
  other: "#595959",
} as const;

/* The basemap */
export const BASEMAP = {
  paper: "#f0efec",
  wood: "#dfe5d8",
  grass: "#e6eadf",
  sand: "#f1ece0",
  water: "#b9d0dd",
  waterLine: "#9dbccd",
  waterText: "#2f5a73",
  shadow: "#3a3a3a",
  highlight: "#ffffff",
  road: "#ffffff",
  roadCasing: "rgba(38, 42, 48, 0.32)",
  rail: "rgba(70, 70, 70, 0.55)",
  border: "#4d4d4d",
  text: "#141414",
  text2: "#4d4d4d",
  halo: "rgba(255, 255, 255, 0.92)",
  building: "rgba(255, 255, 255, 0.38)",
  buildingEdge: "rgba(60, 60, 60, 0.14)",
};

/* Swatches in the list of layers */
export const SWATCH = {
  people: ["#c7e9b4", "#41b6c4", "#225ea8", "#081d58"],
  lights: ["#fed66e", "#fe9929", "#cc4c02", "#8c2d04"],
  grey: "#c4c4c4",
};

/** Red for a positive link, blue for a negative one, deeper the stronger (the analysis page's tables). */
export const linkShade = (rho: number, alpha: number) =>
  `rgba(${rho >= 0 ? "180,35,24" : "27,100,190"},${alpha.toFixed(2)})`;
