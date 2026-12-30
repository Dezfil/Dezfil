import { FILING_DESTINATION } from "./openapi-project-access";
import { connectionAccess } from "./openapi-connection-access";
import { datasetAccess } from "./openapi-dataset-access";
import { ownedCreationOp } from "./openapi-owned-creation";
import { LOCAL_DELETE, LOCAL_READ, REMOTE_ADD, REMOTE_READ, REMOTE_REPLACE } from "./operation-mcp";
import { READ_ONLY, toGivenAddress, writes, resource } from "./operation-metadata";
import { ERROR_RESPONSE, op, jsonOk, pathParam } from "./openapi-helpers";
import { HTTP_API_GUIDE_URL } from "@/lib/docs-site";

const PROTECTION_INPUT_CONTRACT =
  " channel_binding=require is left out, and SSL and the certificate check stand in its place: " +
  "refused with ssl or sslVerify false, or a mode without SSL. " +
  "Both string forms refuse unsupported protection requests before source contact or " +
  "explicit-field overrides. " +
  "Every occurrence is checked, with case-insensitive " +
  "names; encoding, repeats and URI fragments cannot hide a refusal. HTTP 400 invalid_request: " +
  "This connection string uses the unsupported protection parameter sslrootcert; " +
  "Dezfil supports connection fields, SSL and the certificate check. The first refused " +
  "parameter's name replaces sslrootcert; the SSL-mode refusal wins. " +
  "Saved connections are not rechecked because their original string was never stored. " +
  `See ${HTTP_API_GUIDE_URL} (Connections) for parameter dispositions.`;

const SSL_VERIFY =
  "True also checks the server before signing in: a trusted authority must " +
  "have issued its certificate for the host as given. True without SSL is refused.";

