---
title: "Workflows"
summary: "Chain tools on a canvas into a workflow, run it, look at each result and run it again when its data or settings change."
read_when:
  - "you want to repeat the same analysis steps on a dataset without doing them by hand each time"
  - "you want to filter, join, buffer or summarize data and keep the result as a dataset"
  - "you want to see a step's result as a table or on a map, or add it to a map"
  - "you changed a node or its data, or a node says it is edited, stale, failed or cannot run"
  - "you can open a workflow someone shared but cannot change or run it"
audience:
  - user
checked: none
order: 5
---

![The workflow canvas after a run: the world_cities source linked to a Filter rows node, which feeds an Assign H3 cells node, each node with its check mark, the Sources and Tools pane on the left and Run all at the top right](../images/use/workflows-canvas.webp)

A workflow is a chain of tools on a canvas. Each tool is a node that reads a dataset and writes a new one, and a run carries the nodes in order.

- **Time:** about 10 minutes.
- **You need:** the `world_cities` dataset from [Your first map](../start/first-map.md). Any dataset of points with a number column works the same way.

## 1. Create a workflow

1. Open **Workflows** in the side menu.
2. Click **New workflow**.
3. Type a name, such as `Big cities`.
4. Click **Create**.

You should see an empty canvas that reads **No nodes yet**, and on its left a pane with two tabs, **Sources** and **Tools**.

## 2. Add a source

In **Sources**, click **world_cities** under **Your tables**. You can also drag the row onto the canvas.

You should see a **world_cities** tile on the canvas, and its row in the pane marked **on canvas**.

For a dataset that is not in the list yet, click **Add data** at the foot of the pane and import it as [Import data](import-data.md) describes. It lands on the canvas as a source.

## 3. Add a tool

1. Click the **world_cities** tile to select it.
2. Open **Tools** in the pane.
3. Click **Filter rows**.

You should see a **Filter rows** tile beside the source, linked to it. Under it stands the dataset it will write, `world_cities_filter_rows`.

A tool you add while a tile is selected reads that tile's dataset, when it can. Press **Esc** first to add one without a link.

To link two tiles yourself, drag from the port on the right of one tile to an input port on the left of another. A line at the foot of the canvas names the link, such as **Linked world_cities into Rows to filter.**

## 4. Set the tool

The new tile is selected, and its panel is open at the right of the canvas.

1. Under **Parameters**, set **Field** to **population**.
2. Set **Comparison** to **greater_than**.
3. Type `10000000` in **Value**.

![The Filter rows panel: Rows to filter set to world_cities, Field population, Comparison greater_than, Value 10000000, the dataset name world_cities_filter_rows, and Preview with Makes 15 points](../images/use/workflows-node-panel.webp)

You should see **Makes 15 points** under **Preview**. Dezfil tries the node on your data before you run it.

Every change saves as you make it. **Dataset name** under **Output** is the name the result gets in **Data**. Change it before the first run: after that, the dataset keeps its name.

## 5. Chain a second tool

1. With **Filter rows** still selected, click **Assign H3 cells** in **Tools**. Its panel opens.
2. Set **Resolution** to `3`.
3. Turn on **Boundary**.

You should see an **Assign H3 cells** tile linked to the filter, writing `world_cities_filter_rows_h3_cell`. Its panel says **The preview comes after world_cities_filter_rows is produced.** A node can read a result that is not made yet.

**Boundary** draws each city as the hexagon of the H3 cell it falls in. A low **Resolution** makes large cells.

## 6. Run the workflow

1. Click **Run all** at the top right.
2. The **Run all** dialog lists the nodes in the order they run, each with the dataset it writes. Click **Run 2 nodes**.

![The Run all dialog: 2 nodes run in this order, Filter rows writing world_cities_filter_rows and Assign H3 cells writing world_cities_filter_rows_h3_cell, with Cancel and Run 2 nodes](../images/use/workflows-run-all.webp)

