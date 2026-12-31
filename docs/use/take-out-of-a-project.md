---
title: "Take something out of a project"
summary: "Who can take a map, workflow or dataset out of a project, what ends and what stays, and how to put it back."
read_when:
  - "you want people to stop seeing one of your maps, workflows or datasets without deleting it"
  - "you left a project and want your own work out of it"
  - "a removal cannot be undone, or a call answers undo_unavailable"
audience:
  - user
  - agent
checked: none
order: 7
---

## With the API

`GET /api/projects/{id}/members/removal` with `kind` and `item` answers what a removal would do, before you do it. For a dataset it lists the maps and workflows that use it and that you can open. Nothing tells of others, so say to people that somebody who relies on the project may lose access.

`PATCH /api/projects/{id}/members` takes the ids to take out in `removeMaps`, `removeRecipes` and `removeTables`. Maps and workflows need their revisions in `expectedRevisions`.

- Its answer holds a receipt in `undo` for each thing you may put back. What you may not put back has none.
- `POST /api/projects/{id}/members/undo` with that `receipt` puts it back. Once the thing was moved, it answers `409 undo_unavailable` and changes nothing.
