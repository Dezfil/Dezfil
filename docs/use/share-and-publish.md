---
title: "Share and publish"
summary: "Share a project with people on your Dezfil, publish a map as a link anyone can open, embed it in a web page, or save it as a PNG image."
read_when:
  - "you want people on your Dezfil to see or edit your maps, workflows and data, and to know what a Viewer or an Editor can do"
  - "you want to change someone's role, remove them, hand a project over or leave one, or a project says Read-only for now"
  - "you want anyone with a link to see a map without an account, or to put the map on another web page"
  - "you want to choose which fields and controls a published map shows"
  - "you want a picture of a map for a report or slides, or a project's data, maps and workflows as files"
audience:
  - user
checked: none
order: 7
---

![The Share dialog of the Coastal survey project: Ana Diaz picked in the field with Viewer chosen beside the Add button, and under People with access the owner Lena Ortiz, Jonas Berg as Editor and Sam Ito as Viewer](../images/use/share-and-publish-share-dialog.webp)

| To | Use | Who sees it |
|---|---|---|
| Work with people who have an account on your Dezfil | A project and its **Share** dialog | The people you add, as **Viewer** or **Editor** |
| Show a finished map to anyone | **Publish** in the map builder | Anyone with the link, without an account |
| Show a map inside another web page | **Embed** in the publish panel | The visitors of that page |
| Put a map in a report or slides | **Export** › **Image** in the map builder | Whoever gets the PNG file |

## Put your work in a project

A project holds maps, workflows and datasets. The people you share it with can open everything in it. Work in no project stays private to its owner. To share one map and what it brings, give it a project of its own.

1. Open **Projects** in the side menu and click **New project**.
2. Type a **Name** and click **Create**. You should see the new project's card.
3. Open the project and click **Add items**, with tabs for **Maps**, **Workflows** and **Data**.
4. Tick what you want and click the button that counts it, such as **Add 3 items**. They appear in the project's sections.

In a project that holds something, **New** makes a map or workflow, or adds data.

A map or workflow sits in one project at most: adding it moves it from its old one. A dataset can be in several.

A map brings the datasets it draws and the workflows that make them; a workflow brings the datasets it reads and writes. Only your own work is listed.

From a card in **Maps**, **Workflows** or **Data**, **Add to a project** files that item; a filed map or workflow offers **Move to another project** instead. The dialog says who will see it there and who loses it. To end that, [take it out](take-out-of-a-project.md).

## Share a project with people

Only the project's owner shares it.

1. On the project's page, click **Share**, or **Share project** on its card in **Projects**.
2. In **Add people by name or email**, type part of their name or their whole email address, then pick the person.
3. Choose **Viewer** or **Editor** and click **Add**.

You should see a line such as **Added Ana Diaz as Viewer.** and the person under **People with access**.

The project appears on their **Projects** page, with your first name and their role. Dezfil sends no notice.

You can add only people with an active account. An admin invites others on [Users](../self-host/users.md).

## What Viewers and Editors can do

A role covers everything filed in the project, whoever owns it.

| Action | Viewer | Editor |
|---|---|---|
| Open the project's maps, workflows and datasets | Yes. Maps open read-only | Yes. Maps open in the builder |
| Query the project's datasets in **SQL**, download data, export the project | Yes | Yes |
| Duplicate a map or workflow | Yes. The copy is yours, in no project | Yes. The copy is yours, filed in the project |
| Change maps and workflows: layers, styles, legend, widgets, steps | No | Yes |
| Run workflows | No | Yes |
| Add your own maps, workflows and datasets to the project | No | Yes |

Some acts stay with one person, whatever the roles:

- Only a dataset's owner changes it, refreshes it or deletes it.
- Only a map's owner publishes it, changes its publication, unpublishes it or deletes it.
- Only the project's owner renames, shares, hands over or deletes it. They can also edit every map and workflow in it.

Admins get no access to anyone's work.

Database connections are never shared. A dataset that refreshes from your PostGIS connection stays yours to refresh, and the **Share** dialog names each one.

In [SQL](sql.md), you write someone else's dataset with their SQL name in front, such as `lena_ortiz.stations`. The **Share** dialog shows each person's SQL name.

