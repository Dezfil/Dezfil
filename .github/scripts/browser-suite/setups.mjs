// The servers the browser suite needs, and which specs run against each.
//
// Most specs share one kind of server ("shared"), and are split over many
// machines. The rest say in their own headers what else they need: another
// setting, a second server, an empty store, a fixture beside them. Each of
// those is a setup of its own below. docs/contribute/development-setup.md
// describes the same servers for a run by hand.
//
// A spec that is not named here runs on the shared server, so a new one needs
// no change in this file unless its header asks for a server of its own.

export const PORT = 3320;
const SECOND_PORT = 3321;
const PROVIDER_PORT = 3217;

/** What every server of the suite gets. The model is a script the suite
 * serves on port 3202, so the key is a word and nothing is ever paid for. */
export const COMMON = {
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  DEZFIL_RENDER_CAP_FEATURES: "2000",
  DEZFIL_EGRESS_ALLOWLIST: "127.0.0.1",
  DEZFIL_OVERPASS_URL: "http://127.0.0.1:31877/overpass",
  DEZFIL_OVERTURE_S3_ENDPOINT: "127.0.0.1:31878",
  DEZFIL_AI_PROVIDER: "openai",
  OPENAI_API_KEY: "scripted-wire",
  OPENAI_BASE_URL: "http://127.0.0.1:3202/v1",
  DEZFIL_ASSISTANT_AUTO_CHECK: "off",
  DEZFIL_E2E_LISTEN_PORT: String(PORT),
  DEZFIL_E2E_SELF_PORT: "3303",
};

const pictures = {
  // The style fixture refuses a data folder whose name does not say so.
  folder: "pictures-",
  env: { DEZFIL_PICTURE_STYLE_FIXTURE: "1" },
  imports: ["./scripts/pictures-browser-fixture-preload.mjs"],
};

/**
 * Each setup: the spec files it runs, and what differs from the shared
 * server.
 *   part       which of the "own" jobs runs it
 *   env        added to the server's environment (null takes a name away)
 *   imports    extra modules the server loads at its start
 *   preload    the file NODE_OPTIONS requires, instead of the usual one
 *   folder     how the name of the data folder begins
 *   test       added to the environment of the test process
 *   fixtures   what has to run beside the server
 *   second     a second server, as { port, env }
 *   server     false when the specs start their servers themselves
 *   grep, projects, config   passed on to Playwright
 *   retries    0 where the first try uses up the empty server
 */
