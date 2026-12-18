/** Shapes of the JSON the pipeline writes to public/data. Keep in step with pipeline/zastats/build.py. */

export type TierKey = "low" | "moderate" | "elevated" | "high" | "critical";

export interface Tier {
  key: TierKey;
  label: string;
  min: number;
}

export interface CategoryMeta {
  key: string;
  label: string;
  group: string;
  aggregate?: boolean;
}

export interface Source {
  id: string;
  file: string;
  kind: string;
  first_period: string | null;
  last_period: string | null;
  url?: string;
  note?: string;
  sha256?: string;
}

export interface Meta {
  generated_at: string;
  years: string[];
  latest_year: string;
  previous_year: string | null;
  trend_window: string[];
  partial: {
    year: string;
    months: number;
    first_month: string;
    last_month: string;
    previous_first_month: string;
    previous_last_month: string;
  } | null;
  basis: { latest: "annual" | "quarterly"; yoy: "annual" | "quarterly" };
  /** Stations that opened inside the trend window, and their neighbours, whose trends restart (pipeline). */
  openings?: { stations: string[]; neighbours: string[] };
  months: string[];
  station_count: number;
  national: {
    total: (number | null)[];
    avg_per_station: (number | null)[];
    murder: (number | null)[];
    headline: Record<string, { latest: number | null; previous: number | null }>;
  };
  provinces: Record<string, (number | null)[]>;
  model: { weights: Record<string, number>; tiers: Tier[]; headline: string[] };
  categories: CategoryMeta[];
  groups: Record<string, string>;
  nightlights: { year: number; citation: string; lit_threshold: number; license: string } | null;
  area: AreaMeta | null;
  sources: Source[];
}

export interface AreaMeta {
  method: "official" | "approximate" | null;
  source: string | null;
  population: { year: number; citation: string } | null;
  amenities: {
    fetched: string | null;
    near_km: number;
    categories: { key: string; label: string }[];
    license: string;
  } | null;
  municipal: { latest_year: number; source: string } | null;
  places?: { fetched: string | null; license: string } | null;
  schools?: {
    nsc_year: number | null;
    fetched: string | null;
    national_pass: number | null;
    min_wrote: number;
    good_pass: number;
    source: string;
    /** Provinces whose schools the DBE list gives no location for. */
    unplaced_provinces?: string[];
  } | null;
  access?: { fetched: string | null; labels: Record<string, string>; license: string } | null;
  services?: { year: number; source: string; labels: Record<string, string> } | null;
  finance?: {
    median: { collection_rate: number | null; cash_months: number | null };
    source: string;
  } | null;
  living?: LivingMeta | null;
  residents?: {
    year: number;
    national: ResidentFigures | null;
    metros: ResidentFigures | null;
    source: string;
  } | null;
  water_quality?: WaterQualityMeta | null;
  sewage_quality?: SewageQualityMeta | null;
}

export interface LivingMeta {
  internet?: {
    period: string;
    median_fixed: number | null;
    median_mobile: number | null;
    source: string;
    license: string;
  };
  air?: {
    year: number;
    base_year: number;
    median: number | null;
    who: number;
    source: string;
    license: string;
  };
  climate?: { period: string; source: string; license: string };
  flood?: { return_period: number; source: string; license: string };
  commute?: { source: string; license: string };
  clinics?: { near_km: number; source: string; license: string };
}

export interface Living {
  internet?: {
    fixed_down: number | null;
    fixed_up: number | null;
    fixed_latency: number | null;
    fixed_tests: number | null;
    mobile_down: number | null;
    mobile_tests: number | null;
    fixed_pct: number | null;
  };
  air?: { pm25: number; pm25_base: number | null; pct: number | null };
  climate?: { summer_high: number; winter_low: number | null; rain_mm: number | null };
  flood?: { share: number; km2: number | null };
  commute?: { hub: string | null; min: number; km: number | null };
  clinics?: {
    count: number;
    near: number;
    nearest: string | null;
    nearest_km: number | null;
  };
}

/** Stats SA General Household Survey indicators, for a metro or a province (percent of households). */
export interface ResidentFigures {
  level: "metro" | "province";
  name: string;
  litter: number | null;
  water_pollution: number | null;
  land_degradation: number | null;
  noise: number | null;
  public_clinic: number | null;
  medical_aid: number | null;
  water_cut_48h: number | null;
}

