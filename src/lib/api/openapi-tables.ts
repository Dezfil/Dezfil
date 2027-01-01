import { MCP_UPLOAD_BODY_GUIDANCE } from "./request-bounds";
import { FILING_DESTINATION } from "./openapi-project-access";
import { datasetAccess } from "./openapi-dataset-access";
import { ownedCreationOp } from "./openapi-owned-creation";
import { LOCAL_ADD, LOCAL_DELETE, LOCAL_READ, REMOTE_REPLACE } from "./operation-mcp";
import { READ_ONLY, writes, resource } from "./operation-metadata";
import { ERROR_RESPONSE, op, jsonOk, pathParam } from "./openapi-helpers";
import { GEOMETRY_REFRESH_DESCRIPTION } from "./openapi-geometry-resource";
import { CSV_GEOMETRY_DESCRIPTION } from "./openapi-geometry";
import { PROJECT_SCOPE_PARAM } from "./openapi-projects";

export const TABLE_COLLECTION_PATHS = {
  "/api/tables": {
    get: op(datasetAccess({
      summary: "List tables",
      tag: "Tables",
      tool: "list_tables", mcp: LOCAL_READ,
      display: {"verb": "Listed the tables"},
      relevance: ["builder", "sql", "workflow"],
      effects: READ_ONLY,
      parameters: [PROJECT_SCOPE_PARAM],
      responses: {
        "200": jsonOk("#/components/schemas/TableList"),
      },
    })),
    post: ownedCreationOp(datasetAccess({
      summary: "Upload a file as one or more tables",
      description:
        "multipart/form-data with exactly one file part, named " +
        "`file` — a request with several file parts, or a file under " +
        "another field name, is refused without importing anything. " +
        "To upload a batch, repeat the request once per file. Accepts " +
        "GeoParquet, GeoJSON, CSV, Shapefile (as .zip), GeoPackage, " +
        "and KML/KMZ. A container holding several spatial layers " +
        "creates one table per layer; the answer enumerates them. " +
        "Reception and processing each get the Data processing time limit captured when receiving begins, with separate deadlines. " +
        "Changing the setting during receipt changes neither budget. No body byte for 60 seconds, including before the first byte, " +
        "answers 422 upload_stalled. Reception or processing expiry answers 422 data_processing_timeout, naming the work and admitted limit. " +
        "The first refusal is delivered without waiting for another byte or draining the body; the refused connection closes within five seconds. " +
        "Incomplete reception cancels on departure and removes its partial file. Complete uploads continue processing after departure. " +
        CSV_GEOMETRY_DESCRIPTION + " " + MCP_UPLOAD_BODY_GUIDANCE,
      tag: "Tables",
      storage: "write", tool: "upload_table", mcp: LOCAL_ADD,
      toolInput: { multipart: { field: "file", filename: "filename", content: "content_base64" } },
      display: {"verb": "Uploaded a file"},
      effects: writes(resource("tables", "", ["id", "tables.*.id"]), resource("projects")),
      parameters: [
        {
          name: "project",
          in: "query",
          required: false,
          schema: { type: "string" },
          description:
            "The project every created table joins — a " +
            "query parameter because the body is the file itself. An " +
            "unknown project refuses before the upload is received." + FILING_DESTINATION,
        },
      ],
      requestBody: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              properties: { file: { type: "string", format: "binary", description: MCP_UPLOAD_BODY_GUIDANCE } },
              required: ["file"],
            },
          },
        },
      },
      responses: {
        "201": jsonOk("#/components/schemas/ImportResult", "Created."),
      },
    })),
  },
};

