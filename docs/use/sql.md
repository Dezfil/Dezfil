---
title: "Query with SQL"
summary: "Query your tables in the SQL workspace, see the result as rows or on a map, and keep it as a table, a file or a map layer."
read_when:
  - "you want to query your tables, or ones shared with you, with SQL"
  - "you want to see a query result on a map"
  - "you want to keep a query result as a table, a file or a map layer"
  - "a query is refused, fails or takes too long"
  - "you want to run SQL from a script or an AI agent"
audience:
  - user
  - agent
checked: none
order: 4
---

![The SQL workspace: Sources on the left, a query for the cities of more than ten million people in the editor, and its 15 rows as a table](../images/use/sql-workspace.webp)

- **You need:** an account on a running Dezfil and at least one table. To add one, see [Import data](import-data.md).
- **Example data:** the `world_cities` table from [Your first map](../start/first-map.md).

## 1. Open the SQL workspace

Click **SQL** in the side menu.

You should see your tables under **Sources** on the left, the editor at the top, and **Nothing to show yet** where the results go.

From **Data**, the **Query in SQL** button on a table's card opens the workspace with a query for its first 100 rows, and runs it.

## 2. Look at a table

Click **world_cities** in **Sources**.

You should see **Preview** with the table's first rows, its row and column counts and its size. Click **Map** to see its features and **Table** to go back.

Hover a row in **Sources** for its two buttons:

- **Open as SQL** replaces the editor's text with a query for the table's first 100 rows, and runs it.
- **Insert at the cursor** types the table's name where your cursor is.

To find a table, type in the search box above the list. It matches table names and column names. Press ⌘ + K (Ctrl + K on Windows and Linux) to jump there.

## 3. Run a query

1. Click **Clear** under the editor, then click in the editor and type this query:

   ```sql title="SQL"
   SELECT name, country, population, geometry
   FROM world_cities
   WHERE population > 10000000
   ORDER BY population DESC;
   ```

2. Click **Run query**, or press ⌘ + Enter (Ctrl + Enter on Windows and Linux).

You should see 15 cities in a table, Tokyo first. Above the table you see 15 rows, 4 columns and the time the query took.

- `WHERE population > 10000000` keeps the cities with more than ten million people.
- `geometry` is the column that holds each city's point. Keep it in the `SELECT` to see the result on a map.