## Change roles, remove people and hand a project over

In the **Share** dialog, the project's owner can:

- **Change a role:** click the person's role and pick **Viewer** or **Editor**.
- **Remove someone:** point at their row and click the cross. **Undo** at the bottom of the dialog puts them back. Nothing they own is deleted.
- **Hand the project over:** click the new owner's role, pick **Make owner…** and confirm.

After a hand-over you are an Editor, and only the new owner can make you the owner again. Every item keeps its owner.

To leave a project shared with you, click **⋯** on its page, pick **Leave project** and confirm. The question names which of your maps and workflows lose data. What you made there stays yours, and stays in it.

To delete a project you own, click **⋯**, pick **Delete project** and confirm. Only the project goes: each item stays with its owner. Its people lose access.

## Publish a map

1. In the map builder, click **Publish** at the top right.
2. Click **Fields readers will see** to see what each layer sends to readers, and **Edit** to choose its fields. Below are the datasets read and, with the reason, the layers readers may not see.
3. Under **Opens in**, **Tooltips** and **Readers can**, choose what readers get. They are saved with the map, for you alone until published.
4. Click **Publish map**.

You should see **Published**, the link, **Copy link** and **Open**.

Readers see the map as it is, opened at your last view in the builder, and your later edits on their next load. A map nobody has framed opens on its data. A hidden layer's features are not published, but its widgets' numbers are. Which widgets go out: [Widgets and tools](widgets-and-tools.md#widgets-on-a-published-map).

By default, a layer shares the fields its style, filters and widgets need, marked **needed to render**, plus those its pop-ups show. **Reset to automatic** restores the default.

A layer drawn as cells, such as hex bins, shares only the cells' computed values.

**Preview**, under **Publish map**, [shows you the page first](shared-maps.md#preview-the-page-readers-would-get), with your choices.

![The publish panel of a published map, under its link: the Fields readers can see row with its counts, Opens in with Light chosen, Tooltips with On chosen, the Readers can list with Zoom and North always on and 3D tilt, Fit to data, Tooltip button, Basemap picker and Cursor coordinates ticked, and the Embed and Unpublish buttons](../images/use/share-and-publish-published.webp)

To change this later, click **Published**. The link stays:

- **Opens in**: **Light** or **Dark**. It starts as the mode the app is in. A published map follows when you switch the app's theme in its builder.
- **Tooltips**: **On** or **Off** when the page opens. Readers switch them with the **Tooltip button**.
- **Readers can**: untick **3D tilt**, **Fit to data**, **Tooltip button**, **Basemap picker** or **Cursor coordinates**, with **Copy coordinates** on a right-click. All start on. **Zoom** and **North** stay. The page turns light or dark with a picked basemap.

To stop sharing, click **Published**, **Unpublish**, then **Unpublish map**. The link and every embed stop at once. Publishing again gives a new link, with the same choices.

What readers see instead of the map:

| When | Readers see |
|---|---|
| The map is unpublished | **Map not found**, and to ask whoever sent the link for a new one |
| A [pause of public access](../self-host/configuration/rules.md#pause-public-access) is on | **Map unavailable**, on every published map until it is lifted. Meanwhile yours read **Paused** |
| Many maps are opened at once | The page goes on loading, and asks again by itself for a minute and a half. After that it shows **This map didn’t load**, with the reason and **Try again** |
| The map cannot be read for another reason | **This map didn’t load**, what happened, and **Try again** |
| A layer cannot be drawn | The map without it. A card under the name says which layer is missing and why, with **Try again** where that can help |

On **Maps**, a card's **Publish map** asks, then publishes; **Copy share link** copies a published map's link.

> [!NOTE]
> Other people in the project see that a map is published, but not its link.

## Embed a map in a web page

1. Publish the map, then click **Embed** in the publish panel.
2. Click **Copy code**. You should see **Code copied**.
3. Paste the code into your page's HTML.

```html title="Embed code"
<iframe src="https://<YOUR_DEZFIL_ADDRESS>/v/<LINK_ID>?embed=1" width="100%" height="480" style="border:0" title="World cities" loading="lazy" allowfullscreen></iframe>
```

- `?embed=1` shows the embedded view: the map with zoom, north and, while ticked, **Fit to data** and the tooltip button, without 3D tilt, the basemap picker or the coordinates.
- Change `height="480"` to suit your page.
- A frame narrower than 900 pixels, or lower than 480 and narrower than 960, gets the [phone layout](widgets-and-tools.md#widgets-on-a-published-map).
- Your edits reach the embed. **Unpublish** takes it down too.

> [!NOTE]
> An admin decides which sites may show embedded maps, in **Settings** › **Publishing** › **Embedding on other sites**: **Any site**, **Listed sites** or **Off**. **Off** hides **Embed** and stops the embeds already on other sites.

## Export an image

1. In the map builder, click **Export** and pick **Image**. A dialog shows your current view.
2. Drag the preview to move the map, scroll to zoom.
3. Pick a **Shape** and a **Size**. To add a title, type it in **Title**.
4. Click **Download PNG**. You should see **Preparing image…** until the map is drawn, then your browser saves a PNG named after the map.

![The Export image dialog of the World cities map: a preview of the map with the title World cities, the By country widget, the legend and the credit, and the options beside it: Shape with 4:3 chosen, Size with 1920 px wide, the Title, Include the legend on, the By country switch under Widgets, and the start of Basemap](../images/use/share-and-publish-export-image.webp)

| Option | What you choose |
|---|---|
| **Shape** | **16:9**, **4:3**, **1:1**, or **Custom**: drag the preview's bottom or right edge |
| **Size** | 1280, 1920 or 2560 pixels wide. Sizes over 4,096 pixels tall are grayed out |
| **Title** | Up to 200 characters, and its **Title size**: **XS**, **S**, **M** or **L** |
| **Legend** | **Include the legend**, and **Legend size**. It sits in the corner the map's legend uses. When parts of the image lie on each other, a line over **Download PNG** names them |
| **Widgets** | On a map with widgets, a switch for each one, and **Widget size** |
| **Basemap** | **Label and symbol size**, and **Labels**, **Roads**, **Borders**, **Buildings**, **Water** and **Land** on or off, except on an imagery basemap |
| **Credit** | **Credit size**, and the corner of the map data credit. Every image carries it |

The options change only the image. A new dialog opens at 1920 pixels wide and **4:3**; an admin changes that in **Settings** › **Publishing** › **Image export**.

For a layer's data, pick **Data** in the same menu.

## Export a project

1. On the project's page, click **Export project** (on a phone, under **⋯**). On **Projects**, a card's **Export bundle** does the same.
2. Under **Contents**, tick what to export and click **Next**.
3. Under **Review**, choose the **Dataset format**: **GeoParquet**, **GeoJSON** or **CSV**.
4. Click **Download**. You should see a zip file saved, named after the project.

The zip holds the maps and workflows as JSON, without published links. Its datasets upload to any Dezfil; maps and workflows have no import. **Review** names data the maps lack.

## Troubleshooting

**Publish map is grayed out.** The panel says why under the button, such as "Only admins can publish maps on this instance." An admin changes this in **Settings** › **Publishing** › **Who may publish**.

**The button says Draft instead of Publish.** The map belongs to someone else in the project. Ask them: the panel has their name.

**The project says "Read-only for now".** Its owner's account is deactivated, so nobody can add to it or change that owner's maps and workflows. An admin can turn the account back on.

**The person you want to add is not found: "No account with that name." or "No account with that email."** An invited person is found once they use their sign-in link.

**The embedded map does not show on your site.** Embedding is **Off**, or your site is not listed. Ask an admin for **Any site**, or to add your site's address under **Listed sites**.

**Image is grayed out in the Export menu.** The view is too close to frame at the map's width. Zoom out, widen the map or use fullscreen.

**A shared map says that somebody saved a newer version, or that a layer is not available to you.** [Maps with other people](shared-maps.md) says what to do.

## Next steps

- Build the map you want to share: [Build a map](build-a-map.md).
- Add accounts for the people you share with: [Users](../self-host/users.md).
- Publish from a script or an AI agent: the [API quickstart](../api/quickstart.md) and [Connect an AI agent](../api/mcp.md).
- Settings for publishing and image export: [Configuration](../self-host/configuration.md).
