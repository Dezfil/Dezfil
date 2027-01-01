---
title: "Maps with other people"
summary: "What you can do with a map of a shared project, what it says when somebody saved first or a layer is not shared with you, and how to preview its public page."
read_when:
  - "a map says that somebody saved a newer version of it, and your changes are marked unsaved"
  - "a map says View only or Read-only for now"
  - "a layer of a shared map is not available to you"
  - "a map says that it could not save your last change, or you reloaded one before you had finished a query, a tool or a widget"
  - "you want to see a map's public page before the map is public"
audience:
  - user
checked: none
order: 3
---

A map in a project is open to the people of the project. Its owner adds them in the project's **Share** dialog, as [Share and publish](share-and-publish.md) shows.

## Who can do what

| You are | On the map |
|---|---|
| The owner or an **Editor** | You change the map in the builder. |
| A **Viewer** | You look at it. The map says **View only**. |

Where the map cannot be changed, **Make a copy** gives you a map of your own.

## When somebody else saved first

Two people can have one map open. The first save wins, and the second person's map says who it was: "Jonas saved a newer version of this map".

Your last changes are then not saved. They stay on the page, and each setting, layer and tab they are in is marked **unsaved**.

1. Click **Reload…**. You should see each change you would lose.
2. Click **Copy SQL**, **Copy title** or **Copy text** beside what you want to keep.
3. Click **Drop my changes and reload**. You should see the version the other person saved.
4. Make your changes again.

**Not now** closes the question and keeps everything on the page.

Until you reload, the map takes no change. Its settings stay readable and are off, and so are **Add layer**, the drawing tools, **Publish** and the layer's **Rename**, **Duplicate** and **Delete layer**. A shape you finished stays on the map and is saved when you reload. One you were still drawing stays too, and is one of the changes you would lose. You can still move the timeline, copy the link and export.

## Text you did not save

An unfinished query, the form of a tool and the text of a widget stay in your browser tab. They are there again after a reload, in a copy of the tab, and when the browser opens a closed tab again.

Look before you save such a text:

- **It was changed meanwhile.** The query's window and the widget's editor say so where a save would write over that change.
- **It was sent just before the reload.** The layer or the tool's result may be there already. The window says so: look in the layer list first.

The text goes when you save it, or click **Cancel** or **Start fresh**. It also goes when you sign out in any tab, or when your session runs out, even if you sign in again.

A tab that was asleep or on another site then drops it when you next open Dezfil in it. More than about 250,000 characters are not kept.

## When you don't see a layer

A layer reads a table, and that table may not be shared with you. The layer is then not drawn, and the map says that it is not available to you. Everybody the table is shared with sees the layer.

Ask the map's owner to add the table to the project. Somebody may have [taken it out](take-out-of-a-project.md). An Editor can change the colors and sizes of such a layer all the same.

## Preview the page readers would get

You can look at a map's public page before the map is public.

1. In the builder, click **Publish** at the top right. On someone else's map, the button reads **Draft** or **Published**.
2. Click **Preview**. You should see the page over the builder, with the buttons its readers get.
3. Click **Back to editing**, or press Escape. You should see the builder as you left it.

A preview makes nothing public. It shows the map as it is saved:

- Where you have changes that are not saved, a card beside the map's name says so.
- On your own map that is not public yet, the page has what you chose in the panel under **Opens in**, **Tooltips** and **Readers can**, and the **Name** you typed there. On someone else's, it opens in the mode you work in, with every control.
- You see only what is available to you. The card names a layer that is missing for you, since readers may see it.

On your own published map the panel has **Open** instead, which leads to the page itself. While published maps are paused it has **Preview**.

## Troubleshooting

**The map says "Couldn’t save your last change".** The card says why. Your change is still on the page, marked **unsaved**, and nowhere else. **Try again** sends it once more. **Dismiss** takes it back, and the map shows what is stored. A new cell size, a query or a color by another field appears on the map once it is saved.

**The map says "Read-only for now".** The account of the map's owner is deactivated, so nobody can change the map. An admin can turn the account back on.

**The map says that a layer was removed.** You changed a layer that somebody took off the map. Click **Reload…** to get the map without it. The card names the person only while that is the last change in the map's history.

**The map says "This map is no longer available".** It was deleted, or you were taken out of its project. The card does not say which. Click **Go to Maps…** and copy what you want to keep.

**The map says "You can no longer edit this map".** You were made a **Viewer**. Click **Reload…** and copy what you want to keep.

**The map says that you saved a newer version somewhere else.** You changed the map in another window, or through the assistant or a script. Click **Reload…** to continue from that version.

**The page says "This map didn’t open".** The line under it says what happened, such as that the server is busy. Click **Try again**. If it stays, give your admin what **Technical detail** says.

**The page says "This map stopped working".** Something in the page failed while it was drawn. What was saved is still there. Click **Reload**. If it says that your last change may not be saved, look for that change and make it again.

## Next steps

- Change how the map looks: [Build a map](build-a-map.md).
- Work on a workflow together: [Workflows with other people](shared-workflows.md).
- Show a map to anyone, without an account: [Share and publish](share-and-publish.md).