export const CONNECTION_PATHS = {
  "/api/connections/postgis": {
    get: op(connectionAccess({
      summary: "List PostGIS connections",
      description:
        "Saved connections — passwords are write-only and never appear " +
        "in any response.",
      tag: "Connections",
      tool: "list_postgis_connections", mcp: LOCAL_READ,
      display: {"verb": "Listed the PostGIS connections"},
      effects: READ_ONLY,
      responses: {
        "200": jsonOk("#/components/schemas/PgConnectionList"),
      },
    })),
    post: ownedCreationOp(connectionAccess({
      summary: "Create a PostGIS connection",
      description:
        "Tests the connection first and saves only on success — " +
        "nothing broken is ever stored. A new connection requires SSL and " +
        "checks the server's certificate unless the request says otherwise. " +
        "The password is encrypted at rest and never returned.",
      tag: "Connections",
      tool: "create_postgis_connection", mcp: REMOTE_ADD,
      display: {"verb": "Created the connection {subject}", "subject": {"resource": "connections", "result": "id", "name": ["name"]}},
      effects: toGivenAddress(writes(resource("connections", "", "id")), "database", "url", "host"), confirm: true,
      confirmation: {
        target: "Connect to {address} and save the connection?",
        button: "Add connection",
        consequence: "This server signs in to the database at {host} with the username and password given.",
        subject: { path: null, argument: "name", name: "" },
      },
      requestBody: {
            "x-byte-limit": 16_777_216,
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                name: { type: "string" },
                url: {
                  type: "string",
                  writeOnly: true,
                  description:
                    "A Postgres URL or libpq key-value string. It is " +
                    "interpreted once and never stored or returned. " +
                    "No port means 5432. " +
                    "SSL mode verify-full requires SSL and checks the " +
                    "certificate; require requires SSL alone; prefer, disable " +
                    "and allow map to SSL not required (outgoing prefer, which " +
                    "may still negotiate TLS). Verify-ca, unknown " +
                    "and conflicting repeated modes are refused before source " +
                    "contact, even with explicit fields. Identical repeats are " +
                    "accepted; empty modes are absent. " +
                    "Absent mode defaults to verify-full on create. " +
                    "Explicit fields override only a valid URL." + PROTECTION_INPUT_CONTRACT,
                },
                host: { type: "string" },
                port: { type: "integer", default: 5432 },
                database: { type: "string" },
                username: { type: "string" },
                password: {
                  type: "string",
                  writeOnly: true,
                  description: "Write-only — never echoed back.",
                },
                ssl: { type: "boolean", default: true },
                sslVerify: {
                  type: "boolean",
                  description:
                    SSL_VERIFY + " Omitted, it is true with SSL, unless the " +
                    "url says sslmode=require without channel_binding=require.",
                },
              },
              required: ["name"],
            },
          },
        },
      },
      responses: {
        "201": jsonOk(
          "#/components/schemas/PgConnection",
          "Created and tested.",
        ),
        "409": { ...ERROR_RESPONSE, description: "name_taken: Another of the account's connections has this name. Nothing was saved, and the database was not contacted unless the name was taken while it was being tested." },
      },
    })),
  },
  "/api/connections/postgis/{id}": {
    patch: op(connectionAccess({
      summary: "Update a PostGIS connection",
      description:
        "Accepts any subset of editable fields. Connectivity changes " +
        "are tested as a merged candidate before storage. A blank or " +
        "omitted password keeps the stored password only when the host " +
        "and port still identify the saved endpoint and the update does " +
        "not turn SSL or its certificate check off. Changing the host or " +
        "port, or turning either off, requires an entered password. So does every change but " +
        "the name's where the instance's encryption key cannot read the stored one, as after a " +
        "restore with another key. When the connection's address, user, password or protection was " +
        "changed while the update was being tested, 409 input_changed answers and nothing is saved: " +
        "read it again, then redo the change. Credentials and a submitted " +
        "URL are never returned.",
      tag: "Connections",
      tool: "update_postgis_connection", mcp: REMOTE_REPLACE,
      display: {"verb": "Updated the connection {subject}", "subject": {"resource": "connections", "argument": "id", "name": ["name"]}},
      effects: toGivenAddress(writes(resource("connections", "id")), "database", "url", "host", "port", "database", "username"), confirm: "when_address",
      confirmation: {
        target: "Point the connection {target} at {address} from now on?",
        button: "Change connection",
        consequence: "This server signs in to the database at {host}, and later refreshes read from it.",
        subject: { path: "/api/connections/postgis", argument: "id", name: "name", collection: "", identity: "id" },
      },
      parameters: [pathParam("id", "Connection id.")],
      requestBody: {
            "x-byte-limit": 16_777_216,
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                name: { type: "string" },
                url: {
                  type: "string",
                  writeOnly: true,
                  description:
                    "A Postgres URL or libpq key-value string. An " +
                    "individually supplied field wins over its valid URL part. " +
                    "No port means 5432, not the saved one. " +
                    "SSL mode verify-full requires SSL and checks the " +
                    "certificate; require requires SSL alone; prefer, disable " +
                    "and allow map to SSL not required (outgoing prefer, which " +
                    "may still negotiate TLS). Verify-ca, unknown " +
                    "and conflicting repeated modes are refused before source " +
                    "contact, even with explicit fields. Identical repeats are " +
                    "accepted; empty modes are absent. " +
                    "Absent mode retains the saved SSL settings on edit, and " +
                    "require keeps a saved certificate check." + PROTECTION_INPUT_CONTRACT,
                },
                host: { type: "string" },
                port: { type: "integer" },
                database: { type: "string" },
                username: { type: "string" },
                password: {
                  type: "string",
                  writeOnly: true,
                  description:
                    "Write-only. Blank or omitted keeps the stored password.",
                },
                ssl: {
                  type: "boolean",
                  description:
                    "True requires SSL; false does not require it. On a " +
                    "connection with the certificate check, false is refused " +
                    "unless sslVerify is false too.",
                },
                sslVerify: {
                  type: "boolean",
                  description:
                    SSL_VERIFY + " Omitted, a url with verify-full or " +
                    "channel_binding=require turns it on " +
                    "and a saved true stays: false alone turns it off.",
                },
              },
            },
          },
        },
      },
      responses: {
        "200": jsonOk("#/components/schemas/PgConnection"),
        "409": { ...ERROR_RESPONSE, description: "input_changed: Another change was saved while this one was being tested. name_taken: Another of the account's connections has this name. Nothing was saved." },
      },
    })),
    delete: op(connectionAccess({
      summary: "Delete a PostGIS connection",
      description:
        "Imported snapshots stay intact; their refresh then reports " +
        "the missing connection.",
      tag: "Connections",
      tool: "delete_postgis_connection", mcp: LOCAL_DELETE,
      display: {"verb": "Deleted the connection {subject}", "subject": {"resource": "connections", "argument": "id"}},
      effects: writes(resource("connections", "id")),
      confirmation: {"target": "Delete {target}?", "button": "Delete connection", "consequence": "Imported snapshots remain. Their refresh will require a connection.", "subject": {"path": "/api/connections/postgis", "argument": "id", "name": "name", "collection": "", "identity": "id"}},
      confirm: true,
      parameters: [pathParam("id", "Connection id.")],
      responses: { "204": { description: "Deleted." } },
    })),
  },
  "/api/connections/postgis/{id}/test": {
    post: op(connectionAccess({
      summary: "Test a PostGIS connection",
      description:
        "Reachability, authentication, and PostGIS presence — each " +
        "failure is specific.",
      tag: "Connections",
      tool: "test_postgis_connection", mcp: REMOTE_REPLACE,
      display: {"verb": "Tested the connection {subject}", "subject": {"resource": "connections", "argument": "id"}},
      effects: writes(resource("connections", "id")),
      parameters: [pathParam("id", "Connection id.")],
      responses: {
        "200": jsonOk("#/components/schemas/PgConnection"),
      },
    })),
  },
  "/api/connections/postgis/{id}/tables": {
    get: op(connectionAccess({
      summary: "List relations on a PostGIS connection",
      description:
        "Lists importable tables, views, and materialized views with " +
        "independent PostGIS-extension membership, geometry or geography " +
        "facts, and honest planner-estimate states.",
      tag: "Connections",
      tool: "list_postgis_tables", mcp: REMOTE_READ,
      display: {"verb": "Listed the relations of the connection {subject}", "subject": {"resource": "connections", "argument": "id"}},
      effects: READ_ONLY,
      parameters: [pathParam("id", "Connection id.")],
      responses: {
        "200": {
          description: "The source database's tables.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  tables: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        schema: { type: "string" },
                        table: { type: "string" },
                        kind: {
                          type: "string",
                          enum: ["table", "view", "materialized_view"],
                        },
                        system: {
                          type: "boolean",
                          description:
                            "True only for a relation that belongs to the PostGIS extension.",
                        },
                        geometryColumn: { type: ["string", "null"] },
                        geometryType: { type: ["string", "null"] },
                        srid: { type: ["integer", "null"] },
                        spatialKind: {
                          type: ["string", "null"],
                          enum: ["geometry", "geography", null],
                        },
                        approxRows: {
                          type: ["integer", "null"],
                          minimum: 0,
                          description:
                            "Omitted for a view, null for a never-analyzed table or materialized view, and numeric otherwise. Zero is a known estimate.",
                        },
                      },
                      required: [
                        "schema",
                        "table",
                        "kind",
                        "system",
                        "geometryColumn",
                        "geometryType",
                        "srid",
                        "spatialKind",
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      },
    })),
  },
  "/api/connections/postgis/{id}/preview": {
    post: op(connectionAccess({
      summary: "Preview a PostGIS relation",
      description:
        "Reads at most five rows from one saved connection and relation. " +
        "The complete uncompressed UTF-8 JSON answer (columns and rows, excluding internal health) " +
        "has a fixed 33,554,432-byte (32 MiB) ceiling; each non-geometry column value, including " +
        "nested values and escaping, has a 2,097,152-byte (2 MiB) ceiling. Equality is admitted. " +
        "Only source geometry/geography columns identified by source type, returned as WKT, " +
        "are exempt from the cell ceiling. Text/JSON coordinates remain non-geometry. " +
        "Excess refuses the whole answer with HTTP 422 query_result_too_large, without partial rows. " +
        "The optional WHERE expression passes through the import guard and " +
        "is applied to the preview. The caller cannot supply credentials, " +
        "source SQL, or a row limit. Caller departure prevents later stages " +
        "of this preview and discards late results (empty HTTP 499). Every source " +
        "connection opened by the preview attachment has a 30-second " +
        "per-statement ceiling; timeout answers HTTP 422 query_timeout. " +
        "A departed caller's blocked source statement runs to that ceiling: " +
        "the interrupt is observed between scan chunks and cannot reach a " +
        "scan blocked in a libpq read. The aborted case's 35-second bound " +
        "on responsive source and transport is met by the ceiling and is " +
        "not evidence of interrupt propagation. " +
        "The preview records nothing about the connection: neither its " +
        "success nor any failure, cancellation or timeout changes the " +
        "stored health, which answers for the last connection test, " +
        "import or refresh. Connection tests, catalogue reads, imports " +
        "and refreshes keep their existing limits.",
      tag: "Connections",
      tool: "preview_postgis_relation", mcp: REMOTE_READ,
      display: {"verb": "Previewed a relation of the connection {subject}", "subject": {"resource": "connections", "argument": "id"}},
      effects: READ_ONLY,
      parameters: [pathParam("id", "Connection id.")],
      requestBody: {
            "x-byte-limit": 16_777_216,
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                schema: { type: "string" },
                table: { type: "string" },
                filter: {
                  type: "string",
                  description:
                    "Optional WHERE expression evaluated on the source.",
                },
              },
              required: ["schema", "table"],
            },
          },
        },
      },
      responses: {
        "422": { ...ERROR_RESPONSE, description: "query_timeout: The PostGIS source query took too long. query_result_too_large: The answer is over its size." },
        "499": { description: "The caller departed. Empty response." },
        "200": {
          description:
            "The relation columns and up to five filtered source rows. Columns remain present when no row matches.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  columns: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        name: { type: "string" },
                        type: { type: "string" },
                        spatialKind: {
                          type: ["string", "null"],
                          enum: ["geometry", "geography", null],
                        },
                      },
                      required: ["name", "type", "spatialKind"],
                    },
                  },
                  rows: {
                    type: "array",
                    maxItems: 5,
                    items: {
                      type: "object",
                      additionalProperties: true,
                    },
                  },
                },
                required: ["columns", "rows"],
              },
            },
          },
        },
      },
    })),
  },
  "/api/connections/postgis/{id}/snapshots": {
    get: op(connectionAccess({
      summary: "List snapshots for a PostGIS connection",
      description:
        "Returns exactly the workspace tables whose stored provenance " +
        "carries this connection id, including refresh and recipe facts.",
      tag: "Connections",
      tool: "list_postgis_snapshots", mcp: LOCAL_READ,
      display: {"verb": "Listed the snapshots of the connection {subject}", "subject": {"resource": "connections", "argument": "id"}},
      effects: READ_ONLY,
      parameters: [pathParam("id", "Connection id.")],
      responses: {
        "200": {
          description: "The connection's workspace snapshots.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  snapshots: { $ref: "#/components/schemas/TableList" },
                },
              },
            },
          },
        },
      },
    })),
  },
  "/api/imports/postgis": {
    post: ownedCreationOp(connectionAccess(datasetAccess({
      summary: "Import a PostGIS table as a snapshot",
      description:
        "Materializes the table as a GeoParquet snapshot — read-only " +
        "against the source, geometry normalized to WGS84 on the " +
        "source side. An optional attribute filter and row limit " +
        "narrow the import and become part of the stored import " +
        "parameters, so refresh honours them. Live federation is " +
        "deliberately not offered.",
      tag: "Tables",
      storage: "write", tool: "import_table_from_postgis", mcp: REMOTE_ADD,
      display: {"verb": "Imported a PostGIS table as {subject}", "subject": {"resource": "tables", "result": "id", "name": ["name"]}},
      effects: writes(resource("tables", "", "id"), resource("connections", "connectionId"), resource("projects")),
      requestBody: {
            "x-byte-limit": 16_777_216,
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                connectionId: { type: "string" },
                schema: { type: "string" },
                table: { type: "string" },
                name: { type: "string", description: "Optional table name." },
                filter: {
                  type: "string",
                  description:
                    "Optional WHERE expression evaluated on the source.",
                },
                limit: {
                  type: "integer",
                  description: "Optional row limit.",
                },
                projectId: {
                  type: ["string", "null"],
                  description:
                    "The project every created table joins" +
                    "; omitted or null, unfiled. An unknown " +
                    "project refuses before the source is contacted." + FILING_DESTINATION,
                },
              },
              required: ["connectionId", "schema", "table"],
            },
          },
        },
      },
      responses: {
        "201": jsonOk("#/components/schemas/Table", "Created."),
      },
    }))),
  },
};

