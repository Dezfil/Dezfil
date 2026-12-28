import type { ConfirmationWords } from "./operation-metadata";

/**
 * What a question about a map, a project, a workflow or a layer reads to name
 * it: the thing itself, and the list of the others the person can open, so
 * that its name stands alone only where it can mean nothing else.
 */
type Subject = ConfirmationWords["subject"];
const maps = { path: "/api/maps", collection: "" };
export const mapSubject: Subject = { path: "/api/maps/{id}", argument: "id", name: "name", peers: maps };
export const projectSubject: Subject = { path: "/api/projects/{id}", argument: "id", name: "name", peers: { path: "/api/projects", collection: "" } };
export const workflowSubject: Subject = { path: "/api/recipes/{id}", argument: "id", name: "recipe.name", peers: { path: "/api/recipes?origin=workflow", collection: "recipes" } };
export const layerSubject: Subject = { path: "/api/layers/{id}", argument: "id", name: "name",
  peers: { path: "/api/maps/{mapId}", collection: "layers", of: { id: "mapId", name: "name", peers: maps } } };
