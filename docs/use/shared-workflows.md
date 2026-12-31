---
title: "Workflows with other people"
summary: "What you can do in a workflow of a shared project, whose results a run makes, and what the canvas says when somebody else saved first."
read_when:
  - "a workflow says that somebody saved a newer version of it, and your changes are marked unsaved"
  - "a workflow says View only or Read-only for now"
  - "you want your own copy of a workflow that belongs to someone else"
  - "you run someone else's workflow and want to know what happens to their datasets"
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
| A **Viewer** | You look at it. The canvas says **View only**, and a node's panel shows its settings as text. |

Where the canvas cannot be changed, **Make a copy** gives you a workflow of your own that has not run.

## Whose results a run makes

An Editor can run someone else's workflow. The run writes your own copies: the owner's datasets stay as they are, and so do the maps that use them.

1. Click **Run all**. You should see your copies in the list, with your name in front, such as `jonas_weber.district_rates`.
2. Click **Run 2 nodes**, or whatever number the button shows.
3. Click a node, and look at **Output** in its panel. You should see **Belongs to** with **You** beside it.

A node you have not run yet shows the owner's result.

## When somebody else saved first

Two people can have one workflow open. The first save wins, and the second person's canvas says who it was: "Jonas saved a newer version of this workflow".

Your last changes are then not saved. They stay on the canvas, marked **Unsaved**, and a dashed box shows where a node you moved stands in the saved version.

1. Click **Reload…**. You should see each change you would lose.
2. Click **Copy text** beside a note or a query you want to keep.
3. Click **Drop my changes and reload**. You should see the version the other person saved.
4. Make your changes again.

**Not now** closes the question and keeps everything on the page.

Until you reload, the canvas takes no change. A node's settings stay readable and are off, and so are **Run all** and a node's run buttons. You can still cancel a run, and move and zoom the canvas.

A run is not a newer version. When one ends, yours or somebody else's, your next change is saved as usual.

## Troubleshooting

**A panel says "You don’t see this result".** The dataset is not in a project you can open. Ask the workflow's owner to add it to the project.

**A panel says "This result is not in the project".** The dataset is yours, but the steps here cannot read it. You took it out, or it was made while the project's owner was deactivated. Add it to the project with **Add to a project** on its card on the **Data** page.

**A result says "This result was made with other settings".** Somebody changed the node and ran it since. Run it again for your own copy.

**The canvas says "Read-only for now".** The account of the workflow's owner is deactivated, so nobody can change the workflow. An admin can turn the account back on. Editors can still run it.

**The canvas says that a step was removed.** You changed or ran a step that somebody deleted. Click **Reload…** to get the workflow without it. A workflow keeps no record of who deleted a step, so nobody is named.

**The canvas says "This workflow is no longer available".** It was deleted, or you were taken out of its project. The card does not say which. Nothing runs any more. Click **Go to Workflows…** and copy what you want to keep.

**The canvas says "You can no longer edit this workflow".** You were made a **Viewer**. Click **Reload…** and copy what you want to keep.

**The canvas says that you saved a newer version somewhere else.** You changed the workflow in another window, or through the assistant or a script. Click **Reload…** to continue from that version.

## Next steps

- Build and run a workflow: [Workflows](workflows.md).
- Share a project, change a role or remove a person: [Share and publish](share-and-publish.md).
