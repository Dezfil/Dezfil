---
title: "Build a map"
summary: "Add layers to a map, style them, pick a basemap, edit the legend and draw your own points, lines and areas."
read_when:
  - "you want to add a dataset or a SQL query to a map as a layer, or hide, reorder, rename, copy or delete one"
  - "you want to change how a layer looks: its colors, size, labels, or a type such as a heatmap or hex bins"
  - "you want another basemap, or a map style of your own"
  - "you want to move the legend or change its text"
  - "you want to draw points, lines or areas on a map"
audience:
  - user
checked: none
order: 2
---

![The map builder on World cities: the Layers tab with the layers Megacities and world_cities, the style panel of world_cities open at its Visualization section, and the map with the megacities drawn larger over the cities and the legend in the bottom left corner](../images/use/build-a-map-builder.webp)

- **You need:** a map you can edit and at least one dataset. The steps use the World cities map from [Your first map](../start/first-map.md), which makes both.

Every change in the builder saves as you make it. While it says **Not saved yet**, keep the page open. **Undo** at the top of the page takes the last one back.

## 1. Add a layer

A layer draws one dataset, or the result of one SQL query, on the map. In the **Layers** tab, click **Add layer**, then choose where its data comes from.

::::tabs

:::tab[A dataset]

1. Under **Sources**, click **Tables**.
2. Click a dataset in the list. Type in the search box above it to narrow the list. On a map in a project, the list starts on that project: pick **All projects** in the filter above it for the rest.
3. Click **Add layer**. **Layer name** is filled in from the dataset's: `world_cities` gives **World cities**, and **World cities 2** the second time. Change it if you like.

You should see a new card at the top of the layer list, with its style panel open.

:::

:::tab[A SQL query]

1. Under **Sources**, click **SQL query**.
2. Write a query whose result has a geometry column:

   ```sql title="SQL query"
   SELECT * FROM world_cities WHERE population > 10000000
   ```

3. Click **Run preview**, or press ⌘Enter (Ctrl+Enter). You should see the result's rows beside the query.
4. Type a **Layer name** and click **Add layer**. Without a name, the layer is called **Untitled layer**.

You should see the new layer at the top of the list. [Query with SQL](sql.md) covers the queries you can write.

:::

:::tab[New data]

1. Under **Import**, click **Files**, **Overture Maps**, **OpenStreetMap** or **PostGIS**.
2. Upload, query or connect as [Import data](import-data.md) describes.

You should see a layer for each table with geometry that the import makes, and a notice such as **Added World cities to this map**.

:::

::::

## 2. Arrange the layers

The list shows the layers in drawing order: the top card draws over the ones below it. A new layer starts at the top. **More actions** is the ⋮ on each card.

| To | Do this |
|---|---|
| Hide or show a layer | Click its eye, **Hide layer** or **Show layer**. A hidden layer also leaves the legend, and a pop-up about one of its features closes. |
| Zoom to a layer | Click **Zoom to layer**, the target beside the eye. **Fit to data**, in the map's controls, shows every visible layer. |
| Change the order | Drag the card by its grip. With the keyboard, focus the grip, press Space, move with the arrow keys and press Space again. |
| Rename a layer | Double-click its name, type the new one and press Enter. |
| Change its query | **More actions** › **Edit source** shows the query and its rows. Edit the SQL and click **Update layer**. |
| Copy a layer | **More actions** › **Duplicate** › **Create a copy**. |
| Download its data | **More actions** › **Export data** › **GeoParquet**, **GeoJSON** or **CSV**. |
| Delete a layer | **More actions** › **Delete layer** › **Confirm delete**. The menu names the widgets on the layer, which go with it. Its dataset stays under **Data**. |

## 3. Style a layer

A new layer's style panel is open under its card. Click a layer's name to open or close its panel, and a section's title to fold it away. [Short layer settings](settings.md#show-less-of-a-layers-settings) shows less.

A new layer starts in one color, the next in your instance's color cycle. The panel's sections depend on the layer's geometry and type:

| Section | What it changes |
|---|---|
| **Visualization** | How the layer draws (the types below), **Point size**, **Layer opacity**, and the height of areas and cells in 3D. |
| **Fill** | The color of points and areas: one **Color**, or **Color by** a column, and **Fill opacity**. Categories give the ten most frequent values a color each and draw the rest as **other**; values that occur equally often stand by name, numbers by size. Another palette, or **Reversed**, changes the colors alone: values, class boundaries and the ends of a continuous scale stay. |
| **Outline** (**Stroke** on lines) | The color and **Width** of edges and lines, and **Stroke opacity**. |
| **Label** | Text from a column on each feature: **Text**, **Size**, **Color** and a halo. **Automatic (follows the map)** starts on: dark text on light maps, light text on dark maps and imagery. Pick a color or a halo width to set your own, and turn **Automatic** back on to return. **More** holds the rest. |
| **Filters** | **+ Add filter** keeps the features whose values fall in a range or a list. A list says **Keeps 11 of 12 values**. Dates can be typed as 15 Jun 2025, 08:30 or 2025-06-15T08:30. A filter on a time column opens a timeline on the map. Closed, it still filters: a line on the map names the dates that show, with **Open timeline** and **Show all dates**. The layer's query stays as it is. |
| **Tooltip** | The fields shown when you point at a feature. **Automatic (first fields)** shows the first eight. **Show tooltip** turns it off for everybody. Areas drawn as outlines alone answer on their lines, for tooltips and pop-ups. Inside them, the layer below answers. A drawn shape shows its kind. |
| **Pop-up** | The fields shown when you click a feature. The pop-up's title is the text the layer's labels show, or else the first text among these fields that is no id or code. |