export interface WaterQualityMeta {
  blue_year: number | null;
  median_blue: number | null;
  source: string;
}

export interface WaterQuality {
  /** The water services authority: the area's own municipality, or its district. */
  wsa: string;
  blue: number | null;
  blue_2014: number | null;
  blue_risk: number | null;
  systems: { name: string; kind: "blue"; score: number | null; risk: number | null }[];
}

export interface SewageQualityMeta {
  /** Year of the Green Drop report. */
  year: number | null;
  /** Financial year the report audits, e.g. "2023/24". */
  audit: string;
  median_green: number | null;
  source: string;
}

export interface SewageQuality {
  /** The water services authority that runs the sewage works: the area's own municipality, or its district. */
  wsa: string;
  green: number | null;
  green_2021: number | null;
}

export interface SchoolRow {
  name: string;
  phase: "primary" | "secondary" | "combined" | "other";
  sector: "public" | "independent";
  quintile: number | null;
  learners: number | null;
  pass_pct: number | null;
  wrote: number | null;
}

export interface SchoolsFigures {
  count: number;
  primary: number;
  secondary: number;
  combined: number;
  independent: number;
  no_fee: number;
  learners: number | null;
  /** Latest National Senior Certificate results of the area's schools, together. */
  matric: {
    schools: number;
    wrote: number | null;
    passed: number | null;
    pct: number | null;
    /** National percentile of the pass rate (areas with enough candidates only). */
    pct_rank: number | null;
    /** Schools at or above the "good" pass rate. */
    good: number;
  } | null;
  list: SchoolRow[];
}

export interface AccessItem {
  key: "rail" | "hospital" | "mall" | "university" | "airport" | "beach" | "coast";
  label: string;
  /** Straight-line km from the area's main centre. */
  km: number;
  name: string;
}

export interface ServiceItem {
  key: string;
  label: string;
  /** Share of households (or adults, for education) in the municipality, Census 2022. */
  pct: number;
  pct_2011: number | null;
  /** Median across municipalities. */
  median: number | null;
}

export interface MuniFinance {
  year: number | null;
  collection_rate: number | null;
  cash_months: number | null;
}

export interface AreaFigures {
  method: "official" | "approximate";
  area_km2: number | null;
  population: number | null;
  population_year: number | null;
  density: number | null;
  density_pct: number | null;
}

export interface Neighbour {
  id: string;
  name: string;
  tier: TierKey | null;
  lights_pct: number | null;
  population: number | null;
  density: number | null;
}

export interface IndexRow {
  id: string;
  name: string;
  province: string;
  district: string;
  lat: number | null;
  lon: number | null;
  score: number | null;
  tier: TierKey | null;
  total: number | null;
  total_prev: number | null;
  yoy: number | null;
  /** Severity-weighted serious crime per 100 000 residents (empirical Bayes). */
  rate: number | null;
  aliases: string[];
  /** Towns and suburbs inside the area (OpenStreetMap), for search. */
  places?: string[];
  /** "ok", or why the area is not rated. Absent in older data: read with lib/scale.ts statusOf(). */
  data_status?: DataStatus;
  /** Set for business districts, ports, airports and commercial nodes. */
  nonresidential?: Nonresidential | null;
  /** For areas without figures: the nearest station that has them. */
  neighbour?: string | null;
}

export type DataStatus = "ok" | "no_data" | "too_small";
export type Nonresidential = "cbd" | "port" | "airport" | "commercial";

export interface Place {
  name: string;
  kind: "city" | "town" | "suburb" | "village" | "quarter" | "neighbourhood" | "hamlet";
  /** inside the area, or (when nothing is) near its main centre */
  how?: "inside" | "near";
}

export interface CategoryFigures {
  key: string;
  count: number | null;
  prev: number | null;
  yoy: number | null;
  nat_avg: number | null;
  prov_avg: number | null;
  vs_nat: number | null;
  nat_rank: number | null;
  nat_total: number;
  series: (number | null)[];
  partial?: number | null;
  partial_prev?: number | null;
}

