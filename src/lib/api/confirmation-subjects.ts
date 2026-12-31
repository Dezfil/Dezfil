import type { ConfirmationWords } from "./operation-metadata";

/**
 * What a question about a map, a project, a workflow, a node of it or a layer
 * reads to name it: the thing itself, and the list of the others the person
 * can open, so that its name stands alone only where it can mean nothing
 * else. Each is written out whole, which shows that it is a constant and
 * keeps nothing.
 */
type Subject = ConfirmationWords["subject"];
export const mapSubject: Subject = { path: "/api/maps/{id}", argument: "id", name: "name", peers: { path: "/api/maps", collection: "" } };
export const projectSubject: Subject = { path: "/api/projects/{id}", argument: "id", name: "name", peers: { path: "/api/projects", collection: "" } };
export const workflowSubject: Subject = { path: "/api/recipes/{id}", argument: "id", name: "recipe.name", peers: { path: "/api/recipes?origin=workflow", collection: "recipes" } };
export const layerSubject: Subject = { path: "/api/layers/{id}", argument: "id", name: "name",
  peers: { path: "/api/maps/{mapId}", collection: "layers", of: { id: "mapId", name: "name", peers: { path: "/api/maps", collection: "" } } } };
export const nodeSubject: Subject = { path: "/api/recipes/{id}/steps/{stepId}", argument: "stepId", name: "step.parameters.name",
  peers: { path: "/api/recipes/{step.recipeId}", collection: "recipe.steps", entry: "parameters.name",
    of: { id: "step.recipeId", name: "recipe.name", peers: { path: "/api/recipes?origin=workflow", collection: "recipes" } } } };
/** One entry of a list: the list that has it has the others too. */
export const listedSubject = (path: string, collection: string): Subject =>
  ({ path, argument: "id", name: "name", collection, identity: "id", peers: { path, collection } });
