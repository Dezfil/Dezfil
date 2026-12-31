---
title: "Import data"
summary: "Upload files, import from a link, Overture Maps or OpenStreetMap, and take snapshots of PostGIS tables."
read_when:
  - "you want to upload a CSV, GeoJSON, Shapefile, GeoPackage, KML or GeoParquet file, or know which formats Dezfil reads"
  - "your CSV uploaded but shows no points, or its coordinate columns were not found"
  - "you want to import a file from a web address or a cloud storage bucket"
  - "you want places, buildings, roads or boundaries from Overture Maps or OpenStreetMap"
  - "you want to import the tables of a PostGIS database, or fetch an imported dataset again from its source"
audience:
  - user
checked: none
order: 1
---

![The Add data dialog: the sources Files, Overture Maps, OpenStreetMap and PostGIS on the left, and the Upload file tab with its drop box and the formats it takes](../images/use/import-data-add-data.webp)

Every import becomes a dataset: a table to put on a map, query with SQL or use in a workflow.

Open **Add data** on the **Data** page or on **Home**. In a map, **Add layer** has the same sources under **Import** and adds the result as a layer: see [Build a map](build-a-map.md).

## Upload files

1. Open **Data** in the side menu and click **Add data**. You should see the dialog on **Files**, with **Upload file** selected.
2. Drop files or a folder on **Drop files. Each becomes a queryable table**, or anywhere on the **Data** page, or click to choose files. You should see each file's progress.

