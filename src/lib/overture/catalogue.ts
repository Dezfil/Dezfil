/**
 * The Overture themes Dezfil imports (all six at launch). Each theme maps
 * to the hive paths it reads and how dense it is relative to the base
 * area budget — dense themes get a fraction of it.
 */

export type OvertureTheme =
  | "places"
  | "buildings"
  | "transportation"
  | "divisions"
  | "base"
  | "addresses";

export interface ThemeSpec {
  key: OvertureTheme;
  label: string;
  /** Hive partitions under a release, e.g. theme=places/type=place. */
  paths: string[];
  /** Multiplier on the base km² budget (dense themes < 1). */
  budgetFactor: number;
  /** Whether the places category filter applies. */
  categoryFilter: boolean;
}

export const OVERTURE_THEMES: Record<OvertureTheme, ThemeSpec> = {
  places: {
    key: "places",
    label: "Places",
    paths: ["theme=places/type=place"],
    budgetFactor: 1,
    categoryFilter: true,
  },
  buildings: {
    key: "buildings",
    label: "Buildings",
    paths: ["theme=buildings/type=building"],
    budgetFactor: 0.2,
    categoryFilter: false,
  },
  transportation: {
    key: "transportation",
    label: "Transportation",
    paths: ["theme=transportation/type=segment"],
    budgetFactor: 0.5,
    categoryFilter: false,
  },
  divisions: {
    key: "divisions",
    label: "Divisions",
    paths: ["theme=divisions/type=division_area"],
    budgetFactor: 20,
    categoryFilter: false,
  },
  base: {
    key: "base",
    label: "Base · land & water",
    paths: ["theme=base/type=land", "theme=base/type=water"],
    budgetFactor: 4,
    categoryFilter: false,
  },
  addresses: {
    key: "addresses",
    label: "Addresses",
    paths: ["theme=addresses/type=address"],
    budgetFactor: 0.2,
    categoryFilter: false,
  },
};

/** The largest area one import of a theme may cover: the workspace's setting,
 * by how dense the theme is. */
export function themeAreaLimit(theme: OvertureTheme, maxKm2: number): number {
  return maxKm2 * OVERTURE_THEMES[theme].budgetFactor;
}

export function isOvertureTheme(value: unknown): value is OvertureTheme {
  return typeof value === "string" && value in OVERTURE_THEMES;
}

/** Curated places categories (a picker, not free text). Values are names of
 * Overture's places taxonomy, which says what each one holds:
 * https://docs.overturemaps.org/guides/places/ */
export const PLACE_CATEGORIES: { value: string; label: string }[] = [
  { value: "restaurant", label: "Restaurants" },
  { value: "cafe", label: "Cafés" },
  { value: "bar", label: "Bars" },
  { value: "fast_food_restaurant", label: "Fast food" },
  { value: "hotel", label: "Hotels" },
  { value: "grocery_store", label: "Supermarkets and grocery stores" },
  { value: "pharmacy", label: "Pharmacies" },
  { value: "hospital", label: "Hospitals" },
  { value: "doctors_office", label: "Doctors" },
  { value: "dental_clinic", label: "Dentists" },
  { value: "school", label: "Schools" },
  { value: "college_university", label: "Universities" },
  { value: "library", label: "Libraries" },
  { value: "museum", label: "Museums" },
  { value: "art_gallery", label: "Art galleries" },
  { value: "park", label: "Parks" },
  { value: "gym", label: "Gyms" },
  { value: "bank_or_credit_union", label: "Banks and credit unions" },
  { value: "atm", label: "ATMs" },
  { value: "gas_station", label: "Gas stations" },
  { value: "ev_charging_station", label: "EV charging" },
  { value: "parking", label: "Parking" },
  { value: "bus_station", label: "Bus stations" },
  { value: "train_station", label: "Train stations" },
  { value: "shopping_mall", label: "Shopping centers" },
  { value: "clothing_store", label: "Clothing stores" },
  { value: "hair_salon", label: "Hair salons" },
];

/** The four words this picker offered until Overture renamed them in
 * September 2026, each with the one that took its place in Overture's own
 * list. Tables imported before keep the old word and are refreshed by it. */
const RENAMED_CATEGORIES: Readonly<Record<string, string>> = {
  supermarket: "grocery_store",
  doctor: "doctors_office",
  dentist: "dental_clinic",
  shopping_center: "shopping_mall",
};

export function currentCategory(category: string): string {
  return Object.hasOwn(RENAMED_CATEGORIES, category) ? RENAMED_CATEGORIES[category] : category;
}
