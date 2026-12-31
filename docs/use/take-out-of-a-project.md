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

Taking something out of a project deletes nothing. It ends what people can open through that project.

## Who can take something out

| You are | You can take out |
|---|---|
| The owner of the map, workflow or dataset | It, from any project it is in, also from one you left |
| The owner of the project | Anything in it, whoever owns it |

Nobody else sees the button, an admin included.

## Take something out

1. Point at the card on the project's page, or in **Maps**, **Workflows** or **Data**. On a touch screen its buttons are there already.
2. Click **Take out of the project**, the folder with a minus sign. If a dataset of yours is in several projects, choose which one. It leaves that one alone. Projects with the same name are told apart by who is in them, or by a number such as **No. 2**, which the **Projects** page shows too.
3. Read the question. For a dataset, it lists the maps and workflows you can open that use it.
4. Click **Take it out**. You should see a note that says it is out.

**Add to a project** has the same way out beside the names of the projects the thing is in.

The question always says that people may lose access, and never who. It cannot name what you may not open yourself. If it says that the list may be incomplete, a query in a map or workflow you can open could not be read, or the check took too long.

## What ends and what stays

| | After it |
|---|---|
| The map or workflow | Is in no project. Its owner keeps it, private to them |
| The dataset | Is out of this project and stays in its others. Its owner and its SQL name stay the same |
| People of the project | Can't open it any more, unless they own it or reach it through another project |
| Maps and workflows that use the dataset | Stay. Whoever lost the dataset sees its layers and steps as not available |
| Copies, downloads and finished results | Stay with whoever has them |
| A published map | Stays published, at the same link |

## Put it back

Click **Undo** in the note. The thing is in the project again, as before.

**Undo** is there for what you may add to the project yourself: your own work, in a project where you are the owner or an **Editor**. If you take out somebody else's work, only they can add it again.

## Troubleshooting

**Undo says "It can't be put back any more".** The thing was moved in the meantime, even if it was moved back since, or you may not add to that project any more. Nothing changed. Open **Add to a project** to file it where you want it.

**The question says that the map is no longer available here.** It was taken out, moved or deleted, or you can't open it or the project any more. Click **Close**: the page reads its list again.

**The question says that the map was changed a moment ago.** Somebody saved it while the question was open. Click **Take it out** again.

**A step, layer or widget says that its data is not available to you.** Its owner, or the owner of the project, may have taken it out. Ask them to add it again.

## With the API

`GET /api/projects/{id}/members/removal` with `kind` and `item` answers what a removal would do, before you do it. For a dataset it lists the maps and workflows that use it and that you can open. Nothing tells of others, so say to people that somebody who relies on the project may lose access.

`PATCH /api/projects/{id}/members` takes the ids to take out in `removeMaps`, `removeRecipes` and `removeTables`. Maps and workflows need their revisions in `expectedRevisions`.

- Its answer holds a receipt in `undo` for each thing you may put back. What you may not put back has none.
- `POST /api/projects/{id}/members/undo` with that `receipt` puts it back. Once the thing was moved, it answers `409 undo_unavailable` and changes nothing.
