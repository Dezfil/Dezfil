import { ERROR_RESPONSE, type op } from "./openapi-helpers";

/** Layer identities follow their map's reach boundary. */
export function layerAccess(config: Parameters<typeof op>[0]): Parameters<typeof op>[0] {
  return { ...config,
    description: "Layers and widgets follow their map: everyone who reaches the map reads and evaluates them, and its owner, the project's owner and its editors change them. Layer SQL saved by anyone but the map's owner must name only datasets within their own reach in the map's home, else it is refused with sql_error naming the reference as written and nothing changes. SQL that computes a dataset's name from something that changes is refused there with sql_rejected. A layer whose SQL names a table that does not exist fails with table_missing, naming it, for the account whose space the map's SQL reads; for anyone else it fails with sql_error, which says only that the dataset is not available to them, whether or not it exists. A published map answers sql_error. Unreached, missing or mismatched parent/child identities return not_found before query evaluation, artifact access or protected changes. New widget, timeline and layer-order references must belong to the exact map. " + (config.description ?? ""),
    responses: { "404": ERROR_RESPONSE, ...config.responses },
  };
}