You should see **Running · 0 of 2 done** at the top, left of the undo button, then **Completed · 2 nodes**. Each node's tile shows a check mark. The results band opens under the canvas on **Messages**, the log of every run.

While a run is going, **Run all** turns into **Cancel**. A workflow runs one run at a time.

If your last change is not saved yet, the dialog says so and starts the run as soon as it is. For **Run again**, the panel says so, with **Cancel**.

A node with a wrong or missing value stops only itself and the nodes that need its result: the dialog says why, and the rest run. A wrong value you typed stays in its field, unsaved.

Each node's result is a dataset in **Data**, where a workflow's results sit together in one folder card. Its **Open workflow** brings you back to the canvas.

## 7. Look at a result

1. Click the **Assign H3 cells** tile.
2. In the results band, click **Map**.

You should see 15 small marks on the map, one cell for each city of more than ten million people, and 15 features in the corner. Scroll on one to zoom in on its hexagon.

**Data** shows the same dataset's first rows. **Provenance** names the tool that made it, when it ran, what it read and the SQL it ran.

To draw the result on a map, click **Add to a map**, then **New map** or one of your maps. The map builder opens with the result as a layer, ready to [style](build-a-map.md).

## 8. Change a node and run it again

1. Click the **Filter rows** tile.
2. Change **Value** to `15000000`.

   You should see **Edited. Run to apply.** at the top of the panel, with the old and the new value. The dataset keeps the last run's rows until the next run. **Discard edit** puts the old value back.

3. Click **Run from here** at the foot of the panel.
4. In the dialog, click **Run 2 nodes**.

   You should see **Completed · 2 nodes**, and the results band count 5 rows for the filter's dataset.

Three buttons start a run:

| Button | Where | What it runs |
|---|---|---|
| **Run all** | Top right | Every node, in order. A dialog lists them first. |
| **Run from here** | A node's panel, when other nodes read from it | The node and every node that reads from it. A dialog lists them first. |
| **Run this node**, or **Run again** once it has made a dataset | A node's panel | The node alone. |

On someone else's workflow, a run's results are your own copies.

## What a node tells you

A node's tile wears a small badge for most states. Point at a tile for its state in words, or open its panel, which says it at the top:

