/**
 * Every colour the maps and drawings use, by what it stands for. The pages' own colours are in
 * styles/system.css; scripts/check-design.mjs fails the build when a colour is written anywhere else,
 * and when the ones both files hold (ink, white, the crime ramp) drift apart.
 */

/* Shared with system.css */
export const INK = "#141414";
export const WHITE = "#ffffff";
export const INK_2 = "#595959";
/** No figure for this measure, or no cluster. */
export const NO_FIGURE = "#e2e2e2";
/** Violent crime per resident, lowest fifth to highest: the --ramp-crime tokens. */
export const CRIME_FILLS = ["#fde0d9", "#f6a493", "#e05a41", "#b42318", "#6c210d"];
export const CLEAR = "rgba(0,0,0,0)";

/* Lines on the map: one colour for each kind of thing a line can mean */
export const POLICE = "#b7801a";
/** The ward or municipality a figure covers, and the way by car. */
export const NAVY = "#001489";
export const ON_FOOT = "#007749";
export const STRAIGHT_LINE = "#e03c31";
export const BORDER = "#4d4d4d";

/* Kinds of place, on pins, counts and lists alike */
export const PLACE = {
  food: "#b45309",
  shop: "#2c5aa0",
  health: "#b42318",
  learn: "#6b3fa0",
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
  waterText: "#3f6c86",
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