export const TABLE_RESOURCE_PATHS = {
  "/api/tables/{name}/refresh": {
    post: op(datasetAccess({
      summary: "Refresh an imported table",
      description:
        "Re-runs the table's stored import (URL, Overture, and OSM " +
        "imports) and replaces its data atomically. A failed refresh " +
        "leaves the previous data fully intact. A web page at the link, " +
        "and a CSV, GeoJSON or Parquet file that has none of the table's " +
        "columns, answer 422 malformed_file. Dependent layers pick " +
        "up the refreshed data on their next render. Overture tables " +
        'accept an optional release ("latest" or a specific one) to ' +
        "move the stored import parameters — an explicit choice, never " +
        'implicit. "latest" never moves a table back: when the newest ' +
        "release known here is older than the table's own, it answers 409 " +
        "not_refreshable and the table stays as it is. So it does when the " +
        "release has no place of the stored category. Refreshing any table of an OSM import group re-runs " +
        "the stored query once (bypassing the cache) and updates every " +
        "table of the group together. Refresh is single-flight per " +
        "table (per group for OSM): while one runs, a second request " +
        "answers 409 refresh_in_flight without starting another build; " +
        "retry when the running refresh completes. A table deleted " +
        "while its refresh runs answers 404 not_found and nothing is " +
        "replaced. " + GEOMETRY_REFRESH_DESCRIPTION,
      tag: "Tables",
      storage: "write", tool: "refresh_table", mcp: REMOTE_REPLACE,
      display: {"verb": "Refreshed the table {subject}", "subject": {"resource": "tables", "argument": "name"}},
      effects: writes(resource("tables", "name"), resource("connections")),
      parameters: [pathParam("name", "Table name.")],
      requestBody: {
            "x-byte-limit": 16_777_216,
        required: false,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                release: {
                  type: "string",
                  description:
                    'Overture only: "latest" or a release like 2026-06-17.0. ' +
                    "A release asked for by its name may be an older one.",
                },
              },
            },
          },
        },
      },
      responses: {
        "200": jsonOk("#/components/schemas/Table", "Refreshed."),
      },
    })),
  },
  "/api/tables/{name}/features": {
    get: op(datasetAccess({
      summary: "Read a table's features as GeoJSON",
      description:
        "The table's features as a GeoJSON FeatureCollection, for " +
        "drawing it as a reference layer (the import dialog's map " +
        "legend and Select from Layer use this). A table that cannot " +
        "draw — no geometry column, more features than the render " +
        "cap, or a complete uncompressed answer over Bytes drawn per " +
        "layer — returns ok:false with a plain-language reason and no " +
        "features instead of an error. With sample=1 an over-cap table " +
        "draws its first cap-many features and flags the response as " +
        "sampled, unless that sample is itself over the byte limit.",
      tag: "Tables",
      tool: "get_table_features", mcp: LOCAL_READ,
      display: {"verb": "Read the features of the table {subject}", "subject": {"resource": "tables", "argument": "name"}},
      relevance: ["builder", "sql", "workflow"],
      effects: READ_ONLY,
      parameters: [
        pathParam("name", "Table name."),
        {
          name: "sample",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["1"] },
          description:
            "Draw a capped subset of an over-cap table instead of " +
            "refusing; the response carries sampled + totalCount. A " +
            "sample over Bytes drawn per layer is still refused.",
        },
      ],
      responses: {
        "200": {
          description: "The features, or an honest refusal.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  ok: { type: "boolean" },
                  name: { type: "string" },
                  geometryType: { type: ["string", "null"] },
                  featureCount: { type: "integer" },
                  geojson: {
                    type: "object",
                    description:
                      "FeatureCollection when ok; features carry a " +
                      "stable numeric id.",
                  },
                  sampled: {
                    type: "boolean",
                    description:
                      "True when a capped subset was drawn.",
                  },
                  totalCount: {
                    type: "integer",
                    description:
                      "The table's real row count when sampled.",
                  },
                  reason: {
                    type: "string",
                    description: "Why the table cannot draw, when not ok.",
                  },
                },
                required: ["ok", "name"],
              },
            },
          },
        },
      },
    })),
  },
  "/api/tables/{name}/picture": {
    get: op(datasetAccess({
      summary: "Read a table's small picture",
      description:
        "The table's shapes on the basemap that previews stand on, as a small " +
        "WebP: what a card of the Data page shows while its small maps are " +
        "on. A large table is drawn from an even share of its rows. The " +
        "picture is of the table as it is now. One that has not been made " +
        "yet is made by this server while somebody asks for it, one at a " +
        "time and after the pictures of maps, exports and readers of " +
        "published maps: until it is there the answer is 202, and a client " +
        "asks again every few seconds, no longer than it needs the picture. " +
        "A table with nothing to draw, or whose picture cannot be made now, " +
        "answers that there is none. A picture carries an entity tag and " +
        "may be kept by the client it was sent to, which asks again before " +
        "each use (`private, no-cache`); a request whose `If-None-Match` " +
        "names the current tag is answered 304, after the same check that " +
        "the reader reaches the table as a full read. The sizes share one " +
        "proportion, 720 by 290.",
      tag: "Tables",
      // UI sugar, as a map's card image is: outside the agent tool set.
      tool: false,
      effects: READ_ONLY,
      parameters: [
        pathParam("name", "Table name."),
        { name: "theme", in: "query", required: false, schema: { type: "string", enum: ["light", "dark"], default: "light" },
          description: "The theme of the basemap. Any other value is refused." },
        { name: "width", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 999999999 },
          description: "The width in screen pixels the picture will cover: the narrowest kept size at least that wide is answered, else the widest. " +
            "Anything but a positive whole number is refused." },
      ],
      responses: {
        "200": {
          description: "The picture, or that there is none.",
          headers: {
            ETag: { description: "The entity tag of the picture's bytes.", schema: { type: "string" } },
            "Cache-Control": { description: "private, no-cache for a picture; private, no-store otherwise.", schema: { type: "string" } },
          },
          content: {
            "image/webp": { schema: { type: "string", format: "binary" } },
            "application/json": { schema: { type: "object", properties: { state: { type: "string", const: "none" } }, required: ["state"] } },
          },
        },
        "202": { description: "The picture is being made, or waits to be.", content: { "application/json": {
          schema: { type: "object", properties: { state: { type: "string", const: "making" } }, required: ["state"] } } } },
        "304": { description: "The picture is unchanged: its entity tag matches If-None-Match." },
        "400": { ...ERROR_RESPONSE, description: "A theme or width the read does not take (invalid_request)." },
      },
    })),
  },
  "/api/tables/{name}/export": {
    get: op(datasetAccess({
      summary: "Download a table", storage: "download",
      description:
        "The table as a file download: geoparquet streams the " +
        "stored artifact byte-for-byte; geojson (spatial tables only) " +
        "and csv (geometry as WKT) are converted on the fly. The " +
        "response is an attachment named <table>.<ext>.",
      tag: "Tables",
      // A binary download for a browser, not an agent capability —
      // agents read data through SQL and the features endpoint.
      tool: false,
      effects: READ_ONLY,
      parameters: [
        pathParam("name", "Table name."),
        {
          name: "format",
          in: "query",
          required: false,
          schema: {
            type: "string",
            enum: ["geoparquet", "geojson", "csv"],
            default: "geoparquet",
          },
          description: "Download format; geoparquet when omitted.",
        },
      ],
      responses: {
        "200": {
          description: "The file, as an attachment.",
          content: {
            "application/octet-stream": {
              schema: { type: "string", format: "binary" },
            },
          },
        },
        "400": {
          description:
            "Unknown format, or GeoJSON asked of a non-spatial table.",
        },
      },
    })),
  },
  "/api/tables/{name}": {
    get: op(datasetAccess({
      summary: "Inspect a table",
      description: "Schema, row count, and a fifty-row preview. Preview text values, and the registered geometry column's WKT, longer than 512 characters show their first 512 characters followed by an ellipsis (…); other values, nested values, additional geometry columns, the schema, the row count and the stored data are never excerpted. The complete uncompressed UTF-8 JSON answer, including metadata, schema and envelope, is limited to 33,554,432 bytes (32 MiB); a non-geometry column value after excerpts, including nested values and escaping, to 2,097,152 bytes (2 MiB). Equality is admitted. Only the registered native geometry column, emitted as WKT, is exempt from the cell ceiling. Exceeding either bound refuses the whole inspection with HTTP 422 query_result_too_large, without partial data. The limits have no setting and do not apply to layer reads, table map features, file exports or owner deletion. A refused inspection leaves the table detail and its set-geometry panel unavailable.",
      tag: "Tables",
      tool: "inspect_table", mcp: LOCAL_READ,
      display: {"verb": "Inspected the table {subject}", "subject": {"resource": "tables", "argument": "name"}},
      relevance: ["builder", "sql", "workflow"],
      effects: writes(resource("tables", "name")),
      parameters: [pathParam("name", "Table name.")],
      responses: {
        "200": jsonOk("#/components/schemas/TableInspection"),
        "422": ERROR_RESPONSE,
      },
    })),
    delete: op(datasetAccess({
      summary: "Delete a table",
      tag: "Tables",
      storage: "recovery", tool: "delete_table", mcp: LOCAL_DELETE,
      display: {"verb": "Deleted the table {subject}", "subject": {"resource": "tables", "argument": "name"}},
      effects: writes(resource("tables", "name"), resource("projects")),
      confirmation: {"target": "Delete {target}?", "button": "Delete table", "consequence": "This deletes the table and its data. Layers that read it will lose their source.", "subject": {"path": "/api/catalogue/tables?names={name}", "argument": "name", "name": "qualifiedName", "collection": "tables", "identity": "qualifiedName", "otherwise": "/api/tables/{name}"}},
      confirm: true,
      parameters: [pathParam("name", "Table name.")],
      responses: { "204": { description: "Deleted." } },
    })),
  },
  "/api/tables/{name}/readers": {
    get: op(datasetAccess({
      summary: "What reads a table",
      description:
        "Ask before deleting one of your own tables: every saved map layer " +
        "and workflow step whose current definition reads it. A layer's " +
        "query, a SQL step's query and a verb's table parameters are " +
        "analyzed with the product's own binding rules: a plain name is the " +
        "table of the map's or workflow's SQL home, a qualified name is that " +
        "owner's table, a workflow's declared output is never a same-named " +
        "home table, and comments, strings, aliases, CTEs and the engine's " +
        "own catalogues never count. A pending edit is read in place of the " +
        "step it edits; hidden layers and steps that never ran count; a step " +
        "that only produces the table does not. Templates and the builder's " +
        "one-step records are not read. Readers in maps and workflows you can " +
        "open are listed, maps first then workflows, each by name and then " +
        "layer or step order; the others are only counted in `unlisted`, " +
        "and nothing else about them is answered. Only the table's owner may " +
        "ask; anyone else who reaches it answers forbidden, as a delete does. " +
        "A definition that cannot be analyzed, or a check that outlives its " +
        "budget, fails the whole read with `dependencies_unresolved`: a " +
        "shorter list never presents as complete. With " +
        "`allowIncomplete=true` a definition that cannot be analyzed is " +
        "left out instead: the answer then carries `complete`, false when " +
        "anything was left out, and `unread`, the maps and workflows you " +
        "can open that hold such a query. The table may have readers beyond " +
        "an incomplete list. A check that outlives its budget is refused " +
        "either way.",
      tag: "Tables",
      tool: "list_table_readers", mcp: LOCAL_READ,
      display: {"verb": "Read what reads the table {subject}", "subject": {"resource": "tables", "argument": "name"}},
      effects: READ_ONLY,
      parameters: [
        pathParam("name", "Table name, or its identifier."),
        {
          name: "allowIncomplete",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["true", "false"], default: "false" },
          description:
            "true answers with the readers that could be found, marked with " +
            "`complete`, when a query somewhere cannot be analyzed. By " +
            "default such a check is refused.",
        },
      ],
      responses: {
        "200": jsonOk("#/components/schemas/TableReaders"),
        "400": ERROR_RESPONSE,
        "403": ERROR_RESPONSE,
        "422": ERROR_RESPONSE,
      },
    })),
  },
};