export interface Station extends Omit<IndexRow, "aliases" | "places"> {
  aliases: string[];
  places: Place[];
  composite: number | null;
  score_rate: number | null;
  analysis: StationAnalysis | null;
  change_window: number | null;
  nat_rank: number | null;
  nat_total: number;
  prov_rank: number | null;
  prov_total: number;
  peak: { year: string; total: number } | null;
  series: (number | null)[];
  partial: { total: number | null; previous: number | null; change: number | null } | null;
  monthly: (number | null)[] | null;
  categories: CategoryFigures[];
  rates: {
    district_population: number;
    district_rate: number | null;
    district_rank: number;
    district_count: number;
    province_rate: number | null;
    national_rate: number | null;
    population_source: string;
  } | null;
  lights: {
    year: number;
    mean_1km: number | null;
    mean_5km: number | null;
    lit_share_1km: number | null;
    lit_share_5km: number | null;
    percentile_5km: number | null;
  } | null;
  electoral: {
    ward_id: number;
    results: {
      year: number;
      registered_voters: number;
      turnout_pct: number;
      top_party: string;
      top_party_share_pct: number;
      /** "local" (municipal) or "national" election. */
      election: "local" | "national";
      /** The ward covering most of the area in that election; wards are redrawn before each local election. */
      ward_id: number;
      /** Local elections only: party (or independent) that won the ward councillor seat. */
      ward_winner: string | null;
    }[];
  } | null;
  area: AreaFigures | null;
  amenities: { counts: { key: string; in_area: number; near: number }[] } | null;
  municipality: {
    code: string;
    name: string | null;
    audit: { year: number; label: string; code: string; url: string }[];
    services?: ServiceItem[] | null;
    finance?: MuniFinance | null;
    residents?: ResidentFigures | null;
    water_quality?: WaterQuality | null;
    sewage_quality?: SewageQuality | null;
    /** Public clinics and CHCs open 24 hours in the municipality (Department of Health list). */
    clinics_24h?: string[];
  } | null;
  schools?: SchoolsFigures | null;
  access?: AccessItem[] | null;
  living?: Living | null;
  neighbours: Neighbour[];
}

/** Properties of each feature in data/areas.geojson. -1 means "no figure". */
export interface AreaProps {
  id: string;
  name: string;
  tier: TierKey | "none";
  score: number;
  lights: number;
  density: number;
  turnout: number;
  /** Year of the ward vote behind turnout; -1 when there is none. */
  turnout_year: number;
  amenities: number;
  /** Percentile of serious crime per resident (empirical Bayes). */
  rate: number;
  /** Percentile of violent crime per resident, the headline rating; -1 when not rated. Added at build. */
  violent?: number;
  /** log2(actual / expected serious crime); -99 means no estimate. */
  excess: number;
  cluster: "hot" | "cold" | "high-outlier" | "low-outlier" | "none";
  /** Fine particles, µg/m³ a year; -1 for none. */
  pm25?: number;
  /** Share of land in a 1-in-100-year river flood zone, %; -1 for none. */
  flood?: number;
  /** Party that won the ward in the latest local vote (short key, "other" or "none"). */
  party?: string;
  /** Municipality code. */
  muni?: string;
}

// ---------------------------------------------------------------------------
// Analysis (pipeline/zastats/analysis.py)
// ---------------------------------------------------------------------------

export type ExpectedLabel = "above" | "below" | "in-line";
export type ClusterType = "hot" | "cold" | "high-outlier" | "low-outlier";
export type TrendLabel = "rising" | "falling" | "no-clear-trend";

export interface RateFigures {
  key: string;
  count: number;
  rate: number | null;
  lo: number | null;
  hi: number | null;
  eb: number | null;
  pct: number | null;
  national: number | null;
}

export interface ExpectedFigures {
  key: string;
  actual: number;
  expected: number | null;
  ratio: number | null;
  p_high: number | null;
  p_low: number | null;
  label: ExpectedLabel;
}

export interface TrendFigures {
  key: string;
  slope_pct: number | null;
  tau: number | null;
  p: number | null;
  from: string;
  to: string;
  label: TrendLabel | null;
  /** Benjamini-Hochberg adjusted p-value across all areas and crimes; the label uses it. */
  q?: number | null;
  /** The adjusted p-value sits within 0.01 of the 0.05 cut-off: one more year could flip the label (F4). */
  fragile?: boolean;
  national: number | null;
  /** The trend starts after a boundary change (a precinct opened, was carved out, or a neighbour opened). */
  since_change?: { year: string; kind: string; with: string[] };
}