[Your first map](../start/first-map.md) walks through **Color by**, with its classes and palettes.

**Hide tooltips**, under **Fit to data**, hides them on all your maps, for you alone. A click still opens the pop-up.

To size points by a number column, set **Scale by** under **Point size** to it. Then type the smallest and largest size in pixels.

### Visualization types

| Type | What it draws | What the layer needs |
|---|---|---|
| **Points**, **Path**, **Polygons** or **Features** | Each feature as it is. The tile takes its name from the layer's geometry. | Any geometry |
| **Arc** | A curve from an origin to a destination | Two of these: a geometry column, or a pair of longitude and latitude columns |
| **Line** | A straight line from an origin to a destination | The same as **Arc** |
| **Cluster** | Nearby points merged into bubbles | Points |
| **Icon** | A symbol at each point | Points |
| **Hex bins** | Points counted, summed or averaged in hexagons | Points |
| **Grid** | The same, in squares | Points |
| **Heatmap** | Where points are dense, as a smooth surface | Points |

To bin points into hexagons:

1. In **Visualization**, click **Hex bins**. You should see the card count cells instead of features.
2. Under **Cell size (Mercator)**, type a size such as `500 km` in the box beside the slider. Cells start 1.2 km wide, too small to see on a world map. You should see colored hexagons in place of the points.
3. Set **Show** to **Count of points**, or to **Sum**, **Average**, **Minimum** or **Maximum** of a number column. You should see the colors follow the new values.

![A layer of the earthquakes around Japan drawn as hex bins: the Visualization section with Hex bins selected, Show set to Count of points and the cell size, and the map of Japan with the earthquakes counted in colored hexagons](../images/use/build-a-map-hex-bins.webp)

To raise the cells, turn on **Extrude cells (3D)** and choose **Height by**. Then click **Tilt the map**, or set **Pitch**. You should see the cells stand at their heights.

## 4. Choose the basemap

1. Click the **Basemap** tab.
2. Click a style.

You should see the map redraw. The choice belongs to this map.

![The Basemap tab: the Auto, Dark, Light and Streets cards with Auto selected, the Custom… card, the Map layers list with Labels, Roads, Borders, Buildings, Water and Land, and Status bar under Overlays](../images/use/build-a-map-basemap.webp)

| Style | What it is |
|---|---|
| **Auto** | Follows the app's theme: the dark map in dark mode, the light map in light mode. On an instance that pins its own style, Auto is that style. New maps start on Auto unless an admin chose another. |
| **Dark**, **Light**, **Streets** | Fixed styles that keep their look in either theme. |
| **Satellite** | Aerial imagery, shown only where an admin set it up. |
| Cards after these | Styles an admin added to the instance's library. |
| **Custom…** | A MapLibre style of your own, by its address. |

To use a style of your own:

1. Click **Custom…**.
2. Paste the address of the style's JSON in **Style URL**, and give it a **Name (optional)**.
3. Click **Check**. You should see the style's name, its number of layers and sources, and its credit.
4. Click **Use this style**. You should see the map redraw, and the style's card selected.

To go back to the style chosen before, click **Remove** on that card.

Under **Map layers**, an eye hides or shows the basemap's **Labels**, **Roads**, **Borders**, **Buildings**, **Water** or **Land**. The published map keeps the choice.

**Status bar**, under **Overlays**, hides the coordinates and zoom bar at the bottom of the map, for you alone, in this browser. A right-click on the map, or a long press, offers **Copy coordinates**.

## 5. Edit the legend

The legend lists each visible layer, with what the colors, sizes and heights on the map mean. It starts in the bottom left corner, unless an admin chose another. Without room it steps aside or scrolls.

On the map:

- Drag the legend to move it to another corner.
- Click a class label to rename it in place. Enter keeps it, Escape cancels, and an empty label returns to the automatic text.
- Click a layer's title or a column's name to edit it in the **Legend** tab.

To edit every text in one place:

1. Click the **Legend** tab. You should see a row for each layer.
2. Type a title in the first field. Left empty, the legend shows the layer's name.
3. Name the column in the **variable** field, or click its eye to hide the name. You should see the legend change as you type. Left empty, the legend writes `depth_class` as **Depth class**, and so do pop-ups and the timeline.
4. Type over any class label below.
5. Clear a layer's checkbox. You should see it leave the legend.