export const CONNECTION_SCHEMAS = {
  PgConnection: {
    type: "object",
    description:
      "A saved PostGIS connection. Passwords are write-only and " +
      "never appear here.",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      host: { type: "string" },
      port: { type: "integer" },
      database: { type: "string" },
      username: { type: "string" },
      ssl: { type: "boolean" },
      sslVerify: { type: "boolean", description: SSL_VERIFY },
      createdAt: { type: "string" },
      status: {
        type: "string",
        enum: [
          "connected",
          "failing",
          "no_postgis",
          "not_checked_lately",
          "never_checked",
        ],
        description:
          "Derived from the persisted last use. Connected becomes " +
          "not_checked_lately at seven days.",
      },
      lastCheckedAt: { type: ["string", "null"] },
      lastCheckError: {
        type: ["string", "null"],
        description: "A credential-free failure sentence.",
      },
      serverVersion: { type: ["string", "null"] },
      postgisVersion: {
        type: ["string", "null"],
        description:
          "The most recently observed PostGIS version, or null when " +
          "none has been observed or PostGIS was absent.",
      },
      leftOut: {
        type: "array",
        items: { type: "string" },
        description:
          "Only in the answer to a create or an update whose url asked for something " +
          "Dezfil cannot use: what was left out, as in channel_binding=require. " +
          "SSL and the certificate check are on in its place.",
      },
    },
  },
  PgConnectionList: {
    type: "array",
    items: { $ref: "#/components/schemas/PgConnection" },
  },
};