| The panel says | What it means | What to do |
|---|---|---|
| **Edited. Run to apply.** | You changed a node that has made a dataset. Its dataset still holds the last run. | Run it, or click **Discard edit**. |
| **Stale.** | A dataset it reads has new data, or the node it reads from ran again or is itself stale. The panel names which. | Run it again. When the node it reads from is itself stale, click **Run from here** on that node, or **Run all**. |
| **The last run failed.** | The run stopped on the error shown under it. Any dataset from an earlier run stands. | Fix what the error names and run it again. |
| **Cannot run.** | A dataset it reads is deleted or not shared with you, or comes from a node that cannot run. | Link another input, or get the dataset back. |
| **Output deleted.** | The dataset this node made was deleted. | Run it again to make it. |
| **Unavailable on this instance.** | The tool needs an outside service this instance has not set up. | Ask an admin to set up the service the panel names. See [Widgets and tools](widgets-and-tools.md#troubleshooting). |

On the **Workflows** page, each card sums up its workflow in one chip, such as **Up to date**, **Never run**, **2 to run again** or **1 failed**.

## The tools

**Tools** lists the tools in six groups: **Data**, **Overlay**, **Proximity**, **Geometry**, **Aggregation** and **Statistics**. Click a tool to add it in view, or drag it to the spot you want. Its search box finds a tool by name or by what it does, such as `join`. [Widgets and tools](widgets-and-tools.md#the-tools) lists what each tool makes and the inputs it takes.

## Save a query with a SQL step

**SQL step** keeps the whole result of a query as a dataset, even one too large for the **SQL** page to return. It has no input ports: it reads the datasets its query names, listed under **Reads** in its panel.

1. Open a workflow, or [create one](#1-create-a-workflow).
2. In **Tools**, click **SQL step** under **Data**. Its panel opens.
3. In its panel, under **Parameters**, type your query in **SQL**. [Query with SQL](sql.md) covers writing one.
4. Under **Output**, type a name in **Dataset name**.
5. Click **Run this node**.

To download the dataset with every row, click the workflow's card in **Data**, hover the dataset's card and click **Export this table**. Then click **GeoParquet**, **CSV** or, with geometry, **GeoJSON**.

## Arrange the canvas

The buttons at the top left of the canvas change how it looks, never what it runs:

| Button | What it does |
|---|---|
| **Arrange by dependency** | Lays the tiles out in the order they read each other, all in view. |
| **Add a note** (N) | Lets you click or drag on the canvas to place a note, for whoever reads the workflow. It has a title and a text, and starts empty. |
| **Fill the screen**, **Framed view** | Lets the canvas fill the window, or puts it back in its frame. |
| **Lock canvas** | Stops every change until you unlock it, so nothing moves or links by accident. |

A step that an agent adds lands in the column after the datasets it reads.

**Undo** and **Redo** sit in the top bar. To rename the workflow, click its name there.

## Manage your workflows

On the **Workflows** page, search by name, or filter by **All**, **Needs attention** or **Never run**.

Hover a card for its buttons, and point at one to read its name. **Add to a project** and **Delete workflow** show on your own workflows only.

| Button | What it does |
|---|---|
| **Duplicate** | Makes a copy with `copy` after its name. The copy's nodes write datasets of their own, and it has not run. An edit not run yet is left out. |
| **Add to a project**, or **Move to another project** once it is in one | Files the workflow in a project, for the people you share it with. See [Share and publish](share-and-publish.md). |
| **Take out of the project** | Ends what people open through its project, and deletes nothing. See [Take something out of a project](take-out-of-a-project.md). |
| **Delete workflow** | Asks first, then deletes it. The datasets it made stay in **Data**. |

To take one node out, click **Remove node** at the end of its panel. The dialog says whether its dataset stays. **Undo** brings the node back with its settings and dataset, or without the dataset once that name is taken.

## Troubleshooting

**A tool is greyed out, or refuses data that spans too much of the earth.** Both are under [Widgets and tools](widgets-and-tools.md#troubleshooting).

**A link is refused with a sentence such as "Features to buffer needs point, line, polygon geometry".** The dataset has no geometry, or the wrong kind. For a table of coordinates, open it in **Data** and click **Set geometry**, as [Your first map](../start/first-map.md#troubleshooting) shows.

**A link is refused with "That would make a loop".** Two nodes cannot read each other, directly or through other nodes. Link the other way round, or read another dataset.

**A node's run buttons are greyed out, and the line above them says "A run is in flight."** A run is going, perhaps started by someone else. Wait for it, or click **Cancel** at the top right.

**A run is refused with "Too many operations are already queued".** The instance is busy. Click **Try again** once other runs finish.

**Nothing on the canvas moves or links, and it says "Canvas locked".** Click **unlock**, or reload.

**The canvas says "Couldn’t confirm that the run started".** The connection broke, so the run may be going. Click **Look again**: it starts nothing.

**The canvas says "Couldn’t save your last change".** The change is only on your page. Click **Try again**.

**A node's panel shows its settings as text.** You are a **Viewer** in the workflow's project: ask the project's owner to make you an **Editor**. [Workflows with other people](shared-workflows.md) says more.

## Next steps

- [Workflows on a phone](on-a-phone.md#read-and-run-a-workflow).
- Start from a finished workflow: [Templates](templates.md).
- Ask the assistant to explain a node or a failed run: [The assistant](assistant.md).
- Write your own step in SQL: [Query with SQL](sql.md).
- Run workflows from a script or an AI agent: [How the API works](../api/http-api.md) and [Connect an AI agent](../api/mcp.md).