The workspace runs one read-only `SELECT` at a time, in [DuckDB's SQL](https://duckdb.org/docs/current/sql/introduction.html) with its [spatial functions](https://duckdb.org/docs/current/core_extensions/spatial/functions.html), such as `ST_Buffer` and `ST_Area`. A statement that changes data is refused.

As you type, the editor offers table names, column names and spatial functions.

Select part of the text and the button reads **Run selection**: only the selected text runs. While a query runs, the button reads **Cancel**.

Your text stays in this browser. When you come back, the line under the editor says **Restored your last draft.** **Clear** empties it. An undo, or **Undo** on a phone, brings the text back.

## 4. See the result on a map

Click **Map** above the result.

You should see the 15 cities as points on a basemap. Hover one for its columns.

**Map** is greyed out when the result has no geometry column. Make one with a spatial function, such as `ST_Point(longitude, latitude) AS geometry`.

A large result shows only its first rows, in the table and on the map, and the footer says how many of how many. An admin sets how many rows under **Rows shown in results** in **Settings** › **Limits**. [Limits](../api/limits.md#limits-an-operator-changes) lists each limit with its default.

Numbers show up to six decimals. Click a cell to read its whole value, and **Copy** it.

## 5. Keep the result

The bar above the result has three ways to keep it:

::::tabs

:::tab[Save as table]

1. Click **Save as table**.
2. Under **Name for the new table**, replace `world_cities_result` with `megacities`. If a name holds capitals, spaces or other signs, the panel shows the name it is **stored as**.
3. Click **Save**.

![The Save as table panel under the result bar, with the name megacities and the Save button](../images/use/sql-save-as-dataset.webp)

You should see **Saved as** `megacities` under the bar, with the link **open it**. The new table appears in **Sources** and in **Data**.

Dezfil runs the whole query again and stores every row, not only the rows on screen. The table keeps those rows as they were. To update it, save the query again under a new name.

Only you see the new table, until you add it to a [shared project](share-and-publish.md).

:::

:::tab[Download]

1. Click **Download**.
2. Click **CSV**, **GeoParquet** or **GeoJSON**.

You should see **Preparing…** on the button. Then your browser saves `query_result.csv`, `query_result.parquet` or `query_result.geojson`.

The file holds every row of the result. **CSV** writes geometry as WKT text. **GeoJSON** needs a geometry column and uses the first one.

:::

:::tab[Add as map layer]

1. Click **Add as map layer**. The **Add to a map** dialog opens.
2. Change **Layer name** if you like. It starts as **Query result**.
3. Click one of your maps, or **New map** to start a blank one.

You should see the map builder with the new layer selected. The layer holds your query, not a copy of its rows. To style it, see [Build a map](build-a-map.md).

**Add as map layer** is greyed out when the result has no geometry column.

:::

::::

> [!NOTE]
> All three keep the query behind the result on screen, even after you change the editor's text. Run the query again to keep the new version.

## Run a query again

Click **History** at the top of the pane. Every query you run lands there, newest first and grouped by day, with its rows and time, or why it failed.

- Click a card to put its query in the editor.
- Hover a card for **Run again** and **Remove from history**.
- **Clear history** at the foot drops them all. **Undo** brings them back until you leave the page.

![The History tab: today's three queries as cards with their SQL, the two that ran with their rows and time, and the one that failed with the reason](../images/use/sql-history.webp)

History lives in this browser and keeps your 40 latest different queries. Running the same text again moves its card to the top. A cancelled run stays out.

## Write queries faster

**Snippets**, under the editor, inserts a starting point for a spatial query. It fills in the table selected in **Sources** and its geometry column. Anything else stays a placeholder in angle brackets, such as `<areas_table>`: write your own name over it. Until then the query is not sent.

| Snippet | What it writes |
|---|---|
| **Within a distance** | The rows of the table near a point |
| **Points in polygons** | The area that each row of the table is in |
| **Count by area** | How many rows of the table fall in each area |
| **Buffer** | A ring around every row of the table |
| **Centroids** | One point per shape of the table |

A snippet never runs by itself. It replaces the editor only while the editor is empty or holds an unchanged snippet or **Open as SQL** query. Otherwise it lands below your text, selected, so **Run selection** runs it alone. One undo takes it out.

> [!NOTE]
> `ST_DWithin` and `ST_Buffer` measure in the units of the coordinates: degrees for longitude and latitude, as the comments in the **Within a distance** and **Buffer** snippets say.

| Keys | What they do |
|---|---|
| ⌘ + Enter or Ctrl + Enter | Run the query, or only the selected text |
| ⌘ + K or Ctrl + K | Jump to the search box in **Sources** |
| ⌘ + / or Ctrl + / | Comment or uncomment the selected lines |
| Ctrl + Space | Show the names and functions you can type here |

To have a query written for you, click **Assistant** in the header. **Insert into editor** puts its SQL in the editor without running it. See [The assistant](assistant.md).

## Other people's tables

When someone [shares a project](share-and-publish.md) with you, its tables appear in **Sources** under their owner's name and SQL name. In a query you write them as `<SQL_NAME>.<TABLE>`, such as `ada.roads`. Your own tables need no prefix.

Two buttons above the list group **Sources**, and Dezfil keeps your choice with your account.

- **By person**, the default, lists your own tables under **Yours**, then each other person's under their name. While every table is your own, it groups them as **Tool outputs**, the ones a tool or a saved query made, and **Workspace tables**, the rest.
- **By project** lists one group per project, then **Not in a project**.

Your own SQL name is in **Settings** › **Account**. Other people's queries name your tables with it.

## From a script or an AI agent

Each of these actions is an API operation, and an MCP tool for agents:

| In the workspace | HTTP API | MCP tool |
|---|---|---|
| **Sources** | `GET /api/tables` | `list_tables` |
| **Run query** | `POST /api/query` | `run_sql` |
| **Download** | `POST /api/query/export` | `export_sql_result` |
| **Save as table** | `POST /api/operations/run` with the operation `sql_step` | `run_operation` |
| **Add as map layer** | `POST /api/maps/{id}/layers` | `create_layer` |

The [API quickstart](../api/quickstart.md#step-4-run-sql) runs a query in curl and JavaScript, with an API token, and shows its answer. A query's geometry comes as WKT text; add `"geometry": "geojson"` to the request for GeoJSON objects instead.

To let an agent call these tools, see [Connect an AI agent](../api/mcp.md). [Errors](../api/errors.md) explains the error codes.

## Troubleshooting

**The result says "Only read-only SELECT queries are accepted".** Remove statements that write. To run one of several statements, select it and click **Run selection**.

**The result says "Queries must use named tables".** A query never reads files. Add the file with **Add data** at the foot of the pane, then query it by its name.

**The query fails and the editor marks a line.** The message says what is wrong and what helps. **Technical detail** has the code, such as `sql_error`, and the database's own words.

**There is no table called … in your Sources.** Check the name. If the message suggests one, click **Use that name** and run again. A table that left **Sources** was deleted or is not shared with you.

**The result says that the query exceeded the timeout.** Narrow it with `WHERE` or `LIMIT`, or ask an admin to raise **Query time limit** in **Settings** › **Limits**.

**The result says that the query exceeded the memory budget.** All queries share it. Narrow it with `WHERE`, or select fewer columns. Whoever runs the instance can give queries more memory.

**The result says "Too big to show here".** The query ran, but its answer is over a [limit](../api/limits.md#sql-results). **Save as table** keeps every row. To see the answer, name the columns you need, shorten long text and add a `LIMIT`:

```sql title="SQL"
SELECT <COLUMN>, left(<TEXT_COLUMN>, 1000) AS <TEXT_COLUMN>
FROM <TABLE>
LIMIT 100;
```

From a script, download or save it, as [Errors](../api/errors.md#answers-too-large-to-return) shows.

**Save as table says that you already have a table of that name.** Choose another name: saving never replaces a table.

## Next steps

- [SQL on a phone](on-a-phone.md#run-a-query).
- Chain queries and tools into steps that run again: [Workflows](workflows.md).
- Put more data in reach: [Import data](import-data.md).
- Style a layer you made from a query: [Build a map](build-a-map.md).
