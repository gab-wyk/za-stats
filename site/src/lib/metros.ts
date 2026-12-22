/** The eight metros: the SAPS district each one is, its name and the slug of its list of areas. */
export const METROS: { district: string; name: string; slug: string }[] = [
  { district: "City of Cape Town District", name: "Cape Town", slug: "cape-town" },
  { district: "Johannesburg District", name: "Johannesburg", slug: "johannesburg" },
  { district: "eThekwini District", name: "Durban (eThekwini)", slug: "durban" },
  { district: "Tshwane District", name: "Pretoria (Tshwane)", slug: "pretoria" },
  { district: "Ekurhuleni District", name: "Ekurhuleni (East Rand)", slug: "ekurhuleni" },
  { district: "Nelson Mandela District", name: "Gqeberha (Nelson Mandela Bay)", slug: "gqeberha" },
  { district: "Buffalo City District", name: "East London (Buffalo City)", slug: "east-london" },
  { district: "Mangaung District", name: "Bloemfontein (Mangaung)", slug: "bloemfontein" },
];

/** Slug by SAPS district name. */
export const METRO_SLUGS: Record<string, string> = Object.fromEntries(
  METROS.map((m) => [m.district, m.slug]),
);
