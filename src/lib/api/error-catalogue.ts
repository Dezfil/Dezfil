import type { ErrorCode } from "./errors";

/** Human-readable meaning for every machine-readable error code (spec: every
 * error's code appears in the API documentation). Single source, rendered
 * into the docs and the OpenAPI description. */
export const ERROR_CATALOGUE: Record<ErrorCode, string> = {
  storage_full: "This instance's storage is full: <free> free of <total>. Delete tables or maps you no longer need, or ask an admin to free space.",
  storage_exhausted: "This instance's storage is full: <free> free of <total>. Delete tables or maps you no longer need, or ask an admin to free space.",
  already_signed_in: "Sign out of the current account before signing in through the sign-in service.",
  account_not_invited: "There is no account for this email on this instance. Ask its admin for an invitation.",
  token_outdated: "This token was made before everyone was signed out and no longer works. Create a new one.",
  invalid_ticket: "This sign-in ticket is invalid or expired. Start sign-in again.",
  external_sign_in_only: "This instance signs people in through its sign-in service. Passwords and sign-in links are unavailable.",
  picture_upload_retired: "Browser picture uploads are retired. Request a server picture with POST /api/maps/{id}/picture/refresh.",
  instance_limit_reached: "This instance has reached a creation limit. The key, limit and count name the limit in force. Delete one, or have the limit raised, as the message says. Nothing was created.",
  setting_locked: "An environment variable locks a submitted setting. No settings changed; change or remove the named variable and restart before editing this setting.",
  project_owner_cannot_leave: "The project's owner cannot leave. Transfer or delete the project instead.",
  method_not_allowed: "This method is not allowed for this path.",
  authentication_required: "Sign in with a valid session or account token to continue.",
  invalid_credentials: "Email or password is incorrect.",
  account_deactivated: "This account is deactivated. Contact an admin.",
  setup_complete: "This instance already has an account. First-account creation is unavailable.",
  weak_password: "Use at least eight characters and avoid very common passwords.",
  email_taken: "An account already uses this normalized email address.",
  self_change_refused: "Another admin must change your admin flag, deactivate your account or delete it.",
  account_not_deactivated: "Deactivate this account before deleting it.",
  deletion_in_progress: "This account is being deleted and cannot be reactivated.",
  deletion_unreadable: "This deletion record cannot be read. Its files remain unchanged. Restore a readable record before continuing this deletion.",
  deletion_changed: "This account or its work has changed. Review a fresh deletion preview before confirming.",
  last_admin: "Keep at least one active admin.",
  forbidden: "This request is not permitted for the current account or origin: an admin-only request, a cookie request from another origin, or a change to something the account can view but cannot make. A refused change has no effect.",
  invalid_link: "This sign-in link is unavailable, expired, replaced or already used.",
  token_expired: "The API token has passed the expiry it was created with and no longer works. Create a new token; the expired one stays listed until it is revoked.",
  rule_refused: "An instance rule an admin sets refuses this action for the current account: creating an API token, publishing a map or changing a live publication, adding a database connection or pointing one at another host, port or database, or importing from a link. The refusal's rule field names the rule as PATCH /api/instance/settings takes it. Nothing changed, and what already exists keeps working.",
  current_password_required: "Enter your current password to make this change.",
  authentication_busy: "Sign-in is busy right now. Try again in a few seconds.",
  ingress_unavailable: "Trusted socket provenance is unavailable. Authentication entry and published reads cannot proceed.",
  public_access_paused: "Public access to this instance is paused.",
  published_maps_busy: "Many published maps are being opened at once, and this one's turn did not come in time. Try again in a few seconds.",
  geometry_not_supported: "Set geometry is available only for file uploads and URL imports.",
  geometry_choice_invalid: "The geometry choice cannot be applied. The message explains the projection, source or validator issue.",
  geometry_in_flight: "A geometry edit or refresh is already running for this table or URL import group.",
  unsupported_format:
    "The uploaded file type is not one of the supported formats.",
  unsupported_image: "The picture is not a still JPEG, PNG or WebP image: another kind, an animated image, or one that is damaged or incomplete. Nothing changed.",
  image_too_large: "The picture has more pixels than the fixed limit of 64 million, read from its header before any pixel is decoded. Nothing changed.",
  upload_too_large: "The upload exceeds its size cap: the configured upload cap, or a picture's fixed 10 MB.",
  archive_too_large:
    "The archive's unpacked content exceeds the configured upload size cap.",
  remote_fetch_failed:
    "The remote file could not be fetched (unreachable, denied, or missing).",
  remote_fetch_abandoned:
    "The outbound request was abandoned before it finished, because whoever asked for it stopped waiting.",
  remote_too_large: "The remote file exceeds the configured remote size cap.",
  remote_timeout:
    "The remote fetch exceeded the configured remote time bound.",
  egress_blocked:
    "The destination address is blocked by the egress policy (loopback, private, link-local, or metadata space); the configured allowlist admits exceptions.",
  imagery_unavailable:
    "The satellite imagery did not answer a tile the instance relays with one: it could not be reached, its address is refused by the egress policy, it answered an error, too slowly, past the size bound or with something other than a raster image, or its tile address carries a user name or password and is not drawn. The message says which, never the tile address or its key.",
  area_too_large:
    "The selected area exceeds the import budget for the chosen theme.",
  name_taken:
    "A table of that name already exists. Operations never replace or rename " +
    "around an existing table. The same answer refuses a PostGIS connection " +
    "named like another of the account's connections. Choose another name.",
  not_refreshable:
    "The table has no remote source that can be run again, or what the " +
    "source has now would put the table back or empty it. The message says " +
    "which, and the table stays as it is.",
  dependencies_unresolved:
    "A layer's or workflow step's statement could not be analyzed, or the " +
    "check ran out of time, so the tables a map or workflow reads, or " +
    "what reads a table, cannot be listed completely. Fix the SQL and try " +
    "again.",
  export_failed:
    "The project archive could not be assembled; nothing was delivered. " +
    "Retry, and check the server's disk space if it recurs.",
  refresh_in_flight:
    "A refresh of this table (or its OSM import group) is already running; retry when it completes.",
  connection_failed:
    "The database connection failed (unreachable, certificate refused, authentication, or missing extension).",
  connection_password_required:
    "Enter the password again when changing the host or port, or turning off SSL or the certificate check.",
  malformed_file: "The file could not be parsed as its declared format.",
  request_body_too_large:
    "The request body exceeds its documented byte limit.",
  mcp_read_failed: "The read could not be completed because its response could not be received.",
  mcp_transport_failed: "The operation's response could not be received. Its outcome is unknown.",
  mcp_response_invalid: "The instance returned a response that does not match this operation's documented result.",
  history_changed: "The map's history or the drawing changed since you read it. Nothing was undone or redone. Read the map's history again.",
  stale_revision: "This item has changed. Reload it before trying again.",
  settings_changed: "The choices for readers changed since you read them. Nothing was saved or published. Read them again.",
  undo_unavailable: "This can no longer be undone, because it was moved in the meantime. Nothing changed.",
  invalid_request: "The request was malformed or failed validation, including a missing or malformed required edit revision. Read the item before a covered write.",
  not_found: "The requested resource was not found.",
  sql_rejected: "The SQL was not an accepted read-only query.",
  sql_error: "The SQL failed to parse or execute.",
  table_missing: "The SQL of a layer names a table that does not exist. It may have been deleted.",
  query_timeout: "The query exceeded the configured timeout.",
  engine_memory_exceeded: "Trusted data work exceeded its shared memory or scratch budget. Reduce the work, or raise DEZFIL_TRUSTED_MEMORY_MB and restart.",
  data_processing_timeout: "Data processing exceeded its admitted time limit. An admin can change Data processing time limit for new work; a picture's limits are fixed.",
  request_timeout: "The request body was not received within 300 s.",
  upload_stalled: "The upload sent no body bytes for 60 seconds. Retry the upload.",
  render_bytes_exceeded: "The features to draw exceed the configured byte limit.",
  query_engine_ended: "The query engine stopped while it ran this query. It starts again by itself. If this query stops it once more, change the query.",
  query_memory_exceeded:
    "The query exceeded the configured engine memory budget for user SQL.",
  query_result_too_large:
    "The result is too large to return: more than 32 MB in total, or one non-geometry value over 2 MB. Select fewer rows or columns, or shorten the value.",
  tile_build_timeout:
    "Preparing the layer for the map took longer than this server allows.",
  tile_build_too_large:
    "Preparing the layer for the map took more disk space than this server allows for one layer.",
  render_cap_exceeded:
    "The layer has more features or cells than can be drawn at once, and the way it is drawn cannot be split into tiles. Filter it, or draw it as hex bins or a grid with larger cells.",
  tiler_unavailable:
    "The layer has more than can be drawn at once, and this server has no tile builder to split it into tiles. Filter the layer, or install the tile builder.",
  tile_build_failed: "The layer could not be prepared for the map.",
  render_unavailable:
    "The image renderer's browser is not available on this instance, so image export cannot run.",
  render_timeout:
    "The image render exceeded the configured export render budget (queue wait included).",
  render_failed:
    "The image could not be rendered. Retry; if it persists, the instance's renderer needs attention.",
  look_target_missing:
    "No map was named for the check and none is in context, so there is nothing to render.",
  look_image_too_large:
    "No image of the map fits inside the check's byte bound at any documented size, so none was returned.",
  look_image_unavailable:
    "The image of this check is no longer kept on this instance: it was evicted under the retention bounds or did not survive a restart. It is never rendered again.",
  attachment_too_large:
    "The tool attachment exceeds the configured cap; narrow the export or raise the cap.",
  operation_timeout:
    "The operation exceeded the configured execution budget for a run. Time spent waiting for the lane is not counted against it.",
  operation_queue_full:
    "Too many operations are already queued; the run was refused rather than accepted into a queue that would not drain. Retry once some complete.",
  run_in_flight:
    "This workflow already has a run in flight; a workflow runs one at a time. Wait for it, or cancel it, then run again.",
  plan_changed:
    "The workflow or one of its tables changed since this run was confirmed, so nothing started. Check what will run now, then confirm again.",
  no_step_can_run:
    "No step can run, so nothing started. The answer names the first step and what is wrong with it.",
  no_pending_edit:
    "No change is waiting for a run on this step, so nothing was discarded. If you saw one waiting, a run has finished since and the change counts now.",
  removed_step_gone:
    "There is no record of that step for you to bring back. A workflow keeps the last 50 steps removed from it, each for the person who removed it and for the workflow's owner, and none when it changes hands or its project changes. Add the step again instead.",
  operation_interrupted:
    "The server stopped while this run was in the lane, so it did not finish. Nothing partial was kept; run it again.",
  input_changed:
    "An input was replaced while the run was waiting, so the answers it had prepared belong to data that is no longer there. Nothing was written; run it again against the current data.",
  geocoder_unconfigured:
    "The service that finds addresses is not set up on this server (Address finder in Settings, or DEZFIL_GEOCODER_URL), so an operation that asks a provider for addresses cannot run. The message says which one to change now.",
  geocoder_failed:
    "The configured geocoding endpoint did not answer, twice in a row. The run published nothing rather than recording an absent answer as an address that does not exist.",
  isochrone_unconfigured:
    "The service that works out travel times is not set up on this server (Travel time in Settings, or DEZFIL_ISOCHRONE_URL), so an operation that asks a provider for travel-time areas cannot run. The message says which one to change now.",
  isochrone_failed:
    "The configured routing endpoint did not answer, twice in a row. The run published nothing rather than recording an absent answer as an unreachable origin.",
  service_address_unreadable:
    "A service address, or the satellite imagery's tile template, an admin saved in Settings cannot be read with this instance's encryption key, which changed after it was saved. The service, or the imagery style, refuses rather than reach a default; an admin saves the address again.",
  basemap_not_offered:
    "The basemap a map write or an undo or redo would put a map on is one this instance does not offer now: a style an admin hid, or, while style addresses on single maps are off, a style address the basemap library does not offer. It cannot be chosen anew. The refusal's setting field names the switch, as PATCH /api/instance/settings takes it. Nothing changed; a map already on that basemap keeps it, and Auto is always offered.",
  measurement_crs_unavailable:
    "The data is too wide to measure a distance over in ground metres: in a projection centred on it, a distance at its widest point would be off by more than 1 %, or it crosses the antimeridian. The message names its width and extent. Split it by region and measure each part; an area over the same data succeeds and records the global projection it used.",
  operation_superseded:
    "The step this run belonged to was changed or removed while it was working, so the run lost its authority to publish and wrote nothing. What it would have produced is no longer what the step means.",
  widget_layer_missing:
    "The widget references a layer that no longer exists, so its value cannot be computed.",
  column_unavailable:
    "The write introduces a reference to a column the layer's result does not provide, or provides with a type the channel cannot use, so it was refused; stored references are never retro-refused.",
  field_not_published:
    "The selection references a field the published surface does not declare: outside the layer's effective published field set and not a published widget's field.",
  catalogue_not_published:
    "A published layer or widget whose SQL reads the instance's catalogue does not evaluate on the link while its owner holds tables the map does not name: a published map reaches only the tables its own layers name, and the link would otherwise disclose the others.",
  selection_incompatible:
    "The selection's values cannot be evaluated against its field's type (for example a time range on a non-time field); it was refused before evaluation.",
  rate_limited: "Too many requests or sign-in attempts; retry after the indicated delay.",
  catalogue_too_large: "The schema page exceeds 96 KiB. Request fewer tables or columns.",
  assistant_reservation_required: "Reserve a run with POST /api/assistant/runs, then send its id as runId.",
  assistant_run_unavailable: "This run identity is unavailable and cannot execute.",
  assistant_run_conflict: "This run identity is already bound to different input.",
  assistant_capacity: "Eight assistant runs are running or waiting for confirmation. Your reservation stays for a retry. Read GET /api/assistant/pending; abandon a pending turn with DELETE /api/assistant/runs/{id}, or wait for one to finish.",
  assistant_reservation_limit: "This account holds two unsubmitted reservations, the most it may. Send a message on one, release one with DELETE /api/assistant/runs/{id}, or wait: they expire after five minutes.",
  assistant_run_state: "This operation is not available in the current run state.",
  assistant_submission_too_large: "The assistant submission exceeds 128 KiB.",
  assistant_recovery_limit: "Further work stopped before the live recovery bound could be exceeded.",
  assistant_plan_unavailable: "What this run would do could not be read, so nothing started. Send a new message.",
  assistant_target_renamed: "What the question named was renamed or moved after it was asked, so the approved action did not run. The message says which. Send a new message.",
  assistant_action_uncertain: "The action outcome could not be established. Its declared resources may have changed.",
  assistant_action_interrupted: "The read was interrupted before completion.",
  assistant_action_not_admitted: "The run's page context does not admit this operation; nothing was performed. Runs under a /sql or workflow context admit only operations that declare themselves read-only, and none that reaches outside this server or asks for confirmation.",
  assistant_choice_invalid: "The submitted model choice is malformed: it must be an object whose optional model and effort are strings.",
  assistant_model_not_offered: "The requested model is not one this instance offers. GET /api/assistant lists the models it offers.",
  assistant_effort_not_offered: "The requested effort is not one the selected model offers. GET /api/assistant lists each model's own efforts.",
  assistant_effort_not_supported: "The selected model has no effort levels of its own, so it takes only the provider default. Send the effort \"default\", or no effort at all, or choose a model that offers levels. GET /api/assistant lists each model's own efforts.",
  assistant_context_invalid: "The submitted page context is malformed or refers to an incompatible object.",
  assistant_context_too_large: "Page context exceeds 64 KiB of UTF-8 JSON.",
  assistant_context_unavailable: "The page context could not be read from this instance.",
  assistant_disabled:
    "The assistant has no key to answer you with: you have none of your own and the instance has none.",
  assistant_key_changed: "Your API key changed since this turn began. Send a new message.",
  assistant_auth:
    "A model key was rejected by its provider: your own, or the instance's. The message says which.",
  assistant_provider:
    "The model provider request failed (outage, quota, or network).",
  pending_unknown:
    "The referenced pending action is unknown; it may have expired with the server's working state.",
  pending_resolved:
    "The referenced pending action was already resolved; it will not run again.",
  pending_superseded:
    "A newer message superseded the referenced pending action, declining it.",
  invalid_sketch_feature:
    "The submitted sketch feature failed the structural gate: kind, geometry family, coordinate ranges, ring closure or the published vertex ceiling.",
  not_a_sketch:
    "The named table was not drawn on a map; sketch operations apply only to tables that were.",
  feature_not_found:
    "No drawn feature with the given id exists in the sketch table.",
  vertex_move_refused:
    "The vertex move was refused: only drawn polygons and freehand shapes offer vertex handles, and the index must name an existing vertex.",
  sketch_gone:
    "The sketch table was deleted or replaced while the change was in flight; nothing was written.",
  map_not_found: "No map exists with the given id.",
  template_not_listed:
    "No template with that id is shipped with this instance, downloaded to it or listed by the catalogue list it last read.",
  templates_catalogue_off:
    "An admin turned the template catalogue off (the templates.catalogue setting), so the server reaches it for nothing: no refresh, Test or download is sent. Shipped and downloaded templates still open and copy.",
  template_archive_too_large:
    "A template's archive is larger than the size the catalogue's index declares for it, or than the 150 MB a template archive may be; nothing was installed.",
  template_checksum_mismatch:
    "A template's archive arrived with another size or another SHA-256 than the catalogue's index declares; nothing was installed.",
  template_unpacked_too_large:
    "A template's archive unpacks past this instance's upload cap; nothing was installed.",
  template_malformed:
    "A template's archive is not one this server reads: not a readable ZIP holding one .dezfil folder, a document that is not JSON, or a table the upload's reader cannot read.",
  template_entry_escapes:
    "A member of a template's archive names a path outside its folder.",
  template_members_mismatch:
    "A template's documents name a member it does not hold, or it holds a member nothing names.",
  template_format_unsupported:
    "A template is in a format version this server does not read.",
  template_invalid:
    "A template's document fails the rules a client's document is held to, one of its layers or steps does not bind to the template's own data as a client's would or names one of its tables other than as a plain table reference (inside a string or a table function's argument, or qualified by a schema), or a layer draws more than the default of the render cap or of Bytes drawn per layer.",
  template_forbidden:
    "A template carries a publication, token, connection, service address or setting, which no template may.",
  template_picture_too_large:
    "A template's map picture is larger than its 2 MB bound.",
  template_licence_refused:
    "A template's data is under a licence that does not allow redistribution.",
  template_credit_missing:
    "A template's credit note does not name every source with its licence.",
  template_reference_outside:
    "A template's layer or step names a table that is neither the template's own nor the result of an earlier step, such as a person's table or another template's.",
  template_record_mismatch:
    "An installed template's files differ from the record written when it was installed, so it is refused rather than trusted.",
  template_not_installed:
    "That version of the template is listed by the catalogue but not on this server yet, so it cannot be copied; fetch it first (POST /api/templates/{id}/fetch), then copy. Nothing was created.",
  template_reference_unbound:
    "A layer or step of the template names a table the copy could not bind to the tables it makes, so the copy was refused whole and nothing was created.",
  internal: "An unexpected server error occurred.",
};