export interface BoundaryChange {
  start: number;
  year: string;
  kind: "opened" | "carved" | "closed" | "merged" | "neighbour-opened";
  with: string[];
}

export interface PeerArea {
  id: string;
  name: string;
  province: string;
  distance: number | null;
  population: number | null;
  total_rate: number | null;
  murder_rate: number | null;
  /** Murders in the latest year: below 5 the site prints the count, not the smoothed rate (judge R3, J2). */
  murder_count?: number | null;
}

export interface StationAnalysis {
  population: number | null;
  rates: RateFigures[];
  expected: ExpectedFigures[];
  peers: {
    areas: PeerArea[];
    standing: Record<string, { rank: number; of: number; median: number | null; ratio: number | null }>;
  } | null;
  trends: TrendFigures[];
  momentum: {
    recent: number;
    before: number;
    change: number | null;
    z: number | null;
    notable: boolean;
  } | null;
  clusters: { key: string; type: ClusterType; p: number | null }[];
  mix: { key: string; count: number; share: number | null; lq: number | null }[];
  score_rate: number | null;
  findings: { kind: string; text: string }[];
  /** Where the area's trend restarts after a boundary change (pipeline analysis.boundary_changes). */
  boundary_change?: BoundaryChange | null;
}

export interface ModelSummary {
  n: number;
  alpha: number | null;
  r2_log_rate: number | null;
  effects: {
    key: string;
    irr: number | null;
    lo: number | null;
    hi: number | null;
    p: number | null;
    sd: number | null;
  }[];
}

export interface RankedArea {
  id: string;
  name: string;
  province: string;
}

export interface NationalAnalysis {
  keys: { key: string; label: string }[];
  labels: Record<string, string>;
  n: number;
  rates: Record<string, number | null>;
  factors: { key: string; label: string; unit: string }[];
  models: Record<string, ModelSummary>;
  correlations: {
    factors: {
      key: string;
      label: string;
      cells: { key: string; rho: number | null; p: number | null; n: number }[];
    }[];
    crime: { key: string; cells: (number | null)[] }[];
  };
  concentration: Record<
    string,
    {
      curve: (number | null)[];
      gini: number | null;
      top10_share: number | null;
      pop_for_half: number | null;
    } | null
  >;
  seasonality: Record<string, (number | null)[] | null>;
  trends: {
    window: [string, string];
    national: Record<string, Omit<TrendFigures, "key" | "label" | "national"> | null>;
    counts: Record<string, Record<TrendLabel, number>>;
    rising: (RankedArea & { slope_pct: number | null; p: number | null; count: number })[];
    falling: (RankedArea & { slope_pct: number | null; p: number | null; count: number })[];
    murder_rising: (RankedArea & { slope_pct: number | null; p: number | null; count: number })[];
  };
  momentum: { recent: [string, string]; before: [string, string]; national_change: number | null } | null;
  spatial: Record<
    string,
    {
      global: { i: number | null; p: number | null; n: number };
      counts: Record<ClusterType, number>;
      hot: (RankedArea & { rate: number | null })[];
    }
  >;
  expected: Record<
    string,
    {
      above: (RankedArea & { actual: number; expected: number | null; ratio: number | null })[];
      below: (RankedArea & { actual: number; expected: number | null; ratio: number | null })[];
    }
  >;
  scatter: { light_total: [number, number, string][]; density_murder: [number, number, string][] };
  mix_national: { key: string; share: number | null }[];
  findings: string[];
  names: Record<string, string>;
}

/** One entry of the pipeline's source registry (pipeline/zastats/sources.py -> public/data/sources.json). */
export interface DataSource {
  key: string;
  topic: string;
  what: string;
  publisher: string;
  url: string;
  licence: string;
  as_of: string | null;
  step: string | null;
  workflow: string | null;
  refresh: string;
  outputs: string[];
  live: boolean;
  noncommercial: boolean;
  extra: Record<string, string>;
}