export const OWN = [
  { name: "assistant-look", part: 1, files: ["assistant-look"], preload: "./e2e/assistant-preloads.cjs",
    env: { DEZFIL_ASSISTANT_AUTO_CHECK: null, DEZFIL_E2E_RENDER_STUB: "1", DEZFIL_ASSISTANT_LOOK_RETENTION: "2" } },
  { name: "assistant-picker", part: 1, files: ["assistant-picker"],
    env: { DEZFIL_AI_MODELS_OPENAI: "gpt-5.6-terra,gpt-6-astra,gpt-7-unheard" } },
  { name: "assistant-catalogue", part: 1, files: ["assistant-catalogue"], grep: "catalogue offer" },
  { name: "assistant-one-model", part: 1, files: ["assistant-catalogue"], grep: "one-model offer",
    env: { DEZFIL_AI_MODELS_OPENAI: "gpt-5.6-terra" } },
  { name: "assistant-no-key", part: 1, files: ["assistant-credential"],
    env: { DEZFIL_AI_PROVIDER: null, OPENAI_API_KEY: null, OPENAI_BASE_URL: null } },
  { name: "deletion", part: 1, files: ["account-deletion", "deleted-attribution"],
    imports: ["./scripts/deletion-proof-preload.mjs"], controlFolder: true },
  { name: "first-account", part: 1, files: ["account-entry"], retries: 0, test: { DEZFIL_E2E_FIRST_RUN: "1" } },
  { name: "admin-recovery", part: 1, files: ["admin-recovery"], retries: 0, folder: "dezfil-admin-recovery-probe-",
    test: { DEZFIL_E2E_FIRST_RUN: "1" } },
  { name: "paused", part: 1, files: ["paused-maps"],
    env: { DEZFIL_PAUSE_PUBLIC_ACCESS: "1" }, test: { DEZFIL_PAUSE_PUBLIC_ACCESS: "1" } },
  { name: "pinned-limit", part: 1, files: ["settings-page"], grep: "server's environment sets",
    env: { DEZFIL_OPERATION_QUEUE_MAX: "7" }, test: { DEZFIL_E2E_PINNED_QUEUE_MAX: "7" } },
  { name: "empty-headings", part: 1, files: ["list-page-headings"] },
  { name: "empty-toolbars", part: 1, files: ["list-page-toolbars"] },
  { name: "travel-time", part: 1, files: ["isochrone"], fixtures: ["isochrone"],
    env: { DEZFIL_ISOCHRONE_URL: "http://127.0.0.1:3199" } },
  { name: "templates-home", part: 1, files: ["home"], fixtures: ["templates"] },
  { name: "outside-calls", part: 1, files: ["provider-cancellation"], config: "playwright.provider.config.ts", port: PROVIDER_PORT,
    env: { DEZFIL_GEOCODER_URL: "http://127.0.0.1:4319", DEZFIL_GEOCODE_PACE_MS: "100", DEZFIL_GEOCODE_REQUEST_TIMEOUT_S: "30" } },
  { name: "postgis", part: 2, files: ["import-matrix-2"], fixtures: ["postgis"],
    test: { DEZFIL_TEST_PG_URL: "postgres://postgres:test@127.0.0.1:54329/postgres" } },
  { name: "other-browsers", part: 2, files: ["panel-looks"], projects: ["firefox", "webkit"] },
  { name: "built-in-basemaps", part: 2, files: ["built-in-basemaps"], config: "playwright.basemaps.config.ts", server: false },
  { name: "card-states", part: 3, files: ["card-states"], ...pictures,
    second: { port: SECOND_PORT, env: { DEZFIL_CHROMIUM_PATH: "/nonexistent/no-renderer", DEZFIL_PICTURE_STYLE_FIXTURE: null } } },
  { name: "card-themes", part: 3, files: ["thumbnail-theme"], ...pictures },
  { name: "label-ink", part: 3, files: ["label-ink"], ...pictures },
  { name: "label-ink-own-style", part: 3, files: ["label-ink"], ...pictures, fixtures: ["basemap"],
    env: { ...pictures.env, DEZFIL_BASEMAP_URL: "http://127.0.0.1:3582/style.json" }, test: { DEZFIL_E2E_DEPLOYMENT_STYLE: "1" } },
  { name: "label-faces", part: 3, files: ["label-faces"], ...pictures },
];

/** Specs the shared server still runs although a setup above runs them too:
 * each run skips the cases that are the other's, and says so. */
const ALSO_SHARED = new Set(["settings-page", "panel-looks"]);

/** Specs that Playwright's default configuration leaves out by itself. */
const OWN_CONFIG = new Set(OWN.filter((setup) => setup.config).flatMap((setup) => setup.files));

/** The file patterns the shared run leaves out. */
export const notShared = [...new Set(OWN.flatMap((setup) => setup.files))]
  .filter((file) => !ALSO_SHARED.has(file) && !OWN_CONFIG.has(file));

/** The jobs of one version: the shared specs in `shards`, then the setups. */
export function parts(shards) {
  const own = [...new Set(OWN.map((setup) => setup.part))].sort();
  return [
    ...Array.from({ length: shards }, (_, i) => `shared-${i + 1}-of-${shards}`),
    ...own.map((part) => `own-${part}`),
  ];
}

/** What one job runs, from its name. */
export function setupsOf(part) {
  const shared = /^shared-(\d+)-of-(\d+)$/.exec(part);
  if (shared) return [{ name: part, shard: `${shared[1]}/${shared[2]}` }];
  const own = OWN.filter((setup) => `own-${setup.part}` === part);
  if (own.length === 0) throw new Error(`No such part of the suite: ${part}`);
  return own;
}