/** The message the published wire carries for a coded failure: exactly the
 * documented sentence for the code, never text from the engine, the tile
 * builder, or the runtime. An unknown code falls back to the internal
 * sentence rather than leaking anything. */
export function publishedMessage(code: string): string {
  return code in ERROR_CATALOGUE
    ? ERROR_CATALOGUE[code as ErrorCode]
    : ERROR_CATALOGUE.internal;
}

/** HTTP refusal statuses; errored-layer envelopes keep their successful HTTP status.
 *
 * Work that ran past its time answers 422 like work past its size, and never
 * 408: on a connection it used before, a browser takes a 408 to mean that the
 * server never got the request, and sends it again by itself. Chromium does it
 * once for each connection it holds; Firefox up to ten times, and then shows a
 * network error in place of the answer. */
export const RESOURCE_ERROR_STATUSES = {
  engine_memory_exceeded: 422,
  data_processing_timeout: 422,
  upload_stalled: 422,
  request_timeout: 422,
  render_bytes_exceeded: 422,
} as const satisfies Partial<Record<ErrorCode, number>>;

/** assistant_capacity when the refusal is the account's own share of the eight. */
export const ASSISTANT_ACCOUNT_CAPACITY = "This account has four assistant runs running or waiting for confirmation, the most one account may. Your reservation stays for a retry. Read GET /api/assistant/pending; abandon a pending turn with DELETE /api/assistant/runs/{id}, or wait for one to finish.";