export const TABLE_SCHEMAS = {
  TableReaders: {
    type: "object",
    additionalProperties: false,
    required: ["table", "readers", "unlisted"],
    properties: {
      table: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "rowCount"],
        properties: { id: { type: "string" }, name: { type: "string" }, rowCount: { type: "integer" } },
      },
      readers: {
        type: "array",
        description: "The readers in maps and workflows the caller can open: maps first, then workflows, each by name, then layer or step order. Two layers of one map are two entries.",
        items: {
          oneOf: [
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "map", "layer"],
              properties: {
                kind: { type: "string", const: "layer" },
                map: {
                  type: "object",
                  additionalProperties: false,
                  required: ["id", "name", "published"],
                  properties: { id: { type: "string" }, name: { type: "string" }, published: { type: "boolean" } },
                },
                layer: {
                  type: "object",
                  additionalProperties: false,
                  required: ["id", "name"],
                  properties: { id: { type: "string" }, name: { type: "string" } },
                },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "workflow", "step"],
              properties: {
                kind: { type: "string", const: "step" },
                workflow: {
                  type: "object",
                  additionalProperties: false,
                  required: ["id", "name"],
                  properties: { id: { type: "string" }, name: { type: "string" } },
                },
                step: {
                  type: "object",
                  additionalProperties: false,
                  required: ["id", "position", "operation", "label"],
                  properties: {
                    id: { type: "string" },
                    position: { type: "integer", description: "The step's place in its workflow, from 1." },
                    operation: { type: "string", description: "The operation's catalogue id." },
                    label: { type: "string", description: "The operation's catalogue label, as the canvas shows it." },
                  },
                },
              },
            },
          ],
        },
      },
      unlisted: {
        type: "integer",
        description: "How many more layers and steps read the table in maps and workflows the caller cannot open. They are never named or described.",
      },
      complete: {
        type: "boolean",
        description: "Present only with `allowIncomplete=true`. False when a query could not be analyzed, so the table may have readers that are neither listed nor counted.",
      },
      unread: {
        type: "array",
        description: "Present only with `allowIncomplete=true`: the maps and workflows the caller can open that hold a query that could not be analyzed, maps first, each by name. Empty beside `complete: false` when every such query is out of the caller's sight.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "name"],
          properties: { kind: { type: "string", enum: ["map", "workflow"] }, id: { type: "string" }, name: { type: "string" } },
        },
      },
    },
  },
  Table: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      qualifiedName: {
        type: "string",
        description:
          "The name the caller would type for this table: its plain " +
          "name when it is the caller's own, <sql name>.<name> when it " +
          "is another owner's, which tells two same-named tables " +
          "apart. Present on every listing and read.",
      },
      owner: {
        $ref: "#/components/schemas/Person",
        description: "The table's owner. Present on every listing and read.",
      },
      sourceFilename: {
        type: ["string", "null"],
        description:
          "The file this table arrived as. Null for a derived " +
          "table, whose output never was a file, and, to anyone but " +
          "its owner, for a PostGIS snapshot, whose remote schema and " +
          "table belong to its owner's connection.",
      },
      format: {
        type: "string",
        enum: [
          "geoparquet",
          "geojson",
          "csv",
          "shapefile",
          "geopackage",
          "kml",
        ],
      },
      geometryColumn: { type: ["string", "null"] },
      geometryType: { type: ["string", "null"] },
      geometryRecord: {
        anyOf: [{ $ref: "#/components/schemas/GeometryRecord" }, { type: "null" }],
        description: "Applied automatic CSV recognition or a manual file/URL geometry choice. Null after clear or recognition without a choice; legacy absence is preserved until geometry is set.",
      },
      geometryCandidates: {
        type: "array",
        items: { $ref: "#/components/schemas/GeometryCandidate" },
        description: "Automatic CSV recognition evidence. Manual geometry edits clear this stored sample; GET geometry recomputes current candidates. Legacy absence is preserved until a correction.",
      },
      crsAssumed: { type: "boolean" },
      headerSuspect: {
        type: "boolean",
        description:
          "True when a CSV's detected column names betrayed a " +
          "broken read: a name containing a comma (the header was " +
          "never split), or most names numeric or blank (the first " +
          "data row was taken as the header). Advisory only — the " +
          "import succeeded and nothing is blocked. Always false " +
          "for non-CSV sources and derived tables; a refresh " +
          "recomputes it.",
      },
      rowCount: { type: "integer" },
      createdAt: { type: "string" },
      source: {
        type: "string",
        enum: [
          "upload",
          "url",
          "overture",
          "osm",
          "postgis",
          "operation",
          "sketch",
          "template",
        ],
        description:
          "Which source created the table; " +
          '"operation" for a table an operation produced; ' +
          '"sketch" for a table drawn on a map — its ' +
          "sourceParams carry mapId, mapName and layerId; " +
          '"template" for a table a copy of a template made — its ' +
          "sourceParams carry the template's id (`template`) and the " +
          "`version` it was copied from. A template's table is never " +
          "refreshed: the copy is the caller's to change.",
      },
      sourceParams: {
        type: ["object", "null"],
        description:
          "As stored for the caller's own table. For another owner's, " +
          "null when it would name a connection (a PostGIS snapshot shows " +
          "its source kind and nothing more) or a map the caller does not " +
          "reach. " +
          "For another owner's derived table, `inputs` lists only the " +
          "inputs the caller reaches; its `sql` and `parameters` are as stored. " +
          "Parameters that re-run the import (e.g. { url }); null " +
          "for single-file uploads. A CSV from a link also records how " +
          "its columns were read, in `csvColumns`, and every refresh reads " +
          "them so again: `commaNumbers` are the columns of numbers with a " +
          "decimal comma, `unsettled` those read so once though no value " +
          "settled it, `texts` those that stay text, `dates` says whether the " +
          "`day`, the `month` or the `year` stands first in a column of " +
          "dates between slashes, dashes or spaces, and `asText` lists " +
          "each column of numbers that is text in the last file, with the " +
          "first `value` that is not a number like the others, or null " +
          "where its commas can stand before decimals or before thousands. " +
          "A column of dates is listed there too, with `dates: true`: its " +
          "`value` is not a date like the others, or null where nothing " +
          "says which number is the day. " +
          "The next file that fits makes such a column numbers or dates again. " +
          "A step's result that could not be added to its workflow's " +
          "project, as while the project's owner is deactivated, records " +
          "`waitsForProject: true`, and the step's next run adds it. " +
          "A table drawn on a map records the map (`mapId`, and its name " +
          "at the time as `mapName`) and the layer its first shape made " +
          "(`layerId`). Where that shape was sent with an id, `begun` " +
          "holds it as `featureId`, with the map's `editRevision` that the " +
          "new layer left: the same shape sent again is answered from it. " +
          "Container-format tables " +
          "also record { layer, group? } — the source layer and, " +
          "for multi-layer imports, the shared group id; for " +
          "uploads these describe provenance only, since uploads " +
          "are never refreshable. For a derived table this " +
          "records the operation that produced it (`operation`, the " +
          "catalogue's identifier), its parameters, the SQL that ran " +
          "(`sql`), its inputs by id as well as by name (`inputs`), " +
          "and when it ran (`ranAt`); the inspection resolves those " +
          "inputs into its own `inputs` field. A table produced by an " +
          "operation that asked a **provider** carries a " +
          "`disclosure` — the request it made: the endpoint's host " +
          "and path (`endpoint`, null when none was recorded) and the " +
          "request's other recorded facts, each operation's own — " +
          "and **no `sql` at all**: its statement names a private " +
          "staging path, and an absence is a better contract than a " +
          "redaction that must never miss. The disclosure's endpoint " +
          "is host and path only; the query string, where a key " +
          "travels, is never recorded anywhere. A reader may rely on " +
          "these fields as the durable provenance of the table: the " +
          "workflow canvas's Provenance tab shows them and " +
          "recomputes nothing.",
      },
      importedAt: {
        type: ["string", "null"],
        description:
          "When this table's data was last produced — the import's " +
          "last run, or for a derived table the run that " +
          "wrote it.",
      },
      inputs: {
        type: ["array", "null"],
        description:
          "For a derived table: the inputs its run recorded, " +
          "resolved by the id each was recorded under. An input whose " +
          "id no longer exists reads as missing — never as whatever " +
          "now carries its name. Resolved within the caller's reach: " +
          "the table's owner reads an input they no longer reach as " +
          "missing, exactly as a deleted one; anyone else reads only " +
          "the inputs they reach.",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: {
              type: "string",
              description: "The name recorded when the run happened.",
            },
            currentName: {
              type: "string",
              description: "The name that id carries now, if it exists.",
            },
            missing: { type: "boolean" },
            nameReclaimed: {
              type: "boolean",
              description:
                "The recorded name now belongs to a different table.",
            },
          },
        },
      },
      sizeBytes: {
        type: ["integer", "null"],
        description:
          "Size of the stored GeoParquet artifact in bytes; " +
          "present on listings and inspections, null if the file is " +
          "missing.",
      },
      projectIds: {
        type: "array",
        items: { type: "string" },
        description:
          "The projects this table is in that the caller reaches, and " +
          "for the caller's own table every project it is in, one they " +
          "no longer reach included (they withdraw it with PATCH " +
          "/api/projects/{id}/members); empty = in no project. A table " +
          "can be in several; the order carries no meaning.",
      },
    },
  },
  TableList: {
    type: "array",
    items: { $ref: "#/components/schemas/Table" },
  },
  ImportResult: {
    description:
      "An import answer. Single-table formats answer with the " +
      "created table, and with `skipped` where it lacks something of " +
      "the file. Container formats (Shapefile zip, " +
      "GeoPackage, KML/KMZ) can hold several layers: the answer is " +
      "then the first created table plus `tables` — every table the " +
      "import created, one per spatial layer — and `skipped`, the " +
      "members that did not become tables and why. An entry of " +
      "`skipped` with `imported: true` was not left out: its table was " +
      "made, and the reason says what is missing in it or does not " +
      "show on a map: rows without a geometry, shapes that lie " +
      "outside the world, attributes for some of its shapes. A CSV has " +
      "such an entry when its lines look like several columns but came " +
      "as one, and when its first lines are left out for not fitting " +
      "the rest.",
    allOf: [
      { $ref: "#/components/schemas/Table" },
      {
        type: "object",
        properties: {
          tables: { $ref: "#/components/schemas/TableList" },
          skipped: {
            type: "array",
            items: {
              type: "object",
              properties: {
                layer: { type: "string" },
                reason: { type: "string" },
                imported: { type: "boolean" },
              },
            },
          },
        },
      },
    ],
  },
};

export const TABLE_INSPECTION_SCHEMAS = {
  TableInspection: {
    allOf: [
      { $ref: "#/components/schemas/Table" },
      {
        type: "object",
        properties: {
          columns: { $ref: "#/components/schemas/ColumnList" },
          preview: { type: "array", items: { type: "object" } },
          refreshedWith: {
            type: "integer",
            minimum: 1,
            description:
              "How many other tables of the same import a refresh of this one replaces with it, for an OpenStreetMap import or a file with several layers. " +
              "Absent when it is refreshed alone, and on another owner's table.",
          },
        },
      },
    ],
  },
  ColumnList: {
    type: "array",
    items: {
      type: "object",
      properties: {
        name: { type: "string" },
        type: { type: "string" },
      },
    },
  },
};
