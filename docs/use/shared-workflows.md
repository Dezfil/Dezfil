---
title: "Workflows with other people"
summary: "What you can do in a workflow of a shared project, and what the canvas says when somebody else saved first or nobody can change it."
read_when:
  - "a workflow says that somebody saved a newer version of it, and your changes are marked unsaved"
  - "a workflow says View only or Read-only for now"
  - "you want your own copy of a workflow that belongs to someone else"
audience:
  - user
checked: none
order: 5
---

A workflow in a project is open to the people of the project. Its owner adds them in the project's **Share** dialog, as [Share and publish](share-and-publish.md) shows.

## Who can do what

| You are | On the canvas |
|---|---|
| The owner or an **Editor** | You change the workflow and run it. |
| A **Viewer** | You look at it. The canvas says **View only**. |

Where the canvas cannot be changed, **Make a copy** gives you a workflow of your own that has not run.

## When somebody else saved first

Two people can have one workflow open. The first save wins, and the second person's canvas says who it was: "Jonas saved a newer version of this workflow".

Your last changes are then not saved. They stay on the canvas, marked **Unsaved**, and a dashed box shows where a node you moved stands in the saved version.

1. Click **Reload…**. You should see each change you would lose.
2. Click **Copy text** beside a note or a query you want to keep.
3. Click **Drop my changes and reload**. You should see the version the other person saved.
4. Make your changes again.

**Not now** closes the question and keeps everything on the page.

## Troubleshooting

**The canvas says "Read-only for now".** The account of the workflow's owner is deactivated, so nobody can change the workflow. An admin can turn the account back on. Editors can still run it.

**The canvas says "You can no longer edit this workflow".** You were made a **Viewer**, or taken out of the project. Click **Reload…** and copy what you want to keep.

**The canvas says that you saved a newer version somewhere else.** You changed the workflow in another window, or through the assistant or a script. Click **Reload…** to continue from that version.

## Next steps

- Build and run a workflow: [Workflows](workflows.md).
- Share a project, change a role or remove a person: [Share and publish](share-and-publish.md).