**Reset to automatic** clears a layer's own texts, and **Corner** moves the legend.

Drag the rows to reorder the legend. **Reset order** returns to the layer list's order.

## 6. Draw on the map

1. Click **Draw**, the pencil last in the map's controls. You should see the draw tools at the top of the map, with **Pick a tool. This session’s shapes become one layer** under them.
2. Point at a tool to read its name, click it and draw, as the table below shows. You should see each shape stay as you finish it, and the first one add a layer named **Sketch** to the list.
3. Click **Done**. You should see a notice such as **Sketch saved · 3 shapes · world_cities_sketch**.

![Drawing on the map: the draw tools at the top with Draw a polygon selected, a polygon of three vertices half drawn over the map, and the line that explains the tool](../images/use/build-a-map-draw.webp)

| Tool | How to draw |
|---|---|
| **Draw points** | Click. Each click saves a point. |
| **Draw a line** | Click to place each vertex. Double-click or press Enter to finish. |
| **Draw a polygon** | Click to place each vertex. Click the first vertex again, or double-click, to close it. |
| **Draw a rectangle** | Drag from one corner to the other. |
| **Draw a circle** | Drag out from the center. The radius is measured in meters on the ground. |
| **Draw freehand** | Press and drag. Letting go closes the shape. |
| **Move the map** | Drag to pan and scroll to zoom, without drawing. |

**Done** also finishes a line or polygon you are drawing; Escape drops it.

Each drawing session makes its own layer: **Sketch**, then **Sketch 2**, and so on. Its shapes are kept in a dataset named after the map, such as `world_cities_sketch`.

To change a shape, click it on the map with **Select a drawn shape**, or while no tool is picked. You should see its kind, such as **Polygon**, with **Delete**. **Done** lets go of the shape and closes the tools.

| To | Do this |
|---|---|
| Remove the last vertex of a line or polygon you are drawing | **Undo**, or Backspace |
| Delete the selected shape | **Delete**, or Backspace |
| Move a vertex of a selected polygon or freehand shape | Drag its handle |
| Take back the last shape you drew, moved or deleted | **Undo** at the top of the page, or ⌘Z (Ctrl+Z). It works after **Done** too, and when you open the map again. The layer stays, even without a shape in it. While a large drawing is still being prepared, **Undo** says so and changes nothing. |
| Bring it back | **Redo**, or ⇧⌘Z (Ctrl+Y) |

Only the person who drew a shape can change it or take it back. On a shared map, **Undo** stops at somebody else's shape, and its hint says whose it is.

**More actions** › **Delete layer + dataset…** on a sketch layer deletes its shapes too, and takes them out of the map's history.

## Troubleshooting

**A visualization type is grayed out.** The layer cannot use it. Point at it to read why. [Visualization types](#visualization-types) says what each needs.

**Arc, Line, Icon, Cluster and Heatmap are grayed out on a big layer.** Its card reads **tiled**. Filter it or bin it first.

**Bands of color cross the whole map with Hex bins or Grid.** A cell on the 180° meridian, in the Pacific, is drawn the long way round the world. Leave the points next to that meridian out of the layer's query with **More actions** › **Edit source**. A margin of 2° holds for cells up to 100 km, as here on `earthquakes`:

```sql title="SQL query"
SELECT * FROM earthquakes WHERE ST_X(geometry) BETWEEN -178 AND 178
```

**Add layer or Update layer is grayed out.** The dialog says why: there is no geometry column, or the query has a mistake. If it offers **Set geometry**, click it, then add the dataset again.

**A layer's card says error, or that a table is gone.** Click the card to read why. Import the dataset again, or fix the query with **More actions** › **Edit source**.

**Custom… is grayed out.** Your instance takes only the styles its library offers, and the panel says so. An admin can add a style, or allow others, in **Settings** › **Libraries** › **Basemaps**. See [Basemaps and imagery](../self-host/configuration/libraries.md).

**Check cannot reach the style.** The panel says why and offers **Use anyway**. Readers' browsers load the style themselves, so it may still work.

**The map shows the default style instead of Satellite.** The instance has no satellite imagery. An admin sets it up in **Settings** › **Libraries** › **Satellite imagery**. See [Basemaps and imagery](../self-host/configuration/libraries.md).

**The Map layers eyes are grayed out.** They work on vector styles only, not on **Satellite**. Your choices are kept for the next vector style.

**Draw is grayed out.** Wait until the map has drawn.

## Next steps

- Share the map with people, or publish it as a link: [Share and publish](share-and-publish.md).
- Add widgets, or run a tool on a layer: [Widgets and tools](widgets-and-tools.md).
- Bring in more data: [Import data](import-data.md).
- Write the queries behind your layers: [Query with SQL](sql.md).
- Ask the assistant to add or restyle layers for you: [The assistant](assistant.md).