When every file has landed, the dialog closes, unless a CSV stops at [Column matching](#csv-columns). You should see a notice such as **world_cities is ready.** and a card for each new dataset.

Each dataset is named after its file: `World Cities.csv` becomes `world_cities`, and `Straße Köln.csv` becomes `strasse_koln`. A taken name gets `_2`, then `_3`.

A file that fails stays in the dialog with the reason; the rest uploads. What you import while the **Data** page shows one project joins it.

## Formats

| Format | File | What you get |
|---|---|---|
| GeoParquet | `.parquet`, `.geoparquet` | One dataset |
| GeoJSON | `.geojson`, `.json` | One dataset |
| CSV | `.csv` | One dataset, with geometry from its columns (see [CSV columns](#csv-columns)) |
| Shapefile | `.zip` holding the `.shp` and its side files (`.shx`, `.dbf`, `.prj`, `.cpg`) | One dataset per `.shp` in the zip, named `<file>_<layer>` when there are several. Text that names no encoding and is not UTF-8 is read as Windows-1252. Every row is kept where the `.shp` and the `.dbf` differ in number |
| GeoPackage | `.gpkg` | One dataset per layer that has geometry, named `<file>_<layer>` when there are several |
| KML | `.kml`, `.kmz` | As for GeoPackage; a `.kmz` is read from its `doc.kml`, or else its first `.kml` |

A file that declares another coordinate system is reprojected to WGS 84, or else refused.

The notice says what a dataset lacks: **Imported with something missing: trees.csv (12 of 300 rows have no geometry)**. For a CSV it also names first lines left out, and columns that came as one.

## CSV columns

Dezfil first looks for geometry in a CSV's column names, in this order, in any case:

| Columns | What Dezfil makes |
|---|---|
| A text column named `wkt`, `geometry` or `geom` | Geometry read from its WKT text, in place of that column |
| `longitude` and `latitude`, `lon` and `lat`, `lng` and `lat`, `long` and `lat`, or `Längengrad` and `Breitengrad`, both numeric | A point for each row; the two columns stay |
| Numeric pairs that share a start, such as `pickup_lon` and `pickup_lat` | A point for each row from the origin pair, or from the only pair; the columns stay |

In a file separated by semicolons or tabs, `52,5` is a number. A column with only values such as `1,234` stays text, unless named longitude or latitude. Excel's first line `sep=;` sets the separator.

Then it reads the values. A column whose sampled values all read as WKT, GeoJSON geometry, WKB hex or H3 cells becomes the geometry, and stays.

Numbers with a decimal comma, such as `52,5`, are read as numbers where another character separates the columns. A date with points is read as day, month, year, also with a short year: `31.12.25` is 31 December 2025. If one value of a column fits neither, the column stays text.

With no sure match, as with columns `x` and `y` or a longitude beyond ±180, **Add data** stops at **Column matching**:

![The Column matching step for a CSV: Coordinate pair selected under Format, the x and y columns chosen under Longitude · x and Latitude · y, the Projection field, the count of sampled rows that read, and a preview of the first rows with the chosen columns tagged](../images/use/import-data-column-matching.webp)

1. Under **Format**, check the kind of geometry: **Coordinate pair**, **WKT text**, **GeoJSON**, **WKB hex** or **H3 cell**.
2. Check or choose the column, for a pair under **Longitude · x** and **Latitude · y**. Fields are empty when no column fits.
3. If **Projection** is empty, choose the system the numbers are in.
4. Check the preview and the count of rows that read, then click **Set geometry**. You should see the dataset on the **Data** page.

**Keep without geometry** leaves a plain table. In a map, **Add layer** does so by itself.

## Import from a link

1. In **Add data**, click **Files**, then **From URL**.
2. Paste the file's address into **File URL**. **Table name** fills in from the file name; change it if you want.
3. Click **Import as table**. You should see that the dataset is ready.

The address starts with `https://`, `http://`, `s3://`, `gs://` or `az://` and ends in a file name whose extension is in [Formats](#formats).

Private buckets and `az://` addresses need credentials on the server: see [Data and services](../self-host/configuration/services.md).

Dezfil keeps a copy of the file: see [Refresh an import](#refresh-an-import).

> [!NOTE]
> If the fields are grayed out with "Only admins can import from links on this instance.", an admin can change **Who may import from links** in **Settings** › **Data & services**.

## Import from Overture Maps

1. In **Add data**, click **Overture Maps**.
2. Under **Query Area**, choose the area. **Box** › **Rectangle** starts with a box around your data, or in what a zoomed-in map shows: drag its corners, and pan or zoom to move it. The line below says how much fits in one import. Without data yet, zoom in until the box appears.
3. Under **Theme**, click **Places**, **Buildings**, **Transportation**, **Divisions**, **Base · land & water** or **Addresses**.
4. To look first, click **Preview on map**. You should see the features and their count.
5. Click **Import as table**. You should see the dialog close and the new dataset on the **Data** page.

Other areas: **Current View**, a polygon you **Draw** or pick with **Select from Layer**, or a **Country**, **State** or **City** under **Boundaries**.

**Places** take a **Category**, such as **Restaurants**, and **Divisions** a **Level**, such as **States & regions**.

Under **Area rule**, **Entirely inside** leaves out features that cross the area's edge; **Touching the area** keeps them.

## Import from OpenStreetMap

1. In **Add data**, click **OpenStreetMap**.
2. Under **Query Area**, choose a **Polygon** or **Box** area, as for Overture Maps.
3. Under **Tags**, click the × on `amenity=restaurant`, the tag the form starts with.
4. Under **Quick queries**, click **Buildings**, **Roads**, **Amenities** or **Landuse**, or type a tag such as `shop=bakery` in **Tags** and press Enter. Every tag listed is imported together.
5. Click **Import as table**. You should see the dialog close and up to three new datasets.

**Table names start with** names them, as shown under it: `<name>_points`, `<name>_lines` and `<name>_polygons`. Empty ones are skipped. Each has a `name` column, a column for each tag key you asked for, such as `amenity`, and all its tags in a `tags` column.

To write the request yourself, click **Edit query**, change the Overpass QL and click **Use query**. In it, `{{bbox}}` stands for your area; without it, the query sets its own.

## Connect a PostGIS database

Dezfil imports a PostGIS table as a snapshot: a copy you can refresh later. It only reads from your database.

![The PostGIS source in Add data before any connection is saved: the Connect a PostGIS database form with the Paste a connection URL box, the fields Connection name, Host, Port, Database, Username and Password, Require SSL for this connection, and Test & save connection](../images/use/import-data-postgis.webp)

1. In **Add data**, click **PostGIS**. Without a saved connection, you should see **Connect a PostGIS database**.
2. Fill in **Connection name**, then **Host**, **Port**, **Database**, **Username** and **Password**, or paste a [`postgres://` address](../api/http-api.md#connections) into **Paste a connection URL** to set them all: missing parts are empty, **Port** is 5432. Clear **Require SSL for this connection** for a database without SSL, or **Check the server's certificate** if yours is self-signed.
3. Click **Test & save connection**. You should see **Connected** with the PostgreSQL and PostGIS versions, then the database's tables.
4. Click a table. You should see a **Preview** of up to 5 rows.
5. Click **Import**. You should see **Imported as** with the dataset's name, and **Open table** and **Import another**.

Next time, **PostGIS** opens on your **Saved connections**: click one, or **New connection**.

Use a database user that may only read. The password is stored encrypted and never shown again.

To import part of a table, open **Filter or row limit** first. **Filter** takes a `WHERE` condition, such as `population > 100000`.

What people in your projects see of a connection: [Share and publish](share-and-publish.md#what-viewers-and-editors-can-do).

> [!NOTE]
> If **New connection** or the form is grayed out with "Only admins can add database connections on this instance.", an admin can change **Who may add database connections** in **Settings** › **Data & services**.

## Refresh an import

Datasets imported from a link, Overture Maps, OpenStreetMap or PostGIS can be fetched again from their source.

1. Open the dataset from the **Data** page.
2. Click the refresh button, **Re-run the stored import**, at the top. You should see **updated just now** under its name. If it fails, the page says whether your data is unchanged.

A CSV is read again as it was the first time. If a column of numbers has a value that is no number this time, it comes as text, and the dataset's page names the column and the value. Correct the file at its link, then refresh again: the column holds numbers again.

When a newer Overture Maps release is out, the page says so: click **Update to it**.

A connection's page under **Connections** refreshes its snapshots one by one or with **Refresh all**.

An upload cannot be refreshed: a new version becomes a new dataset.

## Troubleshooting

**The import says "Unsupported file type".** Convert the file to one of the [formats](#formats), with its extension.

**A CSV lands without points.** Open the dataset, click **Set geometry**, fill in the fields as for **Column matching**, and click **Apply**.

**The map is empty or wrong, and the dataset says WGS 84 assumed.** The file declared no coordinate system. On its page, click **WGS 84 assumed**, choose the file's projection and click **Apply**.

**A CSV came as one column, or its dataset says Header looks broken.** Look for a missing header row, rows of different lengths or an open quote, then upload it again.

**The import says the file or area is too large.** Choose a smaller one, or ask an admin to raise the limit the message names: see [Limits](../api/limits.md).

**"The requested address is not reachable from this server".** Dezfil blocks private addresses, such as a database on your own network. An operator allows a host with `DEZFIL_EGRESS_ALLOWLIST`: see [Data and services](../self-host/configuration/services.md).

**Overture Maps Places with a Category answer "An unexpected server error occurred."** Choose **Any category**, then filter in **SQL**, such as `WHERE category = 'restaurant'`.

**"The server's certificate is not one a trusted authority issued for this host".** It is self-signed, from a provider's authority, or for another name. An operator can [add the authority](../self-host/what-leaves-the-instance.md#trust-a-private-certificate-authority), or you clear the check, without `channel_binding=require` in the URL.

**The connection says "PostGIS not installed: only attribute tables can be imported".** Install the PostGIS extension in the database, then click **Test now** on the connection's page.

## Next steps

- Put a dataset on a map: [Build a map](build-a-map.md), or **Add to a map** on its page.
- Share datasets through a project: [Share and publish](share-and-publish.md).
- Query your datasets: [Query with SQL](sql.md).
- Import from a script or an AI agent: the [API quickstart](../api/quickstart.md) and [Connect an AI agent](../api/mcp.md).
