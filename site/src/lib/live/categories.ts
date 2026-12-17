/**
 * Groups Overture's ~280 `basic_category` values into a dozen everyday kinds of place. The rules
 * run in order, so the more specific ones (a pharmacy is a "store" but belongs with health) come
 * first. Unit-tested in tests/live.test.ts.
 */

export type PlaceGroup =
  | "food"
  | "groceries"
  | "shops"
  | "health"
  | "learning"
  | "money"
  | "cars"
  | "beauty"
  | "leisure"
  | "worship"
  | "public"
  | "stay"
  | "transport"
  | "other";

export const GROUP_LABELS: Record<PlaceGroup, string> = {
  food: "Restaurants, cafés and bars",
  groceries: "Groceries and convenience",
  shops: "Shops",
  health: "Health care and pharmacies",
  learning: "Schools, crèches and colleges",
  money: "Banks, ATMs and finance",
  cars: "Fuel and motor services",
  beauty: "Hair, beauty and wellness",
  leisure: "Sport, parks and culture",
  worship: "Places of worship",
  public: "Police, government and community",
  stay: "Hotels and guest houses",
  transport: "Transport",
  other: "Other businesses and services",
};

/** Display order: the everyday-errands groups first. */
export const GROUP_ORDER: PlaceGroup[] = [
  "groceries",
  "food",
  "shops",
  "health",
  "learning",
  "money",
  "cars",
  "beauty",
  "leisure",
  "transport",
  "public",
  "worship",
  "stay",
  "other",
];

const RULES: [PlaceGroup, RegExp][] = [
  ["worship", /place_of_worship|religious_organization/],
  [
    "health",
    /pharmacy|hospital|clinic|dental|medic|health|diagnostic|surgery|care_facility|physical_medicine|vision|optometr|perinatal|pediatric|rehabilitation/,
  ],
  [
    "groceries",
    /food_and_beverage_store|convenience_store|supermarket|grocery|warehouse_club|farmers_market|^market$|butcher|bakery|liquor/,
  ],
  ["shops", /_store$|^store$|shopping|mall$|department|wholesaler|boutique|discount/],
  [
    "food",
    /restaurant|eatery|cafe|coffee|(^|_)bar($|_)|lounge|food_court|food_truck|smoothie|brewery|winery|food_and_drink|food_service|beverage_venue|pub$|dance_club|night/,
  ],
  [
    "learning",
    /school|preschool|place_of_learning|education|college|university|tutoring|campus|child_care|day_care/,
  ],
  ["money", /bank|atm|financial|credit_union|insurance/],
  ["cars", /gas_station|fueling|automotive|auto_|vehicle|ev_charging|car_wash|parking|tire/],
  ["beauty", /beauty|wellness|hair|salon|barber|spa$|nail|fitness_studio/],
  [
    "leisure",
    /gym|fitness|sport|park$|^park|pool|golf|stadium|museum|gallery|theat|cinema|movie|music_venue|arts_and_entertainment|amusement|zoo|beach|garden|nature_reserve|national_park|casino|gaming|recreation|playground|trail|campground|monument|historic|attraction|comedy|arcade|performing/,
  ],
  [
    "public",
    /police|fire_station|government|courthouse|library|post_office|community|civic|embassy|social_or_community|public_utility|water_utility|jail|prison|military/,
  ],
  ["stay", /hotel|lodging|bed_and_breakfast|resort|guest_house|hostel|motel/],
  ["transport", /train|transit|taxi|airport|air_transport|bus_|bus$|travel_and_transportation/],
  ["shops", /shop|market/],
];

export function placeGroup(basicCategory: string | null | undefined): PlaceGroup {
  if (!basicCategory) return "other";
  for (const [group, re] of RULES) if (re.test(basicCategory)) return group;
  return "other";
}

/** "fast_food_restaurant" -> "Fast food restaurant". */
export function categoryLabel(basicCategory: string | null | undefined): string {
  if (!basicCategory) return "Place";
  const s = basicCategory
    .replace(/_/g, " ")
    .replace(/\bor\b/g, "or")
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
