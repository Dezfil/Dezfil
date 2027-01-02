# Changelog

All notable changes to this project are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.15.0]

### Changed

- **Templates show their map at once.** The map is there about half a second after the click, and
  about a second after you make a copy. Before, a large template showed nothing for one and a half
  to four seconds on a fast machine, and longer on a small server. For the three templates that
  come with Dezfil the data comes with the map or right after, because the container image holds
  their layers ready drawn, in a form a third to half the size. On a slow line the largest takes
  about three seconds. A copy takes the same drawings until you change what its layers draw. A
  template from the catalogue shows its map at once too, and your server draws its layers as
  before, which can take some seconds.
- Pointing at a template that your server has begins to load it, and a copy opens with what its
  dialog has loaded. The code that draws maps is loaded while you are on **Home**, **Maps** or
  **Templates**, not when you open one. All of it comes from your Dezfil server. Nothing is loaded
  ahead when your browser says that it saves data, as Chrome on Android can. Firefox and Safari do
  not say it.
- Every map now shows each layer as soon as it is there. Before, a template and a map shared with
  you stayed empty until the last layer had come, and in the editor all layers waited for the
  slowest one. A published map opens as before.
- Shapes with hundreds of holes, such as a forest with its clearings, are filled many times faster.
  A map of them could hold the page still for five seconds.
- If you run the container in a time zone other than UTC (`TZ`), your server draws the templates'
  layers itself, as before. Leave `TZ` out to have them ready.
- If you run a production build without the container image, run `npm run templates:draw` after
  every `npm run build`, in the time zone the server runs in. Without it everything works, and the
  server draws the layers when somebody asks for them. `docker build` does this by itself.
- In the API, the answer for a layer says `Vary: Accept, Accept-Encoding`, and a template's layer
  says `tooLargeFor` as its copy does. The pages now read some layers in a form of their own, which
  can change. Everybody who does not ask for that form gets JSON, as before.

## [0.14.2]

### Changed

- Compatibility: Wrong parameters to one of MCP's own methods, such as `tools/list`, are answered
  with the error code `-32602`, in place of `-32603`. Tool calls answer as before.

### Fixed

- Compatibility: **Places from Overture Maps can be imported by category again.** In September 2026
  Overture took away the column that Dezfil read, and every category ended in "An unexpected
  server error occurred". A category now brings every kind under it: **Restaurants** brings
  Italian and Mexican ones too, where it brought only the places filed as a restaurant and nothing
  closer. **Supermarkets** and **Grocery stores** are one category in Overture now, and one in
  Dezfil, and **Banks** is **Banks and credit unions**. In the API, `category` is a name of
  Overture's places taxonomy. A name that Overture did not change works as before, and so do
  `supermarket`, `doctor`, `dentist` and `shopping_center`. Any other name it changed, such as
  `banks`, which is `bank` now, finds no place, and the import makes an empty table without an
  error.
- Compatibility: A table of Overture places has a `category` column again. It was missing from
  imports of the releases since September 2026, and such a table gets it when you refresh it. A
  table imported by category gets every kind under it at its next refresh, so it can have many more
  rows, and `category` names the kind, such as `italian_restaurant`, where it said `restaurant`.
  Some names are new ones, such as `dental_clinic` for `dentist`. Correct the layers and queries
  that filter or color by them. When the release has no place of the table's category in its area,
  the refresh is refused with 409 `not_refreshable`, and the table stays as it is.
- **Hex bins** and **Grid** no longer draw bands around the whole world where data lies close to
  the 180° meridian, in the Pacific. A cell there ends at the meridian. What a cell counts is the
  same as before. The small picture on such a map's card stays as it was until the map is changed.
- The plugin for Claude Code and Codex has a new version, 0.2.0. It still said 0.1.0, though its
  guidance had changed in five releases. Your installed copy does not update by itself: prepare it
  again from a checkout of this release and install that one, as the plugin's README shows.

### Security

- Next.js 16.5.3 includes the security fixes of its 16.5.2 release, five of them rated high. By our
  reading of the code, none of them lets somebody without an account do anything to a running
  Dezfil. One is about building: the build fetches the app's fonts, and it trusted certificate
  authorities that it should not. If you build Dezfil yourself, build it again from this release.

## [0.14.1]

### Fixed

- **A refresh no longer replaces a table with a web page.** A link that has expired or asks for
  a sign-in often answers with a page and says that all went well. A table from a CSV link then
  lost its rows at **Re-run the stored import** and held the text of the page. Now the table
  stays as it is, and the page says that a web page is there and no file. An import from a link
  and an uploaded CSV say so too. When a refresh fails because of the file or its link, the page
  gives the reason at once, and no longer under **Technical detail**.
- Compatibility: A layer whose filter on dates or numbers can read nothing in its column says why,
  in place of an empty map: the column is gone, or none of its texts is such a date or a number,
  and then one of them is named. Readers of a published map are told that the layer isn't shown.
  In the API, `GET /api/layers/{id}/render` answers `ok: false` with `invalid_request` for such a
  layer. It answered with all its features.
- Compatibility: **Filter rows** compares numbers as numbers in a column of texts too, and days as
  days, for "is more than" and "is less than". A column of numbers becomes text when one value in
  its file is a word, and then 99 was more than 150 and 1000 was not. Where a value in the column
  is no number, or no day with the year first, such as `31.12.2025`, the run fails and names it,
  also in a workflow that ran before. If you compare with `1,000`, `01/02/2026` or `1.2.3`, the
  tool refuses it. To compare such texts by their letters, use an **SQL step**.
- Compatibility: More times in a CSV are read as times: without their seconds, as
  `31.12.2025 08:30`, `12/31/2025 8:30` and `12/31/2025 8:30 AM`, and with the month first, as
  `12/31/2025 14:30:10`. They were text. Where no number in the column says which one is the day,
  `01/02/2026 08:30` is 1 February, as `01/02/2026` is, and a time with AM or PM and no seconds
  stays text. A column that is text in a table you have stays text at a refresh; import the file
  again to change it.
- Compatibility: A short year from 50 to 99 is 19xx, and from 00 to 49 it is 20xx, in a CSV and
  in the boxes of a date filter: `31.12.68` is 31 December 1968. The years 50 to 68 were 2050 to
  2068, so older birthdays lay in the future. A table you have keeps its dates until it is
  refreshed or imported again. A map's filter or timeline over such a column then still holds the
  old dates, so choose them again.
- Compatibility: In the API and for the assistant, a refresh refuses a web page, and a CSV, GeoJSON
  or Parquet file that has none of the table's columns, with 422 `malformed_file`, and the table
  stays as it is. Before, such a file replaced it. Import it as a new table with
  `POST /api/imports/url`, which refuses a web page with the same code. A file in which every
  column has a new name is still taken where it has at least ten rows, at least half as many as
  the table, and as many columns, two or more, of the same kinds in the same order, with shapes if
  the table has them. A GeoJSON without features still empties the table.
- What you typed in a map and did not save is there again after a reload, after the browser's Back
  and Forward, and after you left the map: an unfinished query for a new layer or for a layer you
  have, a tool's form, and the text of a widget. A reload lost all of it, leaving the map lost the
  text of a widget, and a phone's browser may not even ask before. It stands there as not saved,
  and nothing is sent or run by itself. Where somebody has changed the same query or widget since,
  or a new layer or a tool was sent just before the reload, the window says so. It stays in the
  browser tab, is never sent anywhere, and goes when you sign out, in any tab, or your session
  runs out. More than about 250,000 characters are not kept.
- In **Share**, the cross that takes a person out of a project is always there on a phone and a
  tablet, and large enough for a finger. So are the buttons of a table and of an earlier query on
  the **SQL** page, and the file formats of a layer in the **Export** menu. All of them showed
  only under a mouse pointer.
- On a phone **Fit to data**, and a map that nobody has given a view yet, in the builder or
  published, show the data beside the buttons over the map, where a part of it lay under them. In
  the map builder a new map opens on its data above its timeline too, when that comes up within a
  few seconds. The data keeps at least half of the size it had, so on a small screen a part of it
  can still be covered.
- On a phone the assistant's field and its **Send** stay in view over the phone's keyboard and in
  a low window. **Send** was cut off at the foot. Once a message is sent the keyboard goes and
  stays away, so that the answer is in view. It came up again over the answer.
- A tool opens at its first field. It opened as far down as the list of tools was scrolled.
  **Tools**, the way back, shows the list where you left it.
- On a touch screen a long value in a map's pop-up takes up to three lines, and a tap shows the
  rest. It was cut after one line, with no way to read on.
- In the map builder on a phone, the links in the map's credit can be tapped. The card's handle
  took the tap.
- **Save as table** on the **SQL** page is whole in a window 760 to 840 pixels wide, and the
  credit of the result's map no longer lies on the number of features.
- A map that you open with **Add to a map**, a new one or one you have, keeps the view you then set
  on it. Each reload showed all the data again, and that view was saved in place of yours, for its
  readers too. The same happened when somebody who may change the map opened the address you had
  sent them, and with **Reload** after somebody else had saved a newer version.
- **Drop my changes and reload** gives up the query of a layer that it lists. The query was still
  there afterwards, as not saved. What you typed on since stays, as long as the layer is there.

## [0.14.0]

### Added

- In the API and for the assistant: `POST /api/layers/{id}/recolor`, the tool `recolor_fill`,
  gives a paint the colors of another palette and reads no data. The values of a categorical
  paint, their order and what falls into `other` stay, and so do class boundaries and a
  continuous range. `POST /api/layers/{id}/fill` computes a paint from the data, as before.
- In the API: the answer that draws a layer names in `tooLargeFor` the map types the layer has
  too many features for.
- In the API and for the assistant: `legendLabelsByKey` of a layer holds the labels typed in
  its legend by what each line stands for, such as `fill:kind:=bus`. `legendLabels` gives and
  takes the same labels by position, as before. A layer holds at most 400, and a write that
  would leave more is refused.
- A date in a filter can be typed the way the app writes it, "15 Jun 2025" or "15 Jun 2025,
  08:30", beside the ISO form. The boxes show their dates so too. A date in numbers, with
  points, slashes, dashes or spaces between them, is read as an import reads it: `31.12.25`
  and `31/12/25` are 31 December 2025, and `25-12-31`, which can begin with the day or with
  the year, is refused. A text that names no date is refused with a message, where the box
  emptied without a word. A day typed as the end is all of that day, also in a column with
  times, where it was its midnight. An end stored at midnight before stays that midnight,
  and its box says `00:00`.
- A closed timeline that still filters its layer says so. A line on the map in the builder
  names the dates that show, with **Open timeline** and **Show all dates**. Nothing said
  before why some of the data was missing.
- **Copy coordinates**: a right-click on the map, or a long press on a touch screen, shows the
  coordinates of that spot and copies them, in the builder and on published maps that show
  coordinates.
- In the API: the answer that draws a layer names in `nestedFields` its fields of lists, rows,
  maps and documents with their types. In `POST /api/maps/{id}/widget-values`, a category
  carries its `label` where it reads otherwise than its value, and a histogram says in `whole`
  whether all its values are whole numbers.
- In the API, `GET /api/layers/{id}/fields/{field}` says in `wholeDays` whether a column of
  dates holds plain days, with no time of day.
- In the API and for the assistant: `distinctName` in `POST /api/maps/{id}/layers` numbers the
  name of the new layer where the map has a layer of that name. Without it a name is kept as sent.
- **Export image** says when parts of the image lie on each other. A line over **Download PNG**
  names them, such as "The legend covers the widgets."
- What you choose for a map's readers in the Publish panel is saved with the map: it is there
  when you open the panel again, after a reload and after **Unpublish**. Only the map's owner
  sees it before the map is public. **Publish map** on the **Maps** page uses it too. It was
  gone once you left the map, and **Unpublish** cleared it.
  When something else was chosen meanwhile somewhere else, or a choice is not saved, the
  panel says so and the map is not published. On a published map too a change saves only what
  you changed.
- In the API, `GET` and `PATCH /api/maps/{id}/publish/settings` read and save those choices
  without publishing, for the owner. The tools are `get_publication_settings` and
  `update_publication_settings`. A change names the `revision` it was made from, as
  `settingsRevision`, and leaves every control it does not name. `POST /api/maps/{id}/publish`
  takes the same field: it then publishes only if the choices are still the ones you read, and
  answers `409 settings_changed` otherwise.
- An unfinished query for a layer, and a tool's form you began to fill in, are there again
  when you open the window or the tool on that map, however you closed it. **Start fresh**
  empties them. A preview, a run or an update on its way goes on while its window is closed.
  What you change in a tool after **Run** stays for the next one. If a layer's query was
  changed since you began yours, the window says so.
- A query you wrote yourself for an **OpenStreetMap** import is there again too when you open the
  window again. **Cancel** or **Regenerate from form** drops it.
- **Undo** after **Clear history** on the **SQL** page.
- On a phone, a workflow is a list that you can read and run: its sources, its steps in the
  order they run with the state of each, and what the last runs left behind. A tap shows a
  step's rows. Changing the workflow needs a wider window, and the page says so. A change that
  you made in a wide window and that is not saved is named there, and its step says why. A
  phone showed a corner of the canvas.
- In the API, whoever draws can name a shape with `featureId`, a UUID, in the body of
  `POST /api/maps/{id}/sketches` and `POST /api/sketches/{name}/features`. A shape sent again
  under the same id is stored once, and answered as it was the first time.
- In the API, a change of a drawn shape can name the drawing's layer as `layerId`: in the body
  of `POST /api/sketches/{name}/features` and `PATCH …/features/{featureId}`, and in the
  query of `DELETE …/features/{featureId}`. If that layer is gone from its map, the change is
  refused with `409 sketch_gone` and nothing is stored.
- In the API, `GET /api/maps/{id}/dependencies` answers with `unavailable`: how many names in
  the map's queries stand for no table you reach.
- In the API, a table from a CSV behind a link records how its columns were read, in
  `sourceParams.csvColumns`. A stale workflow step can have the cause `settings_changed`: it
  ran with other settings since.
- **Take out of the project** ends what people open through a project, and deletes nothing. It
  is on the cards and rows in **Maps**, **Workflows** and **Data**, on the project's page and in
  **Add to a project**. You can take your own work out of any project, and anything out of a
  project you own. The question says what ends and what stays, and for a table which maps and
  workflows you can open use it. **Undo** puts your own work back while nobody has moved it
  since.
- In the API, a change that takes something out of a project answers with a receipt in
  `undo` for each thing you may put back, and `POST /api/projects/{id}/members/undo` puts it
  back while nobody has moved it since. After that it answers `409 undo_unavailable`.
- In the API, `GET /api/projects/{id}/members/removal` tells what taking something out would
  do before you do it: for a table, the maps and workflows that use it and that you can
  open. Send `kind` (`map`, `workflow` or `dataset`, which means a table) and `item`, its
  id.
- The publish panel names the layers that readers will not see, and why: a layer is hidden, it
  reads a table that is not available to you, or its query fails. In the API, each layer of
  `GET /api/maps/{id}/published-fields` says so in `unseen`. The panel also names a layer that
  the open map could not draw, which readers may not see either.
- **Undo** after you delete a palette of your own. It comes back with its name and its colors.
  In the API, `POST /api/palettes` takes the `name` a deleted palette had.
- A project that holds something has a **New** menu on its page, with **New map**, **New
  workflow** and **Add data**. Only an empty project offered them.
- The page for choosing a password says whose account it is, by the address to sign in with. In
  the API, `POST /api/auth/link` answers with that `email` for a link that works.
- In the API and for the assistant: `distinctName` in `POST /api/projects` and
  `POST /api/templates/{id}/copy` numbers the project's name where you have a project of that
  name. Without it a name is kept as sent, and a copy sent without a name is always numbered.
- In the API, `PATCH /api/projects/{id}` takes `was`, the name or the note as you read it. If
  it is another one by now, the answer is `409 stale_revision` and nothing is changed.
- In the API: when a query, a tool's preview or a change to a layer's SQL is refused for a
  column that is not there, the `sql_error` names up to two columns with a similar name in
  `closestNames`, from the tables that the query reads. What is kept of a failed layer or run
  does not name them. The refusal of a tool's setting names the setting in `parameter`.

### Changed

- Compatibility: The first start brings the database to a new form, and 0.13.1 cannot open
  it afterwards. Make a backup before you upgrade. To go back, put that backup in place.
- Another palette, or **Reversed**, changes the colors of a layer alone. Categories keep their
  values and their order, and no place moves into or out of **other**. Classes keep their
  boundaries whatever method made them, and a continuous scale its ends, its limits and its
  log setting. All of them were computed again, from what the filters left. Boundaries are
  computed for another column, method or number of steps, and as before when the filters of
  hex bins or a grid change.
- Categories that occur equally often stand in the order of their names, numbers and dates by
  size. They came in no order, also in the answer of `POST /api/layers/{id}/fill`.
- A label typed in the legend stays with the class, category or size it was typed for when the
  legend changes. It stood on whatever came to the same place, or left with all the others
  when the number of lines changed. While its line is not in the legend, a label is kept.
- The legend shows what the map draws. Clusters have a key for their colors with the lowest and
  the highest number on the map, icons stand there as icons, and a height has a key also where
  the color follows the same column. An arc or a line has one key for its color, called
  **stroke** as in the panel. Hex bins and a grid drawn as outlines alone have a key for those.
  There is no key for an outline or a fill that is not drawn, such as on raised shapes.
- A long name beside a legend's title wraps. It was cut off.
- The number on a cluster is black or white, whichever reads on the cluster's color.
- A layer changed to icons, arcs or lines starts at a size one can see, in the same step of
  **Undo** as the change. A size you set, or one that follows a column, stays. Icons were as
  small as points, and arcs and lines a hair wide.
- Points with an outline and no fill that become clusters or icons get a fill, in the same step
  of **Undo**, and clusters show their color also where the layer's fill is off. They were on
  the map and nobody could see them, while the legend had all their colors.
- Where a layer rises on a flat map, the panel says that heights are hard to see there and
  offers to tilt the map.
- Areas drawn as outlines alone, or with a fill too faint to be seen, show their tooltip and
  pop-up on their lines. Inside them the layer below answers, where the empty area lay over it.
  Drawn shapes are still chosen by a click inside, and so is an area picked for a tool.
- Tooltips and pop-ups write a list, a row or a document as text, such as
  "primary: Mitte, common: (de: Mitte, en: Centre)", with the time differences in it in words.
  They showed `[object Object]`, or the raw text of it on a layer drawn from tiles.
- A drawn shape shows its kind in its tooltip and as the title of its pop-up, and no
  internal number.
- Labels on the map and the values of a **Categories** widget say a time difference in the
  words of the pop-up. A column of lists or rows is not offered for categories, in a
  widget and under **Color by**. A widget or a layer that has one keeps it.
- On hex bins and a grid, **Color by** and the fields of tooltips and pop-ups say what they are:
  **Count of points**, or **Average of riders**. They said `value` and `count`.
- Deleting a layer names the widgets that go with it.
- A table added to a map a second time gives a layer with a number in its name, such as
  **World cities 2**. A name you type is kept.
- In the API and for the assistant: `legendAttrs` takes `color`, the name of what clusters are
  colored by.
- In a small window the parts over a map give way to each other, in the builder and on
  published and embedded maps. The legend stands beside the map's buttons where it would touch
  them, and in a right corner it keeps the top or the foot of the widgets' column while the
  widgets scroll in the rest. The timeline is never wider than the map, the drawing bar keeps
  to the part the widgets leave free, and the widgets end above the credit. The line about a
  drawn shape breaks where it has no room, and an open **Tools** drawer no longer hides the
  drawing bar. The cards about unsaved work in the builder, and those on the page of a map you
  can only read, end above the timeline and the legend, and scroll where they are longer.
- On a published map the credit keeps its place when the pointer enters the map. It moved up to
  make room for the coordinates, and back down.
- In an exported image the credit lies on top of everything else, on a ground of its own where
  it meets another part. Its top left corner is off while the image has a title, and a
  **Histogram** shows its range without the handles.
- The cards of **Maps**, **Projects**, **Workflows**, **Templates** and **Data**, and those on a
  project's page, share the width of the page. They had one fixed width, with an empty strip
  beside them.
- In a narrow window the path at the top of a workflow, a table or a project is cut before
  the item's own name: the workspace's name goes first, then the project's, then the section's.
- A project's buttons stand under its name where the row has no room for both, and a long name
  goes on in a second line. It was cut.
- In the list view of **Projects**, **Workflows** and a project's page, and under Recent on
  **Home**, the names stay to be read in a small window. The other columns leave one after the
  other, and on a phone the time stands under the name. The columns pushed the names out.
- The small pictures of the tables on the **Data** page are 360 and 720 pixels wide, for the
  wider cards. They were 272 and 544, and are made again after the update.
- Compatibility: In the API, publishing a map uses the saved choices for what the call leaves
  out (`theme`, `viewerControls`), and unpublishing keeps them. A map that was unpublished
  and is published again without them was dark with every control on. State both for a
  result that does not depend on what was chosen before.
- Escape in a field takes back what you typed since the last save, also while that save is on
  its way, and closes nothing else. The next Escape closes the panel or the window around it.
  In a search it empties the field first.
  The map and its legend go back with the field, and what somebody else saved during the typing
  is what comes back.
- The smallest and the largest size by a column are saved when you leave the field, as the
  numbers around them are. The map shows them while you type. Every digit was saved.
- Deleting asks the same way on **Data**, **Maps**, **Workflows** and **Projects**: in a window
  that says what goes and what stays. Escape takes it back. On the last three the button on
  the card turned into the one that deletes.
- On a phone, the **SQL** page has **Sources**, **Query** and **Results** as tabs at the
  top, each with the whole screen, and **Run query** opens the results. The three shared one
  screen. When something takes the place of a query you typed, a line says so, and **Undo**
  brings yours back, also after a second and a third, and after a reload until your next
  edit.
- On a phone, **SQL** and a workflow take the whole screen, with an arrow back in place of the
  side menu. The assistant is not on these two pages there.
- On a phone, **Settings** names its tab in one row that opens the list, **Users** has a card
  for each person with all of their buttons, whose questions name the person and which says
  what came of them, with **Undo**, and **Add data** shows its four sources two by two. The tab
  you chose opened below the list, the buttons and two of the sources were out of sight.
  Everything to press there has a finger's height, and so it has on the pages where you sign in,
  set up Dezfil or choose a password.
- A snippet on the **SQL** page that lands below your query is selected, so **Run** runs it
  alone. One undo takes it out.
- In a window narrower than 760 pixels the side menu shows its icons, whatever is picked under
  **Side menu**, and a button at its top opens it over the page. **Always open** took more than
  half of a phone, and a touch could not open the other two. The pick stays for wide windows.
- Compatibility: A date with points and a short year, such as `31.12.25`, is read as day,
  month, year. It was read with the year in front, as 25 December 2031. Between slashes, dashes
  or spaces, the numbers in the column have to say how it is read. A second number above 12 means
  month, day, year (`12/31/25`), and a first number above 31 means that the year comes first.
  With slashes, a first number above 12 means day, month, year (`31/12/25`). With dashes or
  spaces, only a last number above 31 means that, because `31-12-25` can begin with the day or
  with the year. A column whose numbers say nothing, or contradict each other, is text.
- Compatibility: Each column of dates in a CSV is read by its own values, also beside dates
  written in another way: `2025-12-31`, `31.12.2025`, `31.12.25` and `12/31/2025` in one file are
  four columns of dates. Before, a file had one way of writing them, and the other columns were
  text, or times at midnight.
- Compatibility: Tables you have keep their dates until they are refreshed from their link.
  Dates with points and a short year, such as `31.12.25`, are then right, or the column becomes
  text where a value is no such date. Every column keeps its kind otherwise: one that was text,
  as `12/31/2025` beside other dates was, stays text, and one of times at midnight, as
  `2025-12-31` beside them was, stays one. A column of dates between slashes, dashes or spaces
  whose new file says nothing is read as it was read last, and in a table imported before 0.14.0
  with the year in front. Import the file again, also an uploaded one, for plain dates in all of
  these columns. A map's filter or timeline over a column whose dates changed still holds the old
  ones, so its layer and its widgets may show nothing until you choose the dates again.
- Compatibility: When a CSV is refreshed from its link, a column of numbers with a decimal
  comma is tried as one again every time. If a value does not fit, the column is text this
  time only, and the table's page names the column and the value, as it does for a column of
  dates. In a column with a decimal comma a point stands before thousands: `12.345` is 12345
  there. A text column of a table imported before 0.14.0 stays text.
- The first shape you draw is stored also when somebody else changed the map since you opened
  it. The page shows the map as it is now, and goes on. While an editor is open, such as a
  widget's, or a change of yours is not saved, it asks you to load the map again first, and
  keeps the shape.
- **Add to a project** names the projects a table, map or workflow of yours is in. Taking it
  out of a project you are not in asks first. It happened on the first click.
- **Add items** on a project's page names the workflows that move with a map, the project
  each one leaves, and who will no longer see what moves. It named the tables alone.
- **Add to a project** says who loses a workflow that moves along out of another project.
- Deleting a workflow that other people can open says who loses it.
- The assistant asks before it takes something out of a project, also where adding a map or
  workflow to another project, or to a new one, takes it out of the one it is in. The
  question names the maps and workflows you can open that use it.
- A map or workflow you have open says what happened to it: that somebody removed the layer
  or step you changed, or that it is no longer available, with the way back to the list. It
  said "You can no longer edit this map" for each of these.
- While a map or workflow waits for a reload, everything that would change it is off and says
  why: a layer's settings and menu, **Add layer**, drawing, **Publish** and its open panel, the
  name, the canvas and **Run all**. Some of these did nothing when clicked, and others failed
  one by one.
- The timeline of a map that waits for a reload goes on moving, in your browser alone.
- What was deleted or is no longer shared with you is "no longer available", without which
  of the two, when you add to a project, make a copy, upload into a project or open a
  connection. It was "The requested resource was not found.", often with **Try again**.
- Messages about something that failed say what is wrong and what helps. The database's own
  words are under **Technical detail**. This is so for SQL, layers that cannot be drawn, tools
  and their previews, workflow runs, addresses of basemap styles, uploads into a map, and web
  addresses that give no answer or no file, are private or were mistyped. For a misspelled column
  in a query, in a tool's preview or in a changed query of a layer, the message names the
  closest one that you can see. A layer or a run that failed before says that the column is not
  there, without a name to choose. On the **SQL** page there is no **Technical detail** where it
  would only say the message again.
- Compatibility: In the API, the `message` of many refusals reads differently: of a tool's
  settings, of layers and tables that are too large to draw, of an upload or a link import
  that is too large, broke off or may not be read, of an address that the server does not
  open or that gives no answer, of a basemap style that is added, of a legend text that is
  too long, of a picture that is too large, at the limit of people, and of a run whose plan
  changed. A client should go by the `code`, and those are as they were but for two cases. A
  layer whose preparation takes too long, needs more memory than queries have, or meets an
  engine that stopped answers `tile_build_timeout`, `query_memory_exceeded` or
  `query_engine_ended`. It was `tile_build_failed` for each, with the reason in the
  `message`. A layer of arcs or lines that lacks one of its two ends, or has one field for
  both, answers `invalid_request` when it is drawn. It was `sql_error`.
- Compatibility: In the API, descriptions and the `message` of refusals say table too.
  Paths, fields, tool names, codes, stored data and the files of a project's export are as
  they were.
- Compatibility: In the API, a tool's setting that is one of a few choices is refused with
  `invalid_request` when the value is not a text, such as `"comparison": 5`. It ran with the
  default, here `equals`. This is so for `comparison`, `relation`, `predicate`,
  `travel_mode` and the `value` of hot spots.
- Compatibility: In the API and for the assistant, a time filter with a date that does not
  exist, such as 2025-02-31, is refused with `invalid_request` when it is written. It was
  stored, and the layer then failed to draw.
- Compatibility: In the API, a `PATCH /api/layers/{id}` that changes the map type and sends
  no `style` can also change `pointRadius`, `strokeWidth`, `fill` and `fillOpacity`, where
  they still have the values the old type started with or where nothing would be seen. Send
  `style` along to decide them yourself.
- Compatibility: In the API, `POST /api/palettes` numbers a label that another palette has,
  and `POST /api/templates/{id}/copy` without a `name` numbers the template's title. Read
  the stored name from the answer. Both were kept as they were, so two could have the same
  name.
- Compatibility: Over MCP, `create_project` now has `destructiveHint: true`, because adding
  a map or workflow can take it out of another project. It and `update_project_members`
  carry the confirmation policy `when_removing`. A client that asks before such tools will
  ask more often.
- **Sign in** with an empty field asks for what is missing. It said that the email or password
  is incorrect. In **Settings**, a wrong current password reads "This is not your current
  password." It read "Enter your current password.", as if the field had been empty.
- The question before a workflow runs says of a step that cannot run what to choose, such as
  "Choose the second table." It named the setting as the API does.
- **Filter rows** asks for one of "is", "is not", "is more than", "is less than", "contains",
  "is empty" and "is not empty". **Union** calls its inputs **First table** and **Second table**,
  and **Negate**, **Aggregates** and **Measures** have names that say what they do.
- The assistant does not ask before it changes or deletes something that is not there any more.
  It says so, and nothing changes. A question about a node, a connection or a person uses the
  name and leaves out the identifier where the name is clear, and so do the lines about
  what it did.
- The assistant's answers show tables as tables and lists within lists.
- Messages of a workflow's runs from an earlier day show their date.
- While a published map is made ready, it says **Loading the map…** to its readers.
- Palettes, new projects and copies of templates get a number where the name is taken, such as
  **My palette 2**. Two of them could not be told apart.
- An API token says when it was made. A revoked one leaves the list with the next visit.
- Where two projects have the same name, the filter on **Maps**, **Data** and **Workflows**
  says who is in each. If that is the same too, each has a number, such as **No. 2**. The
  **Projects** page shows the same numbers.
- A new note in a workflow is empty, with its title in a field of its own above the text. It
  held the lines that the API reads the title from.
- The Templates page is filtered as you left it when you come back from a template, with the
  browser's Back too, and a project's page keeps **Grid view** or **List view** with your
  account. In the API that is `project` in `viewPrefs`.
- **Settings** is marked in the side menu on all of its tabs, **Account** included.
- The question before a new sign-in link for somebody who never signed in names only what it
  ends: the link you gave them before.
- In the API, a layer of arcs or lines without its two ends answers its export and its extent with
  what is missing, and a place search of its map answers for the other layers. Each was a 500.
- An arc or a line with one field for both ends is not run. The panel and the API say that origin
  and destination must be two different fields. It was "The SQL failed to parse or execute."
- A **Categories** widget puts values that come equally often in the order of the numbers or days
  they are: 2 before 10. It was the order of their letters.

### Fixed

- The names of a layer stand above its shapes. A tilted map cut the lower half of each name
  off, and raised shapes hid them.
- Clusters, icons, arcs, lines and a heatmap are off for a layer with too many features to
  draw them, and say why. For a layer drawn from tiles a heatmap could still be chosen, and
  for one drawn as hex bins or a grid all of them could. The layer was then not drawn. Any
  filter that leaves few enough turns them on, and all features back turn them off.
- A class boundary typed out of order, a smallest size above the largest one, a size the layer
  cannot have, and a filter's minimum above its maximum are refused in their box with the
  reason. The map and the legend stay as they were. The boundary was drawn and then failed to
  save, the size moved the other end along or became the nearest one allowed, and the filter
  emptied the map. A refused boundary is set with the next one that makes room for it, and a
  refused size with the other end of its range.
- The two bounds of a filter can be typed one after the other. While the first was being saved,
  its answer put the stored text back into the second box, so that 12 to 18 was saved as 12 to
  2318 and a date lost its first letters. A box that somebody is in, or whose text is not saved
  yet, is left alone, also when somebody else changes the filter or an undo comes in between.
- A time filter on a map of points, lines or areas ends where it says. Rows up to two minutes
  after its end were drawn too.
- On a column of plain days the timeline moves by whole days, one at least, and the timeline
  and the filter's boxes name days alone. A window of one day had no width: it played
  between the midnights, where no row lies, the map was empty, and the filter was left at a
  moment of a day, such as `2025-05-03T02:32:10`.
- The range of a **Histogram** over whole numbers, such as hours of the day, has whole ends.
  It read 10.4 to 23.
- The colors beside a layer's name are the ones on the map: the ramp of clusters and of a
  heatmap, one color for clusters of one color, and the outline's where nothing is filled.
  They kept the colors the points had.
- An arc or a line without an origin and a destination asks for them. The panel said that the
  SQL failed, and the chart over the class boundaries was missing.
- The label of a layer's points is there again after **Hex bins** or **Grid** and back, as their
  colors and sizes are. It was gone. While cells are drawn, its column is not published.
- Classes of whole numbers keep their labels, such as "19 – 22", after **Hex bins** or **Grid**
  and back. They read "18 – 22" from then on.
- A widget's editor says when a layer has no column that fits, where its list was empty.
- Settings and widgets that need numbers, such as **Scale by** for a size, do not offer time
  differences and lists any more. They offered them and refused them once chosen. A filter
  on a time difference lists its values, in the words of the pop-up.
- After Enter on a class boundary that is refused, the cursor stays in the box.
- **Preview** of a map without a name shows the name typed in the publish panel. It said
  **Untitled map**.
- The publish panel says so when something typed is not saved and readers will not get it, as
  **Preview** does.
- When satellite images cannot be loaded, a line on the map says so, in the builder and on
  published maps. The map was black and said nothing.
- While the drawing tools are open, Escape closes an open menu first. It took back the
  unfinished shape, and the menu stayed.
- A long name breaks in the menu of a layer. The question before a layer is deleted could be as
  wide as the window.
- The results band of a workflow stops where the panel of a node still shows its fields, and
  the canvas's buttons stand above it, in two columns where they have to. The band hid them.
- One long name no longer pushes the buttons of every row out of view in the list on **Data**.
  The name is cut, and in a narrow window the other columns leave one after the other. On a
  phone the buttons are large enough for a finger.
- **Legend size** in **Export image** also sizes a legend that stands with the widgets.
- In a downloaded image the middle value of a color scale stays on one line.
- The legend shows a short layer name on one line. It broke though the card had room.
- A legend that is pulled to another corner stays on top of the widgets and the map's buttons,
  and selects no words on its way.
- In the dark theme the page behind a dialog gets darker. It turned grey.
- The box of a cell size is wide enough for "8.87 km".
- In a small window the dot for unsaved changes on **Widgets** no longer pushes **Legend** over
  the edge of the panel.
- In **Set geometry**, the line with the rows, the type and the projection stands above the
  map's credit, which lay on it. So does the line under a table's **Map preview** where the
  window is too narrow for both. On the map of a workflow's result the line stands at the left,
  or at the top where it is narrow.
- A published map carries nothing of settings that its map type does not draw. The column an
  arc's, a line's or an icon's earlier fill, size, outline or height followed was still in the
  page's data, with its values, and so was a name typed for it in the legend. **Fields readers
  can see** in the publish panel leaves such columns out too.
- Back in the browser keeps what you just typed in a field that saves when you leave it, such
  as a legend title or a map's name. The page before opens once it is saved. If it cannot be
  saved, the page stays, with your text and the reason. The change was lost.
- A link to another page asks before a name, a note or a choice for readers goes that could not
  be saved. **New workflow**, **New map** and **Add to a map** ask before they make anything.
- When you stay on a page after Back, the address bar shows that page again. It showed the page
  before, and a reload went there.
- Enter in the **Name** field of the Publish panel keeps the name. It published the map.
- Ticking a field for readers changes that field alone, also while the assistant works on the
  map. It could bring back a field the assistant had just taken out.
- What you type in a field no longer goes over somebody else's newer words in it. A map or a
  workflow goes on by itself with what others saved, as after a shape you drew or after the
  assistant. Now it stops there if they changed the name, label, filter or note you are typing,
  and lists your text. A project's name or note says what is stored by now, and you choose.
- A name that is too long stays in its field, with the limit under it. Some fields cut it, and
  renaming a project threw it away.
- The new name of a project or a workflow, and a project's new note, show as soon as you leave
  the field. The old one stood there until the save was done, and typing the old name again
  meanwhile did nothing.
- Why a project's name or note was not saved stands under its field until you change it. It
  stood at the top of the page and went when you renamed another project. After Enter the
  cursor is back in the field.
- When somebody saved a newer version of a map, the browser asks before you leave only if
  something of yours is not saved.
- After a refused **Publish map** the keyboard stays on the button.
- A window that asks for a name, such as **New project**, opens with the cursor in the field.
  **Save as table** on the **SQL** page does too, with the name selected.
- In a workflow a step's form is locked from the press on **Run**. It was locked once the run
  had started, and cut off what you were typing.
- A query on the **SQL** page that still holds a snippet's placeholder, such as `<areas_table>`,
  is not sent, and the result names what is missing. It came back as a syntax error.
- A reload of the **SQL** page keeps the query you typed also where the page was opened with a
  table. The starter query took its place.
- The names the **SQL** editor suggests have a finger's height on a touch screen. They were
  half as high.
- The question before a workflow runs says when it waits for your last change to be saved, and
  **Cancel** and Escape work meanwhile. The run goes on by itself once the change is saved, and
  the question stays busy while the run is planned again. If the change is refused, the
  question stays and says why. It stood there with nothing to press, and a run could start later.
- In a workflow, a table that you cannot open is "no longer available" in every place. The
  canvas said "missing" and "no longer exists", also of one that is only not shared with you.
- On **Users**, a sign-in link stays in its person's row until you click **Done** or leave the
  page. It was gone when you opened another row, and could not be shown again.
- **Add data** says why a file was not taken in a place of its own, and brings it into view.
  In a small window the sentence lay over the text under it.
- What you typed under **From URL** in **Add data**, and in a map's **Add layer**, is still
  there after a look at another source. The fields were empty.
- A drawn shape that could not be saved stays on the map, marked, with the reason and **Try
  again**. It was gone. Over a short loss of the connection it is sent again by itself, and
  never stored twice, and what you change meanwhile is saved after it. After its layer was
  deleted while you draw, by you or by somebody else, the next shape begins a new layer, and a
  line says who removed the old one.
- **Sign out** first saves what is on its way, and asks before it drops text you typed, a
  change that is not saved, or an upload, also in another tab. It ended the session at once.
  Settings keeps its page when you choose to stay.
- A workflow result made with other settings than the step last ran with says that it is out
  of date. It said that it was up to date.
- A result made while the account of the project's owner was deactivated is added to the
  project by the next run, so that later steps can read it. For one made with an earlier
  version, the step says that the result is not in the project. Add it there.
- When the assistant is refused a change of something else, the open map goes on saving.
- **Undo** in a workflow is stopped by a wrong value only in the step that it would change, and
  names that step. In a workflow that was deleted meanwhile it says so, and nothing else.
- When **Undo** brings a workflow's step back, its panel shows the rows of its result at once.
- A new drawing takes no table name that a layer still reads. After a drawn table was deleted,
  its layer came back with the next drawing's shapes.
- The words about a refused **Undo** go with the next change. The button that was off because of
  somebody else's change looks again when you press it, as the keys do.
- A click on a drawn shape in a copy of a map or layer says where the shape can be changed.
- A shape that another window deleted, alone or with its layer, goes from the map when you
  delete it or move its corner.
- The small bars of a column's values are there when the layer has a column named `b`.
- A layer that needs more disk space than allowed shows what helps, and **Try again** prepares
  it once the limit is higher.
- **Export project** says under **Review** which map reads a table that is not in the file,
  and how many it reads that are deleted or not shared with you. Until it knows, it says that
  it is checking.
- On a map that waits for a reload, or that you can no longer edit, drawn shapes can no
  longer be added, moved or deleted. This was still possible. What you have drawn by then
  stays on the map, and a finished shape is saved when you reload. An unfinished shape, and
  a legend label you were typing on the map, are on the list of what you lose. Before, they
  were gone.
- A map or workflow you have open goes on saving after somebody adds it to a project or takes it
  out. It stopped, and said that whoever moved it had saved a newer version. In the API, a change
  to its content goes through with the `editRevision` from before the move.
- After somebody else saved a map first, a layer's settings keep what they showed. The lists
  of columns were empty, and **Color by** read **Single color** on a layer with a palette.
- In a workflow that somebody shares with you, your own result stays yours to see on its node
  after it was taken out of the project. The node said that it was not shared with you.
- A widget whose data is not available to you says so, and whom to ask. It said that the SQL
  had failed, and offered **Try again**. So does the note about a selection that was not
  applied.
- Where two of your projects have one name, **Add to a project**, **Add items** and the question
  before something is taken out say who is in each, or number them.
- What you type in a widget's editor stays with the widget until you save it or click **Cancel**.
  It was gone without a word when its row, another widget or the options on its card were
  clicked. Its row says **Unsaved**, and leaving or reloading the page and signing out ask first.
  When **Undo** takes the widget off the map, its card goes at once, and what you typed can be
  added as a new widget. When **Undo** brings a deleted widget back, what you typed in it is
  there again too. It came back with what was saved.
- A look at another kind in a widget's editor keeps what you typed or chose for the first one,
  such as the text of a **Note** or the unit of a **Number**. It is there again when you go
  back to that kind, and only what belongs to the kind you save is saved. When somebody else
  saved the map first, you can copy each of these texts before you reload.
- A widget's row that shows **Unsaved** after a refused save says so to a screen reader too.
- The tooltip of a workflow's step says once whether the step ever ran. A step whose first run
  failed said "never run, run failed · never run successfully".
- A tool's search says whose a table of somebody else is, and the tool reads the one you clicked.
  It took your own table of that name, or said that there is no such table.
- A tool opened from a layer names its result after the table or the layer you choose instead,
  and no longer says that it was filled in from the first layer. The new layer had the name of
  the layer that was open, in the list, in the legend and on the published map.
- A tool, and a step of a workflow, whose check before a run loses the connection says that the
  server cannot be reached, and checks again by itself. It said "Failed to fetch", and **Run**
  stayed off until you changed a value.
- Small words say what is so. A query whose quote is not closed, and a text that holds only a
  comment, are told so, where the first showed the database's words and the second asked for
  exactly one statement. A private address that is refused says that an admin can allow it. A
  table without geometry has rows in the list of a tool's inputs, not features. The columns to
  group by no longer ask for an input that is chosen and only has not run yet.
- When a layer's data cannot be downloaded because the layer lacks something, the note says
  what, such as the two ends of an arc. It spoke of an unexpected server error or of a
  malformed request, with **Retry**, which could not help. The note goes once the layer has
  changed. It stayed until it was dismissed.
- A map that waits for a reload no longer sends the view somebody moves it to.
  That view is where the map opens for everybody.
- A name typed in the Publish panel and not saved yet is on the list of what a
  reload drops, with a button to copy it. It also stands in the panel again
  after the panel was closed.
- Undo and Redo on a workflow that waits for a reload say why in the same words
  as on a map, with who saved the newer version.
- On a touch screen the buttons on a card can be seen, such as the one that takes something
  out of a project. In the list on a project's page they are large enough for a finger.
- The Add window says that there is no project to add to yet, in place of "No
  project named .".
- The name field in **Save as table** and in a tool's form shows one message at a time. In
  **Save as table**, **Save** is off while the name cannot be used. A name without a letter
  from a to z or a digit is refused with "The name needs a letter from a to z or a digit."
- A projection that cannot be used is refused at the field for its code, in **Set geometry**.
- The legend of a layer colored by time differences says them in the words of the pop-up, such
  as "1 hour 30 minutes", also in an exported picture.
- One of a thing is counted as one: "1 feature", "1 cell", "1 row", "1 column".
- What you upload, import or make with a tool is called a **table** everywhere. Some screens,
  messages and pages of the docs called it a dataset. A search for "dataset" among the tools
  still finds what is there for tables, and the assistant understands both words.
- The tab **Provenance** under a workflow is called **Origin**.
- A choice in **Settings** › **Appearance** that could not be saved says so under its own row, in
  sight. The message stood at the end of the card, often below the window.
- A tool's setting that is one of a few choices is refused when it is something else, also
  when it is a number, and the refusal names the choices, for what **Group & summarize** is
  to calculate as well.
- An action of the assistant that was refused, or of which nobody knows the outcome, says what
  was to be done, such as "Delete the layer Parks". It read as if it was done.
- A layer that the server gets ready to draw says **Preparing the layer…** on its card. The card
  of a large layer no longer says "tiled". For labels, **Most labels** and **More label options**
  were called "Cap" and "Thinning options".
- Deleting a table that was deleted meanwhile in another window says that it is gone. It
  showed an error and stayed in the list.
- A node of a workflow that could not be removed is named in the notice, with the reason and
  what comes first when somebody saved a newer version.
- A layer whose table lost its geometry says so, and names **Set geometry**.
- **Run all**, **Run again** and **Run from here** on a workflow that was deleted, or that
  is no longer shared with you, say that it is no longer available, with the way back to
  **Workflows**, and are off from then on. They said "The requested resource was not found."
  and could be pressed again. A run that does not start because the workflow or your role in
  it changed is told once, without the sentence that your last change is not saved.
- **Run again** in a row of a project can be pressed again after somebody else changed the
  workflow: it says that it changed, and the next press runs it as it is now. Every later press
  said "Couldn't save the change".
- The question before a workflow runs closes when the workflow was deleted, or can no longer be
  changed by you, while it plans the run again. The page says so, with the way on. The question
  stayed open over it.
- **Undo** and **Redo** on a workflow that somebody else changed meanwhile, that was deleted or
  that you can no longer change, say that nothing was undone, as on a map, and the step shows
  what is saved. The card said that your last change, or your changes to that step, were not
  saved.
- **Run again** on one step of a workflow says when it waits for your last change to be
  saved, and **Cancel** in the panel or at the top right stops it: then no run comes.
  Nothing said that the run was waiting, and it started by itself later.
- On a low phone the head of **Maps**, **Data**, **Workflows**, **Projects** and **Templates**
  goes away as you push the list up. The cards had a strip lower than a card to themselves.
- A page that scrolls as a whole, such as **Settings**, is still where you left it when you come
  back to its window or tab. It had gone to its top.
- The notice about an invitation says **Give them the sign-in link.** and goes with the link
  when you click **Done**.
- A long SQL name on a person's card in **Users** breaks in a narrow window. Its end was cut
  off.
- On **Users**, a refusal stands alone. What went well before it, such as "Mara Klein is now an
  admin.", stayed beside it, as if both were about the last press.
- A widget's editor saves only what you changed in it. It put its whole copy back, and with it
  took away what somebody else, the assistant or another window had changed since it was opened.
  The tab says "unsaved" once something differs, not as soon as an editor is open.
- A cell size typed right after **Grid** or **Hex bins** was chosen is kept. It went back to
  the size that cells start with, 5 km in a grid and 1.2 km in hex bins.
- A published map shows a shape you drew, moved or deleted on its next load. It took up to
  30 seconds.
- A new drawing on a map that was renamed gets a name of its own, such as **Sketch 2**. A second
  layer named **Sketch** came.
- A table that a tool cannot use says why under its name. It was only pale.
- A workflow's card on a project's page says "Never run" once. In **Settings**, a basemap
  that is switched off says **Hidden** or **Not allowed**. In **Add items**, what comes
  along with a picked map or workflow is shown as picked.
- A page that was not found says so in the header and in the browser's tab.
- Long names and long words stay in their box: a saved result's line on the **SQL** page, the
  card that deletes a connection, the other projects of a table on its card, a project's note,
  the question before something is deleted, and the **Add data** card of a picked project.
- The rows of the layer list stay in their place while a layer loads, and the credit of the small
  map in **Add layer** stays open once you opened it.
- A filter over whole numbers shows no decimals while its layer is being saved.
- A new widget that is still being written when its map gets its twelfth is not added, says why
  in its editor and in its row, and keeps its text until there is room. Adding it failed to
  save.
- The result of a tool can have the name of a table that somebody else shares with you. The
  form called it taken, or added a number.
- **Download PNG** in **Export** waits for the whole map. Clicked right after the dialog
  opened, it saved a picture without its layers, with **Computing…** in place of a widget's
  number. The button now says **Preparing image…** until the layers, the widgets and the legend
  are there. After 30 seconds it stops and says so, and closing the dialog stops it at once. A
  layer that cannot be drawn is named in the picture, as it is in the one the API makes.

## [0.13.1]

### Added

- **Undo** and **Redo** work on drawn shapes. Every shape you draw, move or delete is a step of
  the map's history, taken back by the button as by ⌘Z (Ctrl+Z), while the drawing tools are
  open, after **Done**, and when you open the map again. The same shape comes back, in the same
  layer. While a line or polygon is unfinished, **Undo** takes back its last point.
- On a map that several people edit, only the person who drew a shape can take it back. For
  everybody else **Undo** says whose it is. If somebody changes a shape of theirs while they
  may no longer change the map, the shape stays and its earlier steps go.
- In the API, the answer to each change of a drawing names its step in the map's history
  (`historyStep`, or `null` where none was recorded). An undo or redo says which step it means
  in the header `X-History-Step`, over MCP as `step`. For a drawn shape it has to; other steps
  work without it. When another step comes next by then, the answer is `409 history_changed`
  and nothing changes. An outdated map still answers `409 stale_revision`.
- In the API, a drawing has a version, new with every change (`drawing`, and `drawings` in a
  layer's render). The history tells it, and which shape a step was, only to somebody who can
  read the drawing. An undo or redo of a drawn shape that sends the version it saw in
  `X-Drawing-Version`, over MCP as `drawing_version`, changes nothing once the drawing has
  another.
- A folder dropped on **Add data**, or anywhere on the **Data** page, uploads the files in it
  and in its subfolders.
- **Disk space to prepare a layer**, a limit in **Settings** › **Limits** › **Queries**
  (`tileBuildMaxMb`, `DEZFIL_TILE_BUILD_MAX_MB`): how much the server may take while it
  prepares one large layer for the map. It looks about twice a second, so a little more is
  possible for a moment. The limit is 10,240 MB until you change it. A layer above it
  is not drawn and says why (`tile_build_too_large`), and what it had written is removed.
  Raise the limit, or show fewer rows or columns, and the layer is prepared again.
- A CSV that comes in as one column although its lines look like several says so, on the page
  and in the API's answer: under `skipped`, with `imported: true`. So does one whose first
  lines are left out because they do not fit the rest.
- In the API, `GET /api/tables/{name}/readers?allowIncomplete=true` lists what uses a table
  also when a query somewhere cannot be read. The answer says with `complete` whether the
  list is whole, and with `unread` which maps and workflows that you can open hold such a
  query.
- `POST /api/recipes/{id}/steps/{stepId}/restore` brings a removed step of a workflow back with
  its settings and its place, under a new id. The datasets it had made come with it if they are
  still its own; `restored` in the answer says what became of them. A workflow keeps up to 50
  removed steps, and none when it changes its owner or its project. Only the person who
  removed a step and the workflow's owner can bring it back.
- `heldBack` in the body of `POST /api/recipes/{id}/runs` names steps that must not run this
  time. With `plan: true`, `steps` says of each step whether it runs, whether it runs with a
  change, and otherwise what stops it. Send the ids of those that did not run as `stopped`
  when you start the run: if they are others by now, nothing starts and the answer is `409
  plan_changed`.

### Changed

- Compatibility: The first start brings the database to a new form, and 0.13.0 cannot open it
  afterwards. Make a backup before you upgrade. To go back, put that backup in place.
- Compatibility: After signing in with a password, the page somebody asked for comes before the
  landing page of the settings. The landing page opens for people who asked for no page.
- ⌘Z (Ctrl+Z) with the drawing tools open takes back the newest change of the map, as the
  button does. It deleted the last shape of the session for good, and two quick presses could
  count as one.
- Compatibility: In the API, an undo or redo of a map answers `400 invalid_request` when a
  drawn shape comes next and the request does not name the step. Read `undoTarget` or
  `redoTarget` in the map's history and send the `id` of its first step in `X-History-Step`,
  over MCP as `step`.
- Compatibility: In the API, a map's history has steps of a new kind, `scope: "shape"`. An undo
  or redo of a shape leaves the map's `editRevision` as it is. In the assistant's and MCP's
  results, `history` holds `mapId` and `step` for a change of a drawing, without `group`.
- A map keeps up to 8 MB of earlier states of drawn shapes for **Undo**. Past that, the oldest
  steps go.
- Deleting a drawn layer, its dataset or the account of the person who drew takes those shapes
  out of every map's history.
- Compatibility: A CSV whose columns are separated by semicolons, tabs or bars gives numbers
  where it gave text: a column becomes a number when each value is one with a decimal comma
  or a whole number, and at least one, such as `52,5`, cannot mean thousands. Coordinates
  written so are found and drawn, also under the names `Längengrad` and `Breitengrad`.
  Datasets you have keep their columns, also when they are refreshed. Import the file again to
  get the numbers. A column that holds only values such as `1,234` stays text, unless its
  name says longitude or latitude and every value is one: `13,401` is then 13.401.
- Compatibility: A CSV whose first line is `sep=;`, as Excel writes it, or names another
  separator, is read with that separator, and the line is neither a name nor a row. The same
  file gave other columns before.
- **Set geometry** and **Column matching** read a coordinate pair from texts with decimal
  commas, also in datasets you have, and the texts stay. If rows cannot be read, a line says
  why, with one of the values. The API's preview has it as `unreadableReason`.
- Compatibility: A large layer whose preparation takes more than 10,240 MB of disk space is
  refused the next time it is prepared: after its data is refreshed or its query changes.
  Until then it draws from the tiles it has. Raise **Disk space to prepare a layer**, or set
  `DEZFIL_TILE_BUILD_MAX_MB`, if you have such layers. The tile builder's temporary files
  count too. They now lie in the data folder, in `tiles/scratch`, where they were in the
  system's temporary folder: give the volume the room.
- Compatibility: A layer whose table is gone answers `table_missing` in the API, with the
  table's name, to whoever owns the space that the map reads. It answered `sql_error`. For
  anyone else, and on a published map, it stays `sql_error`.
- Compatibility: Downloads and exports keep the letters of every script in their file names.
  The `Content-Disposition` header has the whole name in `filename*`, and a plain one for
  older programs in `filename`.
- Compatibility: Names made from text spell letters out: `Straße Köln.csv` becomes
  `strasse_koln`, where it became `stra_e_koln`. The SQL names of new accounts do so too.
  Existing names stay. An API client that sends such a text again as the
  name of a workflow step that has run still means the dataset it has.
- **Set geometry** and **Column matching** fill in only columns that can be coordinates by
  their names and their values. If there are none, the fields are empty and ask, and the
  import shows the file's rows to choose by.
- **Run all** in a workflow runs what can run. A step with a wrong or missing value stops only
  itself and the steps that need its result. Before, one such step refused the whole run. The
  question before the run names the steps that were changed and those that cannot run, and
  says why, also when the assistant asks it.
- Compatibility: In the API, a run in which some steps cannot run starts, and lists those
  steps as `not_run`, with the step that stops them in `stoppedBy` or a reason in
  `stoppedReason`. When no step can run it answers `409 no_step_can_run`. It was refused as a
  whole.
- Compatibility: `409 run_in_flight` can also mean that another run started while yours was
  being prepared, even if that one has ended by now. Send the request again.
- Compatibility: A step that names an earlier step's dataset with its space, such as
  `main.roads`, waits for that step and runs after it. It counted as an outside dataset.
- Compatibility: A run no longer changes the workflow's `editRevision`, `lastChangedAt` or
  `lastChangedBy`. Discarding a change where none waits answers `409 no_pending_edit`, where
  it answered 200 with `discarded: false`.
- Compatibility: `PATCH /api/recipes/{id}/steps/{stepId}` without `parameters` keeps the
  settings that wait for a run, if there are any. It went back to those of the last run.
- A tool added to the canvas is selected, and its panel is open.
- Compatibility: In the API, a `url` without a port in `PATCH
  /api/connections/postgis/{id}` means port 5432. It kept the saved port. For a connection
  saved with another port that is a new address, which needs the password again: send the
  port, in the `url` or as `port`, to keep it.

### Fixed

- The map stays where it is when the first shape of a drawing is saved. It jumped to the shape.
- While a drawing tool is on, a click on what lies over the map is for that: a notice and its
  **Reload**, the legend, a widget, the timeline, a pop-up or the marker of a search. It drew a
  shape under it, where nobody could see it.
- On an instance opened over plain `http`, at any address but `localhost`, a change made with
  a slider in a layer's settings is saved, and so are a new widget and a new order of the
  legend. None of them was stored before, and nothing said so.
- **Sign out** is visible on a phone and a tablet. It showed only under a mouse pointer.
- After signing in with a password, the page you asked for opens, with everything in its
  address, also what stands behind a `#`.
- A page with a `#` in its address, such as a row of the settings, goes to the sign-in page
  when its session ends, where it stayed blank. Back to such a page shows it again, where
  the page before it stayed on screen.
- A `postgres://` address pasted over another one replaces all of it. The port, user,
  password, database and encryption of the first one stayed where the second named none.
  What you typed or chose yourself as the name and the encryption stays.
- A connection name you have already used is refused with a message, when you add a
  connection and when you rename one. The API answers `409 name_taken` there, where it
  answered 500.
- A time difference reads **1 day 2 hours** in results, tables, tooltips and pop-ups, also on
  published maps. It was `[object Object]` or a row of raw numbers. The API's values are as
  they were, and the answer that draws a layer names such fields in `intervalFields`.
- Cells that hold a list or a record show what is in them, in a dataset's **Data preview** and
  in a query's rows in the map builder, as on the **SQL** page. They were `[object Object]`.
- A GeoJSON file can hold time differences, as text like a CSV. The download failed before,
  and so did a large layer with such a column, which draws from tiles.
- The coordinates in the status bar can be copied with the mouse: the last ones stay when
  the pointer leaves the map.
- A member who opens the address of **Users** gets a page that says only admins can see it,
  with a way back. It was a bare error text. The API still answers 403.
- After a run of a changed step, the next change in the workflow is saved. It was refused as
  if somebody else had changed the workflow, until the page was loaded again.
- **Undo** of a removed step brings it back with its dataset and the time of its last run, as
  long as the dataset is still its own. It was refused while the dataset was still there.
- A wrong value typed in one step no longer stops the runs of the others.
- **Arrange by dependency** ends with the whole workflow in view.
- Files dropped on **Add data** were uploaded twice.
- Umlauts and other letters in the name of an uploaded file came out garbled.
- Deleting a table did not say what uses it when a query in any map or workflow could not be
  read. It lists what it can now, and says that the list may be incomplete.
- Deleting a layer, its map or its table stops the preparation of that layer and then removes
  its files. It went on to its end, took up the disk and held up every other layer. Only while
  an export or a tool runs beside it can it take longer to stop.
- A layer whose table is gone says "Table trips is gone" in the layer list, and in its panel
  what helps, where both said that the SQL failed.
- A CSV with a decimal comma in every cell was cut at those commas and lost its header.
- **Set geometry** forgot the columns you had chosen when you looked at another format.
- Files still waiting to be uploaded could go to the next person who signed in, in another tab
  of the same browser. They stop when the session ends, and the server refuses a file sent
  for another account.

## [0.13.0]

### Added

- **Hide tooltips**, a button under **Fit to data**, hides what a map shows of the place
  under the pointer, for all layers, and **Show tooltips** brings it back. A click still
  opens the pop-up. In the app your browser keeps the choice for every map, and the map
  itself does not change.
- Readers of a published or embedded map have that button too. In the Publish panel you
  choose whether the page opens with **Tooltips** on or off and whether readers have the
  **Tooltip button**. Both are on until you change them, also on maps you published before.
  In the API they are `tooltips` and `tooltipButton` in `viewerControls`.
- **Show tooltip**, a switch in a layer's **Tooltip** section, turns the tooltip of that
  layer off for everybody. It took unticking every field.
- On the **SQL** page, a query on a table that is not there names it, and says which name in
  your **Sources** you may have meant, or who has one of that name and how to write it. **Use
  that name** puts it into the query, and an undo takes it out again.
- A result too big to show on the **SQL** page can be saved from there: **Save as dataset**
  runs the query again and keeps every row.
- The keyboard button under the editor of the **SQL** page lists its keys, as they are on your
  computer.
- An error answer of the API says when the text of the SQL is at fault (`queryAtFault`): it
  cannot be read, or names a table, column or function that is not there. Then the SQL has
  to change before it is sent again. An answer without it does not promise that trying
  again helps: go by its code.
- **Preview** in the Publish panel shows the page a map's readers would get, before the map
  is public, on somebody else's map, and while published maps are paused. It opens over the
  builder, and **Back to editing**, Back in the browser and Escape lead back to the builder
  as you left it. The page says when changes of yours are not in it, and names a layer that
  is not available to you. Nothing becomes public by it.
- The Publish panel of a draft has **Opens in** and **Readers can** too, so you choose them
  before the map is public. **Publish map** takes them along, and **Preview** shows the page
  with them.
- The API and connected tools can read that page: `GET /api/maps/{id}/preview`, the tool
  `preview_map`. With `preview` in the body, a map's widget values, a layer's drawing and a
  layer's extent answer as the published page's do. For a draft it takes the mode and the
  reader controls that publishing takes (`theme`, `viewerControls`).
- A workflow in the API says whether its owner's account is deactivated
  (`ownerDeactivated`), and each step names other people's latest outputs of it, the
  ones you can reach (`otherOutputs`).
- A map in the API, read or listed, says whether its owner's account is deactivated
  (`ownerDeactivated`).
- A project in the API, read or listed, says whether its owner's account is deactivated
  (`ownerDeactivated`).
- Each step in a map's history answer names the layer or map it changed (`name`), a
  removed layer by the name it had.
- The API's lists of maps, workflows and datasets take `project=unreached` beside
  `project=none`. It keeps your own work in a project you cannot open, such as one you
  left.
- The project filter has a row for your own work in a project you’re not in, while there
  is any, so its numbers add up.
- A PostGIS connection URL with `channel_binding=require` works. Dezfil leaves that part out,
  and turns on **Require SSL** and the check of the server's certificate in its place, also
  beside `sslmode=require`. In the form both stay on while the URL stands in the field. The
  API refuses such a URL together with `ssl: false` or `sslVerify: false`, and its answer
  names what was left out (`leftOut`). Such a URL was refused before.
- The API and connected tools can read where an area to import starts, around your data or
  a project's: `GET /api/imports/start-area`, the tool `read_import_start_area`. The
  runtime configuration says how large an area one import may cover (`importAreaKm2`).
- The API says how many tables of the same import a refresh of a table replaces with it
  (`refreshedWith`).
- The API says beside its list of Overture releases where the list comes from (`source`)
  and when it was read (`readAt`).
- The datasets of a map or a workflow, read through the API, name the owner of the workflow
  that makes each (`producer.owner`), as they name the dataset's.
- The API says whether a sign-in link works, without spending it: `POST /api/auth/link`
  with the link's secret in the body answers `usable`, true or false. It needs no sign-in,
  and never says why a link does not work.
- The API says of a deletion that is not over whether an invitation is being deleted
  (`invited`), and of a deletion you are about to confirm whether you are one of the people
  who lose access (`you`). `people` counts you too, as before.

### Changed

- Compatibility: An embedded map in a frame narrower than 900 pixels opens in the form it
  has on a phone: one card with the timeline, the legend and the widgets. It stands at the foot,
  or at the right where the frame is wider than high and not as small as a phone. The map
  opens clear of the card, so most open further out than before. Embeds that stand on other sites already change with the update.
  To keep the layout of a wide screen, make the frame at least 900 wide and 480 high. The
  link itself opens as before.
- Compatibility: Maps you published before get the **Hide tooltips** button too, with the
  tooltips on. A program that publishes with `viewerControls` names every control it wants
  off, now `tooltips` and `tooltipButton` among them: what it leaves out is on.
- Compatibility: In the API, the reader control `theme` is retired, since published maps have
  no sun or moon button any more. Publishing a map and previewing a draft still take
  `viewerControls.theme` as true or false and ignore it, and a set that states nothing else
  counts as no set. The answers of a publication, a published map and a preview no longer
  name it. The `theme` beside `viewerControls`, the mode a map opens in, stays.
- Compatibility: The API refuses more, and says more clearly what failed:
  - A database that fails after Dezfil connected to it answers 502 `connection_failed`, where
    it answered `internal`. A table that breaks off while its rows are read still answers
    422 `malformed_file`.
  - A change to a PostGIS connection answers 409 `input_changed` when the connection was
    changed while this one was being tested. Nothing was saved. Read it again first.
  - A refresh of an Overture table to `latest` answers 409 `not_refreshable` when the newest
    release known here is older than the table's. Its data is unchanged. Try later, or name
    a release.
  - A connection URL with an unknown `sslmode`, or with two that contradict each other,
    answers 400 `invalid_request` in whatever letters it is written.
  - The deletion of an account that stopped answers `needs-retry` at once. It could say
    `pending` until the next restart. The same deletion is finished with its own `id`.
- Nothing in the form of the database or of the datasets changes with this version.
- In a result on the **SQL** page, in a dataset's preview there and in the **Data** tab of a
  workflow, numbers stand on the right under their heading: plain digits without commas, and
  the same number of decimals in a column, six at most. A click still shows the whole value.
  A result without rows keeps its headings.
- **Save as dataset** on the **SQL** page proposes a free name after the table that the query
  reads, such as `roads_result`, where it proposed `query_result` each time. It says who will
  see the new dataset, and names the one that already has the name.
- The bar under the editor of the **SQL** page is one row at every width, with **Run query** at
  its right end. There is one **Clear**, and an undo brings the text back.
- **History** on the **SQL** page says why a query failed, such as "Failed: no such table",
  where it showed the error's code.
- Names in **Sources** on the **SQL** page are never cut: a long one goes on in the next line.
  Those of tables without geometry are no longer grey.
- The lines in the **Snippets** and **Download** menus are plainer, and each snippet has the
  icon of the tool that does the same.
- The tools that match two datasets ask in plain words: **Match this column**, **With this
  column** and **Bring over** in Join by key, **Match when** in Spatial join, with choices
  such as "They touch or overlap" and "It is inside the other", and the same words in Filter
  by location. What is missing, what changed and what a step does say it so too, on the map
  and in a workflow. The API keeps its names; its list of tools answers the shown one beside
  each (`label`, `optionLabels`), and a step's `summary` reads "districts with count from
  racks inside them".
- The kinds of a table's columns are plain words, in grey: **Text**, **Whole number**,
  **Decimal**, **Date and time**, "Geometry (WGS 84)" and so on, where the database's words
  stood in green. Pointing at one shows the database's word. So it is in **Data preview**, in
  the columns to match at an import, in **Set geometry** and in a workflow. SQL and the lists
  of a PostGIS database keep the database's words.
- The foot of the map says **Bounds** and **Copy bounds**, and choosing an area to import says
  **Box**, where both said BBox. **From URL** in **Add data** says in plain words that a copy
  is kept, and who sets up the access to a private bucket.
- Where a service is missing, **Geocode addresses**, **Isochrone / travel-time area** and the
  place search say "Not set up on this server. An admin can set “Address finder”." (or
  “Travel time”), by the name it has in **Settings**, where they asked for an endpoint. The
  codes `geocoder_unconfigured` and `isochrone_unconfigured` stay.
- A layer's labels say "Showing up to 12 of 40 labels. Labels that would overlap are hidden.",
  and a very large layer that it "is too large to choose how many labels are shown."
- A sign-in link that does not work says so as soon as it is opened: "This sign-in link
  doesn’t work", whom to ask for a new one, and **Go to sign in**. It asked for a new
  password first and refused it then. A newer link pasted into the same tab is taken
  without a reload.
- The lines under a table's name say in plain words where it comes from, such as "Made by
  Buffer from stops", and how it stands: "Up to date", or "Out of date: stops changed". The
  time stands once, in the chip "updated 35 min ago", which shows the exact time on a tap
  too. **Re-run** says that it runs, and why it did not start.
- The page of your own table from Overture Maps says when a newer release is out, with
  **Update to it**, or that this is the latest one. It offered **Update to latest release**
  at all times.
- **WGS 84 assumed** stands once on a table's page, in its chip, with a warning sign. The
  line below the name and the map no longer repeat it, and the map no longer says
  "EPSG:4326". Below the **Data** list it is called the same.
- A table's source has one word and one colour everywhere: Upload, Overture, OpenStreetMap,
  PostGIS, URL, Result, Drawn and Template. The filter on **Data** named them otherwise than
  the chips did, and several colours were hard to tell apart, more so in the dark.
- The page of a table that belongs to somebody else says who can change or delete it.
- **Export** says what each file is for, the same way on a table and on a layer of a map:
  GeoJSON opens in QGIS and most web maps, CSV is for spreadsheets. A table without geometry
  no longer promises geometry in its CSV.
- Where a reader has a mouse, the card of a published map in that form has a thin scroll bar
  while it holds more than it shows.
- A published map has one way to go dark: the basemaps. Its cards take the tone of the
  basemap a reader picks, so **Dark** is all dark, and **Light** and **Streets** are light.
  The button with the sun or the moon is gone, and so is **Light / dark** under **Readers
  can** in the Publish panel. A map opens as before, in the mode its author chose. Where the
  author has taken the basemap picker away, readers keep that mode.
- While a table is refreshed, its page says so and keeps showing it. A refresh that failed
  says whether your data is unchanged and what to do next, such as opening the database
  connection that failed, also after you went elsewhere in the app and came back. An answer
  that got lost is no longer shown as nothing. A connection's page speaks the same way.
- A table without geometry offers **Set geometry** once: beside the two columns that look
  like coordinates, or at the top of its page. The page opens on **Data preview**, and on
  the map as soon as the geometry is there.
- **Settings** › **Appearance** has a last card, **Extras**, for ways of working that start
  off. Each has a picture of its screen without it and with it. The first is **Short layer
  settings**. With it on, a layer's settings show only the types that fit the
  layer and say why the others are missing, and the sections you rarely change start closed
  and say what is set, such as "Single color, 1.2". It is kept with your account and reaches
  a map open in the same browser at once. In the API it is `look.layerPanel`, `full` or
  `short`.
- The second one in **Extras** is **Small maps on data cards**, off at first: a table's
  card on the **Data** page then shows where its data lies, its own shapes on a light or a
  dark map, with the name first and the number of rows in small under it. The server makes a
  map when somebody has the card on the screen, after the pictures of maps and image
  exports. In the API it is `look.dataCards`, `drawing` or `map`, and the picture is
  `GET /api/tables/{name}/picture`.
- A filter on a list of values says how many it keeps, such as "Keeps 11 of 12 values", and
  a closed **Filters** section says how many filters are in it, as in "Filters · 1".
- The Publish panel says whose eyes a map's fields are for: **Fields readers can see**, and
  **Fields readers will see** before it is published. It said "Shared fields".
- In **Export image**, each row of XS, S, M and L has its name before it, such as
  **Legend size**.
- A layer made from a table gets a readable name: `collision_hotspots` becomes "Collision
  hotspots". So it is in **Add layer**, after an import, in **Add to a map** and in the name
  of a tool's result. A name you type stays, and the API takes the name it is given.
- The legend writes a column's name as words where nobody typed one: `depth_class` reads
  "Depth class". So do published maps and exported images. Two columns that would read the
  same keep their own names, a name you type stays, and with several of them in one layer
  it is no longer shown in capitals.
- The legend of hex bins and grids says what a cell counts, such as "Count" or "Sum of
  population". It said "value".
- The timeline has its column's name in words too, such as "Collisions · Occurred at".
- Pop-ups and tooltips have the names of columns in words, and say of a cell or a cluster
  what is counted: "Count", "Average of price".
- A new widget gets its title in words, such as "Sum of population" or "By borough". A
  widget you have keeps its title. The page of a template writes column names so as well.
- In **Add layer** › **SQL query** and in **Edit source**, the button is off once
  **Run preview** has shown that the query cannot be a layer. Beside it stands "No geometry
  column" or "Fix the query first", until the text changes.
- **Edit source** shows the layer's data as soon as it opens: its query runs once by
  itself. **Run preview** can start anew while a query runs, and closing the window stops
  the query on the server.
- **Add layer** › **Tables** without a table to offer says why, and what to do next: upload
  a file when there are none at all, or show all tables when the picked project has none.
- While a layer is open in the map builder, its row stays at the top of the panel as its
  settings are scrolled, so its name, its eye and its menu are at hand and a click on it
  closes the layer. The row stays in view when the layer closes.
- A layer that is still being read says "Loading…" in its row, where three dots stood.
- A widget's row has the eye of a layer's row and a menu with **Widget options** and
  **Delete widget**, as its card on the map has, in place of the bin. For a note the words
  are **Note options** and **Delete note**, on its card too.
- The kinds of widgets are called **Number**, **Categories**, **Histogram** and **Note**
  wherever you read them. The API keeps `formula` and `category`.
- On a card and in the **Data** list, your own work in a project you’re not in says who
  still sees it there, and that the folder button takes it out.
- The list view of **Maps** has a **Project** column, and its times line up under their
  heading. In a narrow window, and on a phone, it shows what fits beside the names.
- Deleting a map that is published, or that other people see, asks first and says who
  loses it and that its link stops working. A draft nobody else sees still goes on the
  second click.
- **Publish map** on a card and in a row of **Maps** has a globe for its sign.
- A map without a picture says "No preview" on its card, where a compass stood that
  looked like a picture of something.
- In the project filter a project shared with you names its owner beside its name, such
  as "Kiezblocks by Ilse", and the number stands alone.
- The **Share** dialog says what the picked role allows, and that the people are loading.
  A change that did not go through says first what did not happen, such as "Ilse Brandt
  wasn’t added.", then why.
- Handing a project over has one name, **Make owner…**, in the new owner's role menu. It
  says what they can do then, and that only they can make you the owner again.
- A project whose owner's account is deactivated says that it is read-only for now, and
  what you can still do in it. Its empty lists give the same reason and offer nothing to
  add.
- An empty project says who fills it, for whoever cannot add to it.
- The question before a shared project is deleted names who loses access to it. On
  **Projects**, the second press says how many people do.
- The **Projects** page and its **New project** dialog say what a project is for.
- On a project's page a card's name has its line to itself, and who changed the item and
  when stands under it. A workflow that never ran says so once.
- The faces beside "Shared with" on a project's page no longer overlap.
- The question before you leave a project names which of your own maps and workflows lose
  data by it. A leaving that failed says so in the dialog, and only when that is certain.
- After you left a project, the note on **Projects** stands above the list and says where
  you still find your own work from it. The notes about projects can be dismissed.
- The button on a project's page that opens the picker is named **Add items**.
- When somebody saved a map before you, the map names them and what of yours is not saved.
  Each such setting, layer and tab is marked **unsaved**, and before a reload the map lists
  your changes one by one, with your texts to copy.
- A save on a map that failed keeps your change on the page, marked **unsaved**. A card over
  the map says why it failed, and **Try again** sends what is still unsaved of that map or
  layer once more, on top of what you saved since. **Dismiss** takes it back. It was a note
  at the foot of a panel, and the change was gone.
- **Saving…** is quiet grey. Amber is left for what is not saved.
- Whoever may only view a map reads **View only** on it, with **Make a copy**. While its
  owner's account is deactivated, the map says that, and who can turn the account back on.
- A layer whose dataset is not shared with you is no longer shown as an error. The panel,
  the legend and the reader's page say that it is not available to you, and whom to ask.
- When a save on a workflow is refused, the canvas names who saved the newer version and
  what of yours is not saved, and before a reload it lists each change, with your text to
  copy. A save, a new name or a run that failed says so in a card beside the canvas's
  buttons and can be tried again there.
- A workflow you cannot change offers **Make a copy**. While its owner's account is
  deactivated it says so, and who can turn the account back on.
- How a run goes stands left of the undo button, so no button moves while it runs, and
  **Run all** is off until there is a step to run.
- A run on someone else's workflow says before it starts that the results are your own
  copies, and names them. The panel of a node says whose result it shows.
- A node's panel has three parts, **Inputs**, **Parameters** and **Output**, and its run
  buttons stay in view at its foot. Whoever cannot change a workflow reads its settings as
  text instead of a locked form.
- A node you click on the canvas glides out from under its panel, and back when you close
  the panel. The names on the canvas are never drawn smaller than 11 px, and the hint of a
  tile is shown whole.
- **Sources** has three groups: **Your tables**, **Your tool outputs** and **Shared with
  you**. Other people's copies of this workflow's results are no longer in the list.
- While a run goes, each step in it says **Running** or **Waiting** on its tile. A step
  whose result is not shared with you says **Not available to you**.
- The question before a workflow is deleted says how many datasets stay.
- A change you may not make says who can make it: "Only Lena can publish this map.", "You
  are a Viewer here, so you can look but not change.", or that nobody can while the
  owner's account is deactivated. The API, the assistant and connected tools say the same.
- The hints on **Undo** and **Redo** over a map are sentences, such as "Undo Jonas’s
  change to Collisions". While a button is off, its hint says why first.
- On a map that belongs to somebody else, the builder's publish button says **Draft** or
  **Published** and its panel says who can publish the map or change how it is published.
  It offers nothing you may not do, and **Show widgets on published view** is grayed out.
- Where the plain names in a map's SQL are somebody else's, the line over the list of
  tables says whose, and what the names of your own datasets start with.
- The bar over an open map gives the map's name its room: the workspace's name, **Maps**
  and **Preview** are gone from it, and **Undo** and **Redo** share one card. On a narrow
  window the project's name is cut first, then the search, and the map's name last. The
  published page opens from the panel under **Published**.
- While a map opens, its place says so. When it does not open, it says **This map didn’t
  open** with what happened, **Try again** and the server's own words, and **Map not
  found** when it is gone or no longer shared with you.
- When a page breaks, the bar and the rail stay, and a card says what stopped working,
  whether your last change may not be saved, and offers **Reload** and a way back. A
  published map says **This map stopped working** and nothing technical. Before,
  the whole window was empty but for one line.
- The sign of **Tools** is a wrench. It looked like a second search field.
- On a map without a layer, **Add layer** is the green button and **Publish** a plain one.
- **Add to a project** and **Move to another project** say who is in each project, and
  under the list who will see what you put in and who will no longer see it. They counted
  the maps, workflows and datasets of a project.
- Under a dataset that a map draws and that does not go along, the same dialog says that
  only people who can already open it will see its layer. A ticked workflow says which
  project it leaves.
- A project whose owner's account is deactivated can no longer be picked there.
- The last button of the dialog reads **Move to** and the project's name when a map or
  workflow is in a project already. It read **Add 4 items to**.
- The window that puts work into a project says that it lists only your own, and an empty
  tab says that other people add their own.
- An empty project lists recent work of yours that you can add. It also listed other
  people's, which you cannot.
- A project you are not in is called that wherever your work is still in one: "a project
  you’re not in".
- The export of a project says whose each dataset is and whether a workflow or a tool made
  it, and lists every file by the name it has in the zip.
- The connection form marks everything that is missing at once, each at its own field, and
  takes you to the first.
- The connection form is the same in **Add data**, on **Connections** and when you change a
  connection: its fields stand in two rows where there is room.
- A connection URL that Dezfil refuses keeps the connection form from being sent: the
  press leads to the URL and says why, until it is corrected or taken out. The fields an
  earlier URL filled in were sent before.
- A connection URL that says nothing about SSL leaves the form's two SSL switches as you
  have them. It set them back to how the connection was saved.
- In a connection URL, `sslmode` in capitals is refused where it contradicts another mode or
  is one Dezfil does not know. It was passed over. It never turns a check off.
- The area in **Overture Maps** and **OpenStreetMap** starts around your data, the
  project's where you opened the window in one, or in what a map shows, never larger than
  one import may cover. A map that shows too much for one import starts around your data
  too. Without data the map stays where it is and asks you to zoom in. The
  line under **Query Area** says how much is chosen of how much, and what is too big is
  said there, before anything is asked. An OpenStreetMap query that names its own area is
  no longer held to the map's, and can be written without choosing one there.
- **OpenStreetMap** says what its tables will be called before you import: **Table names
  start with**, and under it the names as they would be now. With a query of your own too,
  where the field can now be used.
- **Run Query** in **Overture Maps** and **OpenStreetMap** reads **Preview on map**, and
  "Loading preview…" while it runs. **Run query** on the **SQL** page stays.
- On a phone, **Add data** and **Add layer** show the sources in a row over the form, and
  the map of an import over its fields.
- **Set geometry** and **Column matching** suggest the projection when a pair of columns
  holds numbers that are not degrees: the one that puts the rows next to your other data.
  When none does, or several do, the field is empty and asks for it, and nothing can be
  applied before. A preview through the API carries the suggestion too
  (`projectionSuggestion`).
- With a projection suggested or chosen, **Set geometry** shows the map by itself, once.
- The column fields in both show the whole name of a column. Its type stands in the open
  list.
- **Column matching** says why it asks. Its buttons read **Keep without geometry** and
  **Set geometry**; they were **Cancel** and **Confirm**.
- Projects, Maps, Workflows, Data, Connections, Templates, Users, Settings and the API
  reference say their name once, as the title in the page. The bar at the top no longer
  repeats it. On the page of one thing, such as a dataset or a project, it still leads back
  to the list.
- The side menu tells a screen reader which page is open.
- Pointing at an entry of the side menu, or at a tab in the column of Settings, no longer
  looks like choosing it: the entry under the pointer is grey, the open one keeps its colour.
- What only describes a thing is grey: the workspace's name in the bar, what a table is made
  of, such as **Points**, on cards, on its page and in **Add layer**, and **Up to date** on a
  workflow, which has a tick. The interface's color is left for what you can press, where
  you are and what is running or live.
- The shapes of your data have a color of their own, the teal that is the first of
  Dezfil's colors for data, by day and by night: on a table's page, in SQL, in a workflow,
  in **Set geometry** and on the cards. They had the interface's color, and changed with
  the one you picked in **Appearance**. **Small maps on data cards** are drawn again, each
  when its card is on the screen.
- **Settings** › **API & MCP** connects an AI client in three steps: make a token, add Dezfil
  to your client, check that the server answers. Each command or configuration has **Copy** in
  its own box, also the second one of Codex. A check that failed says whether your browser
  could not reach the server, or the server answered with an error or not in time.
- The **API reference** page starts with two sentences and a table of who may do what, in
  place of a long paragraph, which stays in the API description. It lists the calls for
  PostGIS connections and for the extent of a published layer too, which were missing.
- When you put things into a project, a dataset or a workflow of somebody else says whose it
  is and that only they can add it. It said "not yours to add", and for a workflow not
  whose. An empty list in a project tells a Viewer that Editors can add to it.
- The window for deleting an account says how many people lose access to shared work and
  whether you are one of them, and how to keep the person’s work instead.
- An invitation nobody used is deleted as one: **Delete invitation** says that the sign-in
  link stops working and that nothing else is lost.
- On **Users**, a person being deleted stands in a group of their own, **Being deleted**, and
  a line above the list says that it runs and that you can leave the page. It says when the
  deletion is done, also when another admin finished it, and how many running jobs it still
  waits for.
- A deletion that stopped is said in red above the list, with **Finish deleting**. It stood
  behind a line you had to open.
- **Users** says in a sentence what you did, such as "Jonas Weber is now an admin.", with
  **Undo** after deactivating somebody and after making or unmaking an admin.
- After **Create account** the new person is in view and **Copy link** has the focus.
- The panel with a new sign-in link has **Copy link** as its main button, says to give the
  link to the person yourself, and when it expires.
- **Invite** says that Dezfil sends no email, and **Admin** says what an admin can do and
  what stays private.
- A published map says in plain words which layer is missing and why, in a card under its
  name: "Racks isn’t shown. Its data may have been changed or removed." **Try again** is
  there only where it can help, and says that it is at work. While the page asks a busy
  server again by itself it says "Loading layers…", and calls the layer missing only when
  those tries are over. What readers see no longer holds the server’s own words, such as the
  name of a setting.
- A widget on a published map that cannot be shown keeps its title and says why in the same
  words, and so does the line about a selection that could not be applied. A selection that
  no longer fits the map says to clear it.
- A published map that did not load says what happened, as your lists do, and has **Try
  again**. It was one line on an empty page. **Preview** does the same, asks you to sign in
  again when your sign-in has ended, and is built anew by **Try again** when it broke. When
  public access is paused while a map is open, its page reads **Map unavailable** the next
  time it asks for the map.
- The page of a dead link says what to do next: ask whoever sent it to you for a new link.

### Fixed

- The **SQL** page says that a query runs where the result will be, when nothing else stands
  there. The place stayed as it was, or showed the last error in pale.
- The list of suggested words closes when a query runs from the keyboard, where it stayed over
  the result. "1 rows" reads "1 row".
- Updating an Overture dataset to the latest release no longer moves it back to an older
  one while Overture cannot be reached. The last list of releases that was read stays in
  use, and a "latest" that is older than what the dataset has is refused, on the page, in
  the API and for connected tools.
- The assistant's model menu says that more effort is slower and costs more. The first
  choice there reads **Model’s own setting**, where it read **Default**.
- What you said No to in the assistant, and what was dropped because you went on or
  stopped, has a grey cross. Red is left for what was refused or may have failed.
- A reply of the assistant that you stopped says so in a grey line under it, and keeps
  it. So does one that was interrupted, by leaving the page for example. A red box is
  left for what broke: the pane says that the assistant couldn’t answer, with what the
  provider said under **Technical detail**.
- **Try again** under such a reply asks the same question once more, in its place and
  about the same layer, SQL text or workflow node. It is not there when the reply had
  already changed something.
- Inside a tool, **Tools** has an arrow before it that says it is the way back. The
  **Assistant** has the underlined title of **Tools** and **Layers**, on every page.
- While a tool runs, its button names it, such as "Running Buffer…", with a ring you can
  see, and a screen reader says so once.
- A tool that failed for no reason you can act on says which tool it was, that your
  settings are kept, and has the server's words under **Technical detail**. When the
  connection is lost while it runs, the form asks on for a minute, then says to look in
  **Data** before you run it again. When the dataset was made and its layer was not, the
  drawer names the dataset.
- The warning about an input without a coordinate system says what may be off:
  measurements when the tool measures a distance or an area, positions when it works on
  the shapes in another way, such as **Centroid** or **Intersect / clip**, which said
  nothing before. It names the datasets, and it is one sentence in the tools, in workflows
  and in the API.
- The API's check before a run also answers **shapeCount**, the rows that have a shape,
  **shapeType**, what those shapes are, and **counts**, whether the numbers were counted or
  are the most there can be.
- The check before **Run** says in one sentence what the tool makes, such as "Makes
  4,812 polygons", "Makes a table with 12 rows" or "Makes no shapes", and names the rows
  that have no shape. A step of a workflow says it with the same words. The warning about
  an assumed coordinate system stands beside it in amber, and again on the result.
- The pop-up of a map says which place it is about: its title is what the layer’s labels
  show, or else the first text among its fields that is no id or code, and the layer’s name
  stands over it. A title is never cut, and a value that is cut can be read whole by
  pointing at it.
- While a pop-up is open, a dark line with a light edge runs around its place, over every
  layer: around an area and its holes, on both sides of a line, as a ring around a point.
  It is there in layers drawn from tiles too; a layer whose tiles were made before this
  version marks the part of the place that was clicked, until its tiles are made again.
- Whole numbers of five digits and more have commas in the pop-up and in the hint under
  the pointer, such as 385,748. A field that names something, such as an id, a code, a
  postcode or a year, keeps its digits.
- An open pop-up stays with its place when the layer’s data is new, and shows the new
  values. It closes when that shape is no longer at that spot, and when you hide its
  layer.
- A pop-up with more than the map has room for scrolls inside, by finger and by keyboard.
- A click on the preview of an image export opens no pop-up.
- While you draw on a map, one bar at the top holds the tools, what the picked tool does
  and **Done**, which ends drawing. A line with two points or more, or a polygon with
  three or more, is finished by it first. The words stood at the bottom of the map, and
  nothing named the way out while a tool was picked.
- What a map says of its saves stands under that bar. It was squeezed in beside the tools.
- A deletion of an account that stopped says so (`needs-retry`) wherever it is asked for,
  also when the volume took no writes any more. It answered `pending` then until the next
  restart, though nobody carried it on.
- A deletion that the server could not take on, for want of disk space for example, no longer
  counts as one that began. It blocked the person until the next restart: they could not be
  reactivated, and it could not be finished either.
- **Create account** can be reached without scrolling sideways on a phone.
- When you are no longer an admin, **Users** takes the names and emails off the page and
  says that only admins can see it.
- A name typed in the legend for the size of clusters, the height of hex bins and grids or
  the two ends of a line stays when something else about the layer changes. It went at any
  change of the layer. One typed for what a cell counts goes once the cells count
  something else.
- The API says that a name in the legend can be typed for the height too (`legendAttrs`).
- When the connection breaks over **Publish map**, the Publish panel looks up whether the
  map is public and says so. While it is not known, the panel says that and asks again.
  Before, it said nothing.
- A field ticked or cleared under **Fields readers can see** that could not be saved says so
  under its tick. When the server did not answer, nothing said it. When it refused, the
  reason stood at the top of the list.
- A query with the kind of a shape (`ST_GeometryType`) before the shape itself can be a
  layer and be exported. A result with only the kind, or with a list of shapes, is no
  longer offered as a layer or as GeoJSON.
- A layer's filters follow its data. After its query was changed, or a shape was drawn into
  it, they kept offering the old values and ranges until the layer was closed and opened.
- When the server breaks over a change in the **Share** dialog, or its answer gets lost,
  the dialog looks up what is stored before it says how the change went.
- Of several people added at once, the ones that could not be added stay in the field.
- **Viewer** and **Editor** in the **Share** dialog keep their height when the picked
  people need a second line.
- After a refused save on a map, a second change to the same layer put your earlier unsaved
  change back. Both now stay on the page.
- A save the server broke over is looked up before the page says that it failed. If it was
  stored after all, your change stays.
- A run whose start got no answer is no longer offered again: the page looks whether it
  is going, and otherwise says that it may be.
- "Couldn't cancel the run" stays until you act on it. The next look at the run took it
  away after a second.
- A change to a PostGIS connection that is still being tested when another one is saved is
  refused, and says so. It put back what it had read before, the certificate check too.
- A password or a database's connection URL that the assistant uses reads "given, not
  shown" in its list of actions and in the API's record of the run. The value stood there.
- A PostGIS database that fails after Dezfil connected to it answers `connection_failed`.
  It answered `internal`, and the server's log kept the engine's own words, which can hold
  the connection's password.
- A question whose reply the server no longer knows stays in the assistant's conversation.
  The next message took its place.
- When an answer on a card of the assistant is refused, the card that comes back says why.
- The green color a place has under the pointer goes when the pointer leaves the map. The
  last place stayed green. The place an open pop-up is about keeps its own color.
- The notice that a drawing is saved counts the shapes that were still being saved when
  you ended it, and waits for them. It left them out, or did not come at all.
- With the map in full screen the draw tools stand under the header, in the middle of the
  free map. They stood at its height, where its cards could cover them.
- The map's own buttons, such as **Zoom in**, work while a draw tool is picked. A click on
  one of them put a point on the map behind it.
- The pages of a project and of a dataset fit on a phone. A long name breaks into lines
  instead of being cut, after "_", "-" or "." where it can, and the buttons stand in one
  row under it. **Export project** is in the **⋯** menu there.
- Every tab of **Settings** fits on a phone. Where a card is too narrow for a label and its
  field side by side, also beside an open side menu, the field stands under its label. The
  name of a server variable breaks at its underscores instead of standing out of the card.

## [0.12.0]

### Changed

- Compatibility: SQL runs in DuckDB 2.0.1, of the line DuckDB supports for the long
  term; it was 1.5.6. Nothing stored is changed, and Dezfil 0.11.1 reads the datasets
  this version writes. Some SQL gives another answer than it did:
  - `name ~ 'b'` is true where a part of the text matches, and no longer only
    where all of it does. For the old answer write
    `regexp_full_match(name, 'b')`, and `NOT` before it in place of `!~`.
  - `2 * 3!` is 12, as `!` now goes before the operators around it.
  - `x'41'` is one byte and `b'01'` two bits. Both were text.
  - `round` and `round_even` of a `DOUBLE` go by the number as it is stored. 2.05 is stored
    a hair lower, so `round(2.05::DOUBLE, 1)` is 2.0; it was 2.1. For the old answer
    round a decimal, as in `round(x::DECIMAL(18, 6), 1)`.
  - `levenshtein` and `jaccard` count a letter such as `Ä` as one; it was two.
  - `approx_count_distinct` still estimates, and gives another estimate.
  - A text that begins with a byte order mark (U+FEFF) keeps it.
- Compatibility: values whose parts have no names, as `row(1, 2)` and `list_zip` make
  them, come as a list, such as `[1, 2]`, in the answers of queries and in the
  properties of a map's features. They came as an object that had lost all values but
  the last.
- Compatibility: SQL with more than 12 functions such as `lambda x: …` written inside
  one another is refused with `sql_rejected`. Move the inner ones into a `WITH` clause.
  A `VARIANT` nested more than 1,000 levels deep is refused with `sql_error`; select the
  part you need.
- Compatibility: the image brings the engine's extensions for DuckDB 2.0.1. If you run
  Dezfil without the image and without a way to the internet, or name a folder of your
  own in `DUCKDB_EXTENSION_DIR`, install them for 2.0.1 before you update.
- Functions in SQL written `x -> x + 1` still work. DuckDB means to take that form out in
  2.1, so write new ones `lambda x: x + 1`.
- Shapefiles, GeoPackages, KML and GeoJSON are read by GDAL 3.12, which was 3.8.
- What the assistant asks you to confirm waits on the map where you asked for it, and
  is there again by itself after you leave, after a reload and in another browser where
  you are signed in. It is gone once the server restarts. On other maps, on the SQL page
  and on a workflow the assistant is free meanwhile. A green dot on the **Assistant**
  button says that an action waits on this map.
- The button that agrees says what it does, such as **Publish map** or **Delete
  layer**. The question names a map, project, workflow or layer without its id where the
  name alone says which one is meant. If such a name changed before you agreed, nothing
  runs, and the answer is `assistant_target_renamed`.
- When you have as many requests open as fit, the message lists the actions that wait
  for you, each with a **Cancel** and, where it was asked on a map, a way there.
- `GET /api/assistant/pending`, and a run that waits, say on which map an action was
  asked, if on any, and with which message. The confirmation words of an operation
  carry `button`, over the API, in its description and in the tool listing.
- Every form has one look. A field you can type in looks different from one you cannot,
  in both themes; before, many fields that take typing looked switched off. The name of
  a field stands above it in plain letters, every dropdown has the same arrow, and a
  focused field or search shows one ring.
- When a name or a setting is refused, the reason stands right under its field, with a
  sign, and the cursor is back in the field after a press. It goes as soon as you change
  the field. A download that failed or a lost connection no longer reads as a wrong name.
- A step that is added to a workflow lands in the column after the datasets it reads,
  in the next free row, and no longer to the right of everything. One that you drop
  stays where you dropped it, and so do the tiles already on the canvas.
- All menus look the same: one panel, one kind of row, green under the pointer or the
  key, and Delete last, in red, after a line. **Snippets** and **Download** on the SQL
  page answer the arrow keys, Home, End and Escape like every other menu.
- A list with nothing to show says why in one place and one way, on Maps, Data,
  Workflows, Projects, Connections, Users and Templates: it is loading, it is empty, it
  did not load, or nothing matches. Where a button helps, it stands under it. When a
  list did not load, the page says so if the server is busy, slow or out of reach.
- What a search leaves of a list, such as "2 of 14 shown", stands beside **Sort**, and
  the bar no longer moves when it appears.
- Dates are written one way, whatever language the browser speaks: "28 Dec 2026" and
  "28 Dec 2026, 16:49", in your own time zone. Where a list says when something
  happened, the last days read "2 h ago" or "3 d ago", and from a week on you see the
  day. The run history on the SQL page and a map's timeline, which goes by UTC, write
  their dates this way too.
- Maps, workflows and projects say when they were **changed**, in their columns, in
  **Sort** and in a project's facts. Datasets still say **updated**.
- **WGS 84 assumed** is written with its space.
- The status on a map or a workflow, such as "Saved" or "View only", is no longer in
  capitals, and **Users** marks your own row with the tag Share uses.
- Before a workflow runs again, the list says which nodes are up to date, the word their
  tiles use.
- A busy sign-in and a first account that could not be made say what happened and what
  to do.

### Fixed

- A card of the assistant can be answered after the layer that was selected when it
  came up is gone. Both of its buttons did nothing then.
- The cursor stays in the field you were writing in when you come back to the window
  or the tab.
- When the server does not answer, the assistant says so. It showed the browser's own
  words for that, such as "Failed to fetch".
- A line on a workflow's canvas goes around the tiles that stand in its way, where there
  is a way. It ran behind them, so that a dataset could look linked to a step it only
  passed.
- A run that ends while you drag a tile no longer splits the drag's Undo in two.
- Holding Enter on **Delete** in a menu no longer confirms the deletion too. In the
  Data page's list, Enter on a file format of the **Export** menu brings the file and no
  longer opens the dataset behind it.
- The project filter keeps the project you picked, and its other projects, while the
  list loads or when it did not load. Before, it said **All projects** there.

## [0.11.1]

### Security

- **Update if several accounts share your instance.** Everyone with an account there
  could read datasets that nobody shared with them, with all their rows, and could
  write files into the folder that holds the datasets, possibly over a dataset. They
  could also read where Dezfil keeps its files, and settings of the query engine that
  are meant to stay hidden. All of that is refused now. It took an account: whoever
  only looks at a published map could do none of it. An instance with one account is
  not concerned. All versions before this one are affected.

### Changed

- Compatibility: The assistant speaks to Anthropic in API version `2026-10-21`. A
  gateway that lets through only the versions it knows has to know this one. The key
  still arrives in `X-Api-Key`, with `ANTHROPIC_AUTH_TOKEN` beside it where that is
  set.
- Compatibility: In SQL, a table's name can no longer hold a slash or a backslash. A
  catalogue of the engine, such as `duckdb_views()`, is read on its own by
  `query_table`, takes no `NATURAL JOIN`, and its columns go by its name or its alias,
  without a schema such as `main.` or `information_schema.` before them.

### Fixed

- A published map with more widget cards than fit ends them above the credit line and
  scrolls them there. The last card ran behind it.
- SQL that transforms coordinates, names a table by a text or reads another person's
  dataset takes numbers such as `1e6`, which made it fail, and keeps a `CROSS JOIN` in
  its place among other joins. It moved before, so such SQL failed or could return
  other rows.

## [0.11.0]

### Changed

- Different published maps that are opened in the same moment take far less
  memory from each other: a few are drawn at a time, and the others wait their
  turn. A map whose turn does not come within 20 seconds answers 503
  `published_maps_busy` with `Retry-After`, and its page goes on loading and asks
  again by itself. What an owner does in the builder does not wait in that line.
  Two to four are drawn at a time, which follows from `DEZFIL_QUERY_MEMORY_MB` and
  `DEZFIL_RENDER_CAP_BYTES`.
- The server begins no new picture for a map card while published maps are drawn or
  wait their turn, but for one every five minutes where that goes on without a break.

### Fixed

- The server gives back the memory of a published map 30 seconds after it was
  drawn, or after what `DEZFIL_PUBLISH_FRESHNESS_S` says. It kept the last answer
  of every map until that map was read again. All that it keeps together takes a
  quarter of `DEZFIL_QUERY_MEMORY_MB`, and the oldest go first.

## [0.10.0]

### Changed

- Compatibility: Dezfil no longer starts on data that a newer version updated. It
  ends with an error and leaves the database as it is, and the log's last line
  says what to do: start the newer version again, or restore the backup from
  before the upgrade. [Upgrade](docs/self-host/upgrade.md#go-back-to-the-old-version)
  shows how to go back.
- A published map serves many readers at once. Those who open it in the same
  moment share one drawing of the map, and one count of its widgets' numbers.
  Each had one of their own, which could leave some of a crowd with a layer
  missing, and the map's owner waiting. Unpublishing or changing the map takes
  effect for every reader at once, also for those who wait for their answer. New
  data shows within `DEZFIL_PUBLISH_FRESHNESS_S`, 30 seconds unless you set it,
  and a reader who was waiting as it arrived may still get the data from before.

### Fixed

- A PostGIS connection takes a new password when the instance's encryption key
  cannot read the saved one, as after a restore with another key. It stays the
  same connection, so its snapshots refresh again. Until now it had to be deleted
  and added again, and its snapshots could no longer refresh.
- A layer of a published map that was refused memory while other queries ran is
  asked for once more after them, and so are the widgets' numbers. If others were
  in its way again, the map without the layer is kept for three seconds only, and
  the page reads the map again by itself, three times within half a minute. It
  was kept for 30 seconds, and whoever pressed **Retry** was sent it again.

## [0.9.0]

### Added

- A cache of your own in front of Dezfil can serve published maps:
  [Reverse proxy and HTTPS](docs/self-host/reverse-proxy.md#serve-published-maps-from-a-cache)
  says which answers it may keep and how it asks whether they still hold. For it,
  `GET /api/published/{token}/widget-values` reads the numbers a map's widgets open
  with, under an `ETag` as the map itself has, and answers 304 to who names it. A
  map whose query reads the clock or draws random rows says that its numbers must
  not be kept, also when only a widget on a hidden layer shows them.
- The notice after an import says what the dataset lacks of its file: rows
  without a geometry, empty shapes, shapes outside the world, dates that cannot
  be read, and a shift grid that was not applied. It names the objects of a
  TopoJSON behind the first, which are not imported, and counts a KML's
  placemarks without a shape and says that its ExtendedData is not read. The
  import's answer carries all of it as `skipped`, now for GeoParquet, GeoJSON
  and CSV too, where there is something to say.
- Publishing names the datasets the map reads: in the **Publish** panel, and on
  **Maps**, where a card's **Publish map** now asks first. A map that you copied
  or took over can hold a layer that reads one of your datasets.
- **Sign out** can end at your sign-in service too. An instance that signs
  people in through a service of yours takes its sign-out address in
  `DEZFIL_EXTERNAL_SIGN_OUT_URL`: once the session here is over, the browser goes
  on to that address, so the next person at a shared computer has to sign in.
  [Build a sign-in service](docs/self-host/sign-in-service.md) says what the
  service has to answer there. Without the variable **Sign out** is as it was.

### Changed

- The widgets of a published map that you open again or reload have their numbers
  sooner while nothing in the map has changed: Dezfil confirms them without
  counting again.
- A browser that asks whether a published map has changed is always told by the map
  as it is at that moment. For up to 30 seconds after a dataset had new data it could
  be told that nothing had. `DEZFIL_PUBLISH_FRESHNESS_S` still holds for a reader who
  opens the map for the first time.

### Fixed

- A Parquet file whose geometry column names its coordinate system by
  `srid:` or `projjson:`, as the Parquet format has it, or by an ArcGIS code was
  taken for WGS 84 and drawn in the wrong place without a word. It lies in its
  place now, and a system that Dezfil does not know refuses the file. Every
  geometry column of the file is turned to WGS 84, not the first alone, and one
  behind the first that cannot be turned stays as it is, which the import says.
- A GeoJSON or GeoParquet file without a coordinate system whose numbers are
  not longitude and latitude left an empty map. Its dataset reads
  **WGS84 assumed** now, where you choose the projection. A GeoParquet file that
  says its system is unknown reads the same.
- A GeoJSON that names its coordinate system as `epsg.io/25832`, as
  `spatialreference.org/ref/epsg/25832/`, as `EPSG:102100` or in an object of the
  type `code` is read. One that names it by a link is told what to write in its
  place.
- When a file in cloud storage or a PostGIS table cannot be read, the answer says
  why in a sentence, such as that the store has no such file or that the
  geometry column has no coordinate system.
- The words of an error or a warning have enough contrast on a page too, in both
  themes and in every **Color**. They had it only on a panel.
- On a phone, a tap at the left edge or the foot of the button that hides the
  timeline hides it. It went to the date and to the window's handle.
- The browser shows how much of a download is still to come: a layer, a dataset,
  a project and a query's result arrive with their length. GeoJSON and CSV are
  sent uncompressed for it, so they take longer over a slow connection.
- A map without a view of its own, whose large layers are still being prepared,
  is framed to its data once they are there. It stayed on the whole world until it
  was opened again. If you have moved it meanwhile, it stays where you
  put it.
- **Fit to data** in the builder leaves the lowest of the data above the timeline,
  not under it.
- In a low window the map's buttons stand in two or three columns while a
  timeline is open. In one column they covered its **Play** button.
- A large layer narrowed by a time window or a number filter is in the image that
  the server exports, and its map gets a picture on its card. The layer was left
  out, with a sentence in the image, and the card stayed without a picture. A map
  that has none gets one with its next change.

## [0.8.0]

### Changed

- Compatibility: work that runs past its time limit answers with status 422
  instead of 408, and with the same codes as before: `query_timeout`,
  `operation_timeout`, `render_timeout`, `data_processing_timeout`,
  `upload_stalled` and `request_timeout`. A browser takes a 408 to mean that its request never
  arrived, and sends it again by itself. So a query that was stopped at its limit
  ran twice or more before the **SQL** page said why, and in Firefox a network
  error could stand in place of the reason. A script that reads `error.code`
  goes on as it is; one that reads the status 408 needs the new one.

### Fixed

- A tab of the map builder opens at its top. It opened where the last one was
  scrolled to, so **Basemap** could open near its end. The same holds for the
  **Tools** and **Sources** tabs of a workflow.
- On a phone, the button that hides the timeline answers to a finger beside it
  too: its area is 44 pixels each way, as large as the other buttons'.

## [0.7.0]

### Added

- The map builder on a phone, and in any window narrower than 760 pixels. The
  map has the whole screen, and the four tabs stand on one card over it: tap a
  tab, or pull the card's handle, to hide a layer, change its style, the
  basemap, a widget or the legend while the map stays in view. The assistant
  and **Tools** come up in the same card, and **Publish**, **Undo** and
  **Redo** are over the map. Adding a layer, editing its SQL, drawing, search
  and export need a wider window, and so does the view the map opens at: moving
  the map on a phone does not change it. A low window on a computer that is 760
  pixels wide or more keeps the panel beside the map. Before, there was no map
  to see on a phone.
- While published maps are paused with `DEZFIL_PAUSE_PUBLIC_ACCESS`, the app says
  so: **Published maps are paused** in the top bar opens the reason, and a
  published map reads **Paused** on **Home**, on **Maps** and in the builder,
  where its panel says that nobody can open the link for now. Before, they read
  **Published**. `DEZFIL_PAUSE_NOTE`, `DEZFIL_PAUSE_LINK` and
  `DEZFIL_PAUSE_LINK_TEXT` set the sentence and the link that admins read, and
  `GET /api/config` carries both as `publishedPause`.

### Changed

- Publishing a map that is still called **Untitled map** asks for its name, with
  the present one filled in: in the builder's **Publish** panel and on **Maps**.
  Readers see the name on the map and in their browser's tab. Keep it, and the
  map is published as before.
- A published map that you open again or reload is there much sooner while
  nothing in it has changed: a map of tens of thousands of points then sends a
  few hundred bytes where it sent megabytes each time. The reader's browser
  keeps the map and asks the server on every use whether it still holds. A map
  whose content, style or data changed is loaded anew, and one that is no longer
  published is refused. A map with a query that reads the clock or draws random
  rows is loaded whole every time, as before.
- The engine that runs queries has a process of its own. When a query ends the
  engine, pages, sign-in, imports and the health check go on, that query
  answers with a plain sentence (`query_engine_ended`), and the next one starts
  the engine again. Queries that ran beside it are asked again by themselves.
  There is nothing to set up: it is still one container and one command. From
  the first query on, the engine takes about 65 MB of memory of its own.

### Fixed

- A layer whose SQL ends in `ORDER BY` is drawn in that order on published maps
  too: the last row lies on top. Its points came in shuffled blocks there, so
  small ones could hide under large ones.
- A query that does not stop at its time limit is ended two seconds later,
  together with the engine. Until then it holds one of the four places in which
  queries run, and pages, sign-in and imports go on.
- A map that was never given a view, as one made through the API or by the
  assistant, opens on its data every time. For people it is shared with, it
  could stay on the whole world, above all when it was not the first map opened
  in that tab. In the builder, **Fit to data** also reaches the data when
  **Tools** or the assistant opens or closes meanwhile.
- The last rows of the side menu were cut off on a window lower than about 600
  pixels, and with **Icons only** an administrator's **Sign out** below about
  640. The rows now close up, and on a very low window the menu scrolls.
- A world map in a low frame, as on a phone held sideways or in a low embed,
  left out every layer that is too big to be sent whole. Such a layer is drawn
  there now, on published maps, in embeds and in the builder.
- When you send the assistant a message with **Enter**, the keyboard's focus goes
  to **Stop**. It was lost, and the next **Tab** began at the top of the page.

## [0.6.0]

### Added

- The built-in basemaps can come from a map host of your own. Set
  `DEZFIL_BUILT_IN_BASEMAPS_URL` to its address, and **Dark**, **Light** and
  **Streets** load from there: in the builder, on published maps, links
  published before included, in preview maps and in the pictures the server
  draws. An address Dezfil cannot use sends no request to the default host:
  maps then draw their data on a plain background, and **Server settings** says
  so. The page on what leaves the instance shows how to set it up.
- A published map and its embed can lead to whoever runs the server. With
  `DEZFIL_OPERATOR_URL` set to a page of theirs, **Contact and privacy** stands
  after **made with Dezfil** in the lower right corner, on a phone too: the
  place for an imprint, a privacy notice and a way to report a map.
- `DEZFIL_HELP_URL` puts the operator's own **Help** below **Docs** in the side
  menu. With a sign-in service, the side menu also has **Manage account**, the
  way back to the service's own page. Neither is there while nothing names it.

### Changed

- A step of someone else's workflow reads the datasets that you and the
  workflow's owner both reach. To use a dataset of your own there, add it to
  the workflow's project first. The same goes for a copy you make of it.
- A step of a workflow in a project names the datasets it reads: `SHOW TABLES`
  and the other listings of datasets are for the **SQL** page, and for a
  workflow in no project.
- A published map or a workflow is transferred once everything in it reads
  what its present owner reaches. The refusal names the layer or the step.
- In someone else's map or workflow, a query writes a dataset's name out, or
  computes it from something that does not change. One that follows the time or
  a random number is refused when you save it.
- A published map and its embed open at the view you left the map at in the
  builder: the same middle, zoom, turn and tilt. Before, they showed that view
  for a moment and then moved to frame all the data. A phone shows the area
  that your view covers on a wide screen, clear of the name and the card.
  **Fit to data** still frames the data. A map nobody has framed, such as one
  made through the API with no view of its own, opens on its data as before.
- Preview maps, such as a dataset's or a SQL result's, draw on the style
  `DEZFIL_BASEMAP_URL` names where it is set. They drew on the default host's
  Dark or Light whatever the setting said.
- In the API, a built-in style has no address to load while the value of
  `DEZFIL_BUILT_IN_BASEMAPS_URL` cannot be used. `basemapUrl` and
  `basemaps[].url` of the configuration, and `basemapUrl`,
  `basemapForTheme.light` and `basemapForTheme.dark` of a published map, are
  then `null`. With the variable unset, no answer changes.
- A map with a large layer opens faster the second time: your browser keeps the
  layer's drawing and its tiles and asks the server on every use whether they
  still hold. A layer that changed is loaded anew, and one you can no longer
  reach is refused. The copy stays on the device after you sign out, until the
  browser lets it go.

### Fixed

- On a map shared with you as a viewer, and on a template's page, the widget
  cards count the part of the time that you leave the timeline at, as on a
  published map. They stayed at the time its author had chosen. Choosing a
  category there no longer puts the points back to that time either. In the API,
  `POST /api/maps/{id}/widget-values`, the tool `read_widget_values`, takes the
  window as an optional `timeline`.
- The arrow keys bring an end of the map's timeline back to the end of the time.
  As many presses back as forth stopped up to two seconds short of it, so the
  map and its cards left out the last rows.
- The browser tab of a published map and its embed says the map's name, such as
  **Forty years of earthquakes · Dezfil**, and so does the preview of a shared
  link. It said only **Dezfil**.
- After you upload a file on **Home**, the notice that its dataset is ready
  offers **Add to a map**, or **Open** where the dataset has nothing to draw
  yet, and stays until you close it. It offered nothing and went away.
- On the **SQL** page, a file that finishes uploading after you close **Add
  data** is said under the button, as it is on the other pages: that its dataset
  is ready, or why it could not be imported. Nothing was said before, not even
  of a failure. The dialog also closes by itself there once every file is in.
- An area can be drawn in **OpenStreetMap** and **Overture Maps**, under **Add
  data** and **Add layer**, while the basemap's host cannot be reached.
- What you delete, such as a map, a project or a workflow, is overwritten in the
  metadata database and gone from the log file beside it within a minute, so a
  backup made after that no longer holds it. SQLite had only marked the place as
  free. The first start on a database from an earlier version also removes what
  was deleted before. It needs free disk space of twice the size of
  `metadata.sqlite`, and is tried again at the next start if there is none.
- **Fit to data** on a published map follows the timeline the page shows, and
  only that one: a window sent for a map whose page has no timeline does
  nothing. `POST /api/published/{token}/extent/{layerId}` takes the window in
  the form the widget values take it, times without a zone, and answers a layer
  that fails with the documented sentence for its code.
- A published heatmap or cluster layer is sent with the paint it draws with:
  one color and its opacity. Colors by category and labels set for another way
  of drawing the layer stay in the builder.
- The **Publish** panel says when readers receive rows that a number or time
  filter hides on the map, and how to keep them back.
- A GeoJSON value in a column of a CSV file is read as deep as a shape can hold
  collections inside one another, fifteen. One nested deeper counts among the
  values that are not readable, and the rest of the file is imported.

## [0.5.0]

No 0.4.0 was published. What was meant for it is in this release.

### Added

- With a sign-in service, the **Account** page has a line that leads to the
  service's own page, where people manage the account they sign in with.
  It says to sign out there too on a shared computer.
- A pause of public access, for an instance started from a restored backup.
  Started with `DEZFIL_PAUSE_PUBLIC_ACCESS=1`, Dezfil answers every published
  link, embed and published API call as unavailable: a page that says **Map
  unavailable**, and `503 public_access_paused` in the API. Signing in and all
  signed-in work go on. The health check carries `publicAccessPaused` while
  the pause is on, and the publish panel says that published maps are paused.
  A start without the variable opens every link again at its old address. The
  restore steps use it, so owners can check their maps first.

### Changed

- A sign-in service can open an instance at `/sign-in?go=home`. The page then
  goes straight on to the service, without a press on **Continue to sign in**.
- A published map has a layout for phones, upright and on their side. One card
  holds the timeline, the legend and the widget cards, and its handle pulls it
  up and down, by finger or keyboard. The buttons are large enough for a
  finger, a long map name takes two lines until you tap it, and the map opens
  with its data clear of the name and the card. An embed gets the same layout
  where its frame is narrower than 640 pixels, or lower than 480 and narrower
  than 960. Every larger page or embed looks as it did, and so do the pictures
  of a map.
- A start that fails ends Dezfil with the status 1, and the last line of the log
  names the cause: `[start] Dezfil could not start: ...`. Docker Compose then
  shows `Restarting (1)` and tries again, and comes up by itself once the cause
  is gone. A container without a restart policy shows `Exited (1)`. Before,
  Dezfil stayed up and answered every page with `Internal Server Error`.
- The question on a project's delete button names what stays: **Delete? Its maps
  and data stay**. It said **Members stay**, which read as people.
- The server drops the framework's revalidation headers from outside requests,
  since the app uses none.
- SQL refuses a coordinate definition that contradicts itself or has a part
  Dezfil does not know, as it does one that names a file. Write the system's
  code instead, such as `EPSG:25832`. The system that a geometry brings along
  is held to the same rule, and transformations nested in one another many
  times over are refused.
- A JSON file whose `crs` is a link, or is not clear, is refused. The file has
  to name its coordinate system itself, such as `EPSG:4326`.
- A GeoJSON, a GeoParquet, a Shapefile or a GeoPackage whose coordinate system
  names a file, contradicts itself or is not clear is refused.
- The pictures on the cards of Templates, Home and Maps arrive in the size a
  card shows, a tenth of the bytes or less, and one the browser already has is
  drawn at once. A map copied from a template, whose card took the template's
  whole picture, is served the same way.

### Fixed

- On a published map and in an embed, the widget cards count the part of the
  time that a reader leaves the timeline at, as they do in the builder. The
  points followed the timeline before, and the numbers stayed at the whole time.
  The numbers come once the timeline rests, not while it plays. In the API,
  `POST /api/published/{token}/widget-values` takes the window as `timeline`.
- **Fit to data** on a published map works after the timeline was moved, also
  where the timeline's layer is a large one drawn from tiles. It said there that
  the map could not be fitted.
- In the builder the timeline's x says **Hide timeline**. It said **Collapse
  timeline**, but it takes the timeline off the map until you press **Playback**
  at the filter again.
- A change to a map or a workflow is no longer lost while the server is busy,
  starting or out of reach. It stays on the page, which says **Not saved yet.
  Trying again…** and saves it once the server answers. Up to 0.3.0 the change
  was taken back at once. A change made against a version that somebody else
  has changed since is still refused, never written over theirs.
  What adds, copies, removes or reorders, and publishing a map, are sent once as
  before, and the page says so when one of them failed.
- A page left open does not load over and over while the server cannot answer
  who is signed in. It says **Waiting for the server…** and then goes on with
  everything in it.
- Map tiles, and the instance's own imagery, that the server had no time for
  come after a while without a reload. What has not come for ten minutes is
  asked for again when you move the map.
- A shape you draw stays on the map while a proxy answers that the server is
  busy, and is stored once the server takes it. Where the server is out of
  reach, the page still drops the shape and says so.
- Where a proxy answers that the server is busy, forms, queries and uploads say
  so in plain words, in place of `Request failed (503)` or an answer that the
  server could not be reached.
- On an instance with external sign-in, a message at a limit no longer asks for
  a variable and a restart, which the people who sign in there cannot change.
  It says what they can do, such as deleting a map, and then that whoever runs
  the server can change the limit. The API and MCP give the same answer.
- A JSON file of features one after the other, on a line each or not, is read
  whole or refused, and the sentence names the line: one that is cut off,
  damaged, or no feature. It is read behind a byte order mark too, and importing
  it takes a tenth of the memory.
- A GeoJSON with anything behind its end, such as a second collection, is
  refused, and the sentence says where that begins.
- An ArcGIS JSON that names its coordinate system on its shapes alone is turned
  to WGS 84 by it, and so is a Parquet file with a definition written over
  several lines. A GeoJSON's `crs` far behind its features is read also where it
  is plain text.
- A GeoJSON with a property named `crs`, or with a text that holds one, as a
  printed Python dictionary does, is imported. Where the file's own `crs` is of
  a kind Dezfil does not know, the sentence shows it and says what to write.
- A refresh of a dataset whose projection you chose looks at the coordinate
  system the file names by then. Where that is another one, the refresh is
  refused and the dataset keeps its data.
- A GeoJSON, a Shapefile or a GeoPackage with a column `ogc_fid` of its own, as
  exports from PostGIS have it, is imported and keeps that column. In a dataset
  from such a GeoJSON the number of each feature is in the column `fid`.
- A GeoPackage with a layer whose coordinate system is undefined is imported with
  all its layers. That layer is taken for WGS 84, its dataset says **WGS84
  assumed**, and you can choose its projection there.
- A Shapefile whose text or column names are cut in the middle of a UTF-8 sign,
  as its fixed widths can do, is imported, each text up to that sign.
- A Shapefile keeps every row where its `.shp` and its `.dbf` do not hold the
  same number: a shape without a row has no attributes, and a row without a
  shape has no geometry. The notice names the file that is short and says by how
  many rows, and so does `skipped` in the API's answer, with `imported: true`.
- A notice that a part of a file was skipped, or imported with something missing,
  is a warning now and stays until you dismiss it. It was gone after four
  seconds, and on the SQL page the name of the new dataset took its place at
  once. In the map builder a file that failed is said until you dismiss it too.
- A JSON file or a GeoPackage with text that is not UTF-8 is refused, and the
  sentence names the column, and the row of a GeoPackage.
- Dezfil starts on a disk that is full to the last byte, so that you can sign in
  and delete something. The start takes the space it needs from the reserve and
  says so in the log, and it clears away uploads and engine files that a stop
  cut off before it opens the store.
- In the builder and on a template's page the timeline stands beside the widget
  cards, narrower where it has to be. In a window 1440 pixels wide the cards
  covered its end handle and its close button. The status line at the foot
  keeps clear of the cards too.
- While a visible layer has nothing on the map yet and is still coming, the
  builder and a template's page say **Loading layers…** on the map. Before, a
  map with a large layer looked empty for some seconds.
- Dates in GeoJSON files, Shapefiles and GeoPackages are stored as they stand
  in the file. Up to 0.3.0, a date before 1970 in the first two was stored one
  day late, a blank date in a Shapefile, or an empty text in a date column of a
  GeoPackage, as 1 January 1970, and the times of a GeoJSON column that all
  name the same zone other than UTC as if they were UTC. Datasets you imported
  keep what they have: see "Upgrading from 0.3.0".
- The browser that draws image exports and map pictures on the server reaches
  what the map asks for and nothing else. Up to 0.3.0 it also made requests of
  its own to hosts of Google: the update service of its parts, a time service,
  and the sign-in host. They showed Google your server's address and the
  browser's version, and nothing of your maps. The page on what leaves the
  instance did not list them.
- Behind a proxy, a server bound to `127.0.0.1` answers the address of a map,
  dataset, workflow, project or template that is not there with "not found". It
  answered with an error of its own. The published image binds every address
  and was not affected.
- A file you upload or import from a link is opened only as the kind its name
  says; a file of another kind is refused.
- A GeoJSON is read whole also where a property is named `featureType`,
  `coordRefSys`, `time` or `place`, with one feature on each line too. It is
  refused where a `place` property holds a shape and a feature has no geometry.
- A JSON-FG file is read by its `geometry`, in WGS 84. Its times are not read,
  and a file with a shape that stands only under `place` is refused: save it
  as GeoJSON first.
- A file that cannot be read is refused in one plain sentence, at an import and
  at a refresh, also where you set the dataset's geometry by hand. For a CSV it
  names the line, the column and what was expected there; for a GeoJSON with
  two properties whose names differ in capital letters only, as `name` and
  `Name`, it says which.
- A KML file whose element names carry a prefix can be imported.
- A GeoJSON or a TopoJSON that names a projection in its `crs` member, and an
  ArcGIS JSON in one, are turned to WGS 84 as they import, like the other
  kinds. Up to 0.3.0 they kept their own coordinates, so a map did not show
  their shapes where they are. A TopoJSON or an ArcGIS JSON that names none is
  taken for WGS 84 and says **WGS84 assumed**, and you can choose its
  projection.
- A JSON file that names a coordinate system Dezfil does not know, or names one
  only inside its features, is refused in a sentence that says so and what to
  do. It was taken for WGS 84. The usual ways to write WGS 84, such as
  `EPSG 4326` or `WGS_1984`, are read as such, and a `crs` that names nothing
  counts as none.
- A file with a geometry that cannot be turned to WGS 84, such as a point far
  outside of what its projection covers, is refused. The sentence says how many
  there are, the first row and what to check. They were stored without a place.
- A Shapefile keeps its signs, in its text and in the names of its columns,
  also where they are written in a code page of Windows, ISO 8859 or DOS. Text
  that is all UTF-8 is read as that, whatever the file names. Text that names
  no encoding and is not in UTF-8 is taken for Windows-1252. Up to 0.3.0 such a
  file was refused, or came in as a dataset that could not be opened. One in a
  page Dezfil does not read is refused, and the sentence names it.
- A Shapefile or a KMZ zipped by the Mac's Finder can be imported, and so can a
  template: the files the Finder adds, in `__MACOSX` and with names that begin
  with `._`, are passed over.
- GeoPackages are read without a second thread, so an import is steady on a
  busy server too. Files out of which rows were deleted, and files that store
  no count of their rows, were at risk there: up to 0.3.0 their import could
  stop the server, be refused though the file was good, or store some rows
  twice.
- A GeoPackage whose rows or geometries cannot all be read is refused, and so
  is a Shapefile whose parts are cut off. For geometries the sentence says how
  many they are and in which row the first one is; files with such geometries
  came in before, and are refused now. Damage that leaves every row readable
  is not found. At a refresh the dataset keeps the data it has.
- A GeoPackage layer without row numbers of its own, which 0.3.0 took, is
  refused: save it with a whole number as its key.
- The publish panel of a project member, who is shown no link, no longer
  begins with a dividing line and nothing above it.

### Security

- A JSON file whose `crs` is a link is refused, and the reader of geospatial
  files has no way to the network of its own. That does not reach hosts that a
  `NO_PROXY` variable in the container's environment names: leave it unset for
  Dezfil if nothing else needs it.
- Dezfil looks at a coordinate definition, in a file or in SQL, part by part
  before the projection library has it, and in a file also at what the file
  reader makes of it. One that names a file, contradicts itself or has a part
  Dezfil does not know is refused.
- PostGIS connections can check the server they reach. With **Check the
  server's certificate** on, Dezfil sends the user name and password only
  after the server shows a certificate that a trusted authority issued for the
  host as you typed it. SSL alone encrypts the connection and does not say who
  is at the other end. New connections start with the check on; saved ones
  keep the setting they have, and you can turn it on under **Settings** on a
  connection's page. Once on, it stays until you turn it off: a pasted string
  with `sslmode=require` does not. In the API the field is `sslVerify`, and a
  connection string may say `sslmode=verify-full`, which used to be refused.
  Trusted are the public authorities and those `NODE_EXTRA_CA_CERTS` adds.
- The assistant asks before it sends a request to an address: importing a
  file from a link, checking a map style or putting one on a map, adding a
  PostGIS connection or pointing one at another host, port, database or user.
  The card shows the whole address, its host alone, and the map or connection
  it is for. Nothing is sent before **Confirm**, and a call whose address
  cannot be shown is refused. Until now only adding a style to the basemap
  library asked, and its card did not name the address. The card for a change
  of the instance settings now names the scheme and host of each service
  address in it. On the SQL and workflow pages the assistant no longer checks
  map styles.
- MCP clients are told the same. `import_table_from_url`,
  `inspect_basemap_style` and `create_postgis_connection` list the
  confirmation policy `required`; `update_map` and
  `update_postgis_connection` list the new policy `when_address`, for a call
  that gives an address. `inspect_basemap_style` is no longer hinted as
  read-only, and `update_postgis_connection` and `update_instance_settings`
  are now hinted as reaching outside the server.
- A cloud storage link read with the server's credentials
  (`DEZFIL_OBJECT_STORE_CREDENTIALS`) is refused when it carries a query, which
  the engine read as settings of its own. Set the region with `AWS_REGION`.
  A dataset imported from such a link before is refused at its next refresh:
  import it again without the query.

### Upgrading from 0.3.0

- Compatibility: a new PostGIS connection has its certificate checked unless
  the request turns the check off, in the form and through the API and MCP
  alike. So it is refused where a public authority did not issue the
  certificate for that host name: a self-signed certificate, one from a
  provider's own authority, or a host given as an IP address. Scripts that send
  `ssl: true` and nothing on the check are among them. Add the authority with
  `NODE_EXTRA_CA_CERTS`, clear **Check the server's certificate**, or send
  `sslVerify: false` or `sslmode=require`. A connection without SSL has no
  check, so a request with `ssl: false` works as before.
- Compatibility: a PostGIS connection you saved goes on as it is, encrypted and
  without the check of the certificate. To have it checked, turn on **Check the
  server's certificate** under **Settings** on the connection's page.
- Compatibility: SQL that writes a coordinate system by hand is refused where a
  part of it is not known to Dezfil, or where it is written loosely: `EPSG: 25832`
  with a space, or a `+proj=…` with `<>` or a `;` at its end or a `+title` of
  several words. A layer, also on a published map, a widget or a workflow step
  with such SQL shows an error until you change it. Write the system's code
  instead, such as `EPSG:25832`. Nothing you saved is changed.
- Compatibility: a computed column that you gave no name gets another one, where
  `ST_Transform` in it is given only the system to turn to, as in
  `ST_Area(ST_Transform(geom, 'EPSG:25832'))`, or where `ST_Transform` or
  `ST_SetCRS` stands behind the geometry, as in `geom.ST_Transform(…)`. A filter,
  a color, a label, a widget or a later workflow step that uses the column does
  not find it. Give the column a name with `AS`, and choose it there again.
- Compatibility: some files that 0.3.0 took are refused, at an import and at a
  refresh, and the sentence says why and what to do: a file of another kind than
  its name says; one whose coordinate system is not clear or is not known; one
  with a geometry that cannot be read or cannot be turned to WGS 84; a JSON-FG
  file with a shape only under `place`; a GeoPackage layer without row numbers;
  and a Shapefile with text in a code page Dezfil does not read. At a refresh
  the dataset keeps the data it has.
- Compatibility: datasets you imported keep the dates stored with them. Import
  the file again, or refresh a dataset that came from a link, if it was a
  Shapefile with blanks in a date column, a GeoPackage with empty or unreadable
  texts in one, a Shapefile or GeoJSON with dates before 1970, or a GeoJSON
  whose times all name one zone other than UTC. Refresh a dataset from
  OpenStreetMap where one of its tags is a date or such a time. For all but
  the times, the SQL page counts the rows to look at, here for the dataset
  `trees` and its date column `planted`:
  `SELECT count(*) FROM trees WHERE planted < DATE '1970-01-02'`. With 0 rows
  there is nothing to do. The count stays above 0 where the file really holds
  such dates.
- Compatibility: a GeoPackage out of which rows had been deleted may be stored
  with some rows twice. The SQL page counts them, here for the dataset `trees`
  and its row numbers `fid`:
  `SELECT count(*) - count(DISTINCT fid) FROM trees`. With more than 0, import
  the file again, or refresh a dataset that came from a link.
- Compatibility: a GeoJSON, a TopoJSON or an ArcGIS JSON in a projection,
  imported before, keeps the coordinates of the file. If a map does not show
  its shapes, import the file again, or refresh the dataset if it came from a
  link. If a map's SQL or a workflow turned such a dataset itself, take that
  step out when you refresh or import it again.
- Compatibility: a GeoJSON in longitude and latitude whose `crs` holds
  something Dezfil does not know, or a link, is refused, at a refresh too. Name
  it `EPSG:4326` there, or remove the `crs`.
- Compatibility: import a Shapefile again, or refresh its dataset if it came
  from a link, if the dataset gives an error where its rows are shown, or has
  wrong or missing letters. The first came of text in a code page such as
  Windows-1252, the second of a file that names a page of DOS, or names
  ISO 8859-1 and holds UTF-8, or signs that only Windows has there, such as €
  or curved quotes. The SQL page counts the rows with such letters, here for the
  column `species` of the dataset `trees`:
  `SELECT count(*) FROM trees WHERE regexp_matches(species, '[\x{80}-\x{9F}]|[ÂÃ][\x{A0}-\x{BF}]')`.
- Compatibility: three answers of the API have a new field: each connection
  `sslVerify` beside `ssl`, `GET /api/config` `publicAccessPaused`, and the
  instance settings `pausePublicAccess`. A client that refuses unknown fields
  must accept them.
- Compatibility: the metadata database gains one column. 0.3.0 starts on it
  without a warning and connects without the certificate check. To go back to
  0.3.0, restore the backup taken before the upgrade, as Upgrade says.
- Compatibility: a dataset from a file with a feature on each line may lack rows
  that the file has. Compare the count of its rows with the lines of the file,
  and import the file again, or refresh the dataset if it came from a link.
- Compatibility: an ArcGIS JSON that names its coordinate system on its shapes
  alone, and a Parquet file with a definition over several lines, imported
  before, keep the coordinates of the file. If a map does not show their shapes
  where they are, import the file again, or refresh the dataset if it came from
  a link.
- Compatibility: a dataset from a GeoJSON whose `crs` is plain text and stands
  far behind its features keeps the coordinates of the file too. A refresh turns
  them to WGS 84.
- Compatibility: a file with a feature on each line is refused where a line is
  no JSON, such as one in single quotes, or no feature, such as `{}`, and at a
  refresh too.
- Compatibility: Dezfil copies a file with a feature on each line once while it
  imports it, so the data folder needs room for twice the size of the file.
- Compatibility: a dataset from a Shapefile whose `.shp` and `.dbf` do not hold
  the same number of rows lacks the rows behind the shorter one. Import the file
  again, or refresh the dataset if it came from a link.
- Compatibility: a dataset from a JSON file or a GeoPackage with text that is not
  UTF-8 cannot be opened. Delete it, save the file in that encoding, or correct
  the text in the GeoPackage, and import it again.

## [0.3.0]

### Added

- Labels that follow the map. A label's text and halo are Automatic until
  you set your own: dark text on a white halo over a light basemap, light
  text on a dark halo over a dark one or satellite imagery. They repaint when
  the theme or the basemap changes, also on published maps and in images. One
  switch in the Style panel's Label section, **Automatic (follows the map)**,
  turns both on or off, and a new label starts with it on. In the API these
  are `label.textPaint` and `label.haloPaint`, each `automatic` or `own`.
- Deleting a table says first what reads it: the map layers and workflow
  steps, with a mark on published maps. The dialog opens from the table's
  page and from the Data page. Layers and steps in maps and workflows you
  cannot open are counted, not named. The same answer is
  `GET /api/tables/{name}/readers`, for the table's owner, with the tool
  `list_table_readers`.
- **Unpublish** asks first, and says that the link and every embed stop
  working and that publishing again makes a new link.
- `reset-password`, a short command for an admin who forgot the password:
  `docker exec -it dezfil reset-password` prints a link to choose a new one
  and keeps every map and dataset. It asks for the address people open
  Dezfil at and, when several admins are active, which one. The longer
  recovery command with its options works as before, and its options can
  still answer every question.
- **Are you the admin?** on the sign-in page, under the lost-password line.
  It opens that command with a copy button and a link to the recovery
  steps, so a single admin who forgot the password is not sent to ask an
  admin.

### Changed

- A label's halo width is in screen pixels, 0 to 3, on the map and in the
  API. A width of 1.5 used to draw less than half a pixel on a 12 px label. A
  label under about 12 px draws the widest halo its size allows.
- Labels draw heavier, at weight 600, and 700 for bold: in Inter in the
  workspace and in images, and in Archivo on published maps and embeds.
- Hints, counts, times, captions and empty-state sentences read in a darker
  ink by day and a lighter one at night. Only decoration stays faint.
- Names, counts, sizes and times are set in the reading typeface, and the
  code typeface is kept for SQL, columns, commands and addresses. A table's
  page and its Data card show its name as SQL spells it.
- Geometry kinds read as plain words: Points, Lines, Polygons, Mixed.
- Updated libraries, among them MapLibre GL JS 6.22, deck.gl 9.4.2 and
  Next.js 16.5.

### Fixed

- Widget cards stand at the top right on published maps, embeds and images
  made by the server. They stood at the left edge, under the title and the
  zoom buttons, so the first card could not be read. 0.1.0 and 0.2.0 have
  this fault.
- The Export image dialog keeps **Close** and **Download PNG** in view on a
  laptop-size window.
- A map draws without waiting for the page to finish loading, so a font file
  that never arrives no longer holds its layers and labels back.
- An upload or import cut off by a stop no longer leaves a small ownership
  record behind on the data volume. The first start removes those already
  there.

### Security

- Next.js 16.5 includes the security fixes of its 16.4.5 release. The XML and
  HTML parsers under the OpenStreetMap converter moved to patched versions;
  Dezfil never loads them. On the day of this release `npm audit` reported no
  advisory for the npm packages it ships.

### Upgrading from 0.2.0

- Breaking: `label.haloWidth` is now in screen pixels. An API client that
  sends 1.5 gets a visible 1.5 px edge, where a 12 px label got less than half
  a pixel. On hex and grid layers, whose labels are sized to their cells, the
  halo grows and shrinks with the text.
- Compatibility: every label the API answers carries `textPaint` and
  `haloPaint` beside its colors and halo width. A client that refuses unknown
  fields must accept them, and a client that reads a label and writes it back
  must send them back. A label sent without them is the label's own, with the
  colors and width sent, and no longer follows the map. For a part that
  follows the map, the colors and width answered are fixed fallbacks for the
  map's saved basemap, not what a reader sees.
- Compatibility: a label that still has the old starting look, white text
  with no halo, now follows the map, on published maps too, and the API
  answers its fallback colors where it answered white. A label you styled
  keeps its colors.
- Compatibility: the halo width of a label saved before the upgrade is
  converted, so the API and the Halo width slider show a smaller number: 0.21
  where they showed 1.5 on a 12 px label. Labels also draw heavier. At 24 px
  such a halo looks as it did. At 12 px, the size a label starts at, it reaches
  about half as far past the letters.
- Compatibility: saved card pictures that show labels are made again once,
  after the upgrade.
- Compatibility: the first start removes the ownership records that uploads
  and imports cut off by an earlier stop left in the data volume. No dataset,
  map or account is touched.
- Compatibility: this version changes no table of the metadata database, so
  0.2.0 starts on its data without a complaint. It still misreads labels saved
  by 0.3.0: it draws their halos far thinner and ignores the two paint fields.
  To go back to 0.2.0, restore the backup taken before the upgrade, as Upgrade
  says.

## [0.2.0]

### Added

- Sign-in through a trusted outside service, off by default. With it on, the
  instance takes a signed, single-use ticket from a sign-in service you run,
  and refuses its own passwords, sign-in links and recovery script. The first
  owner is named in the configuration, so an empty instance cannot be
  claimed, and an invitation carries no credential until a ticket for that
  email arrives. The self-host docs have the configuration page and a guide
  to writing such a service.
- **Sign everyone out**, in **Settings** > **Security**: it ends every
  session, API token and assistant work begun before it, in either sign-in
  mode. An API token it ended answers `401 token_outdated`, and a browser
  session it ended answers `401 authentication_required` until its person
  signs in again.
- A door generation reset, `DEZFIL_EXTERNAL_SIGN_IN_GENERATION_RESET`, for
  when the sign-in service's signing key leaks. Applied once per value at
  start, it ends every session and token. Together with the service's new
  public key alone and its minimum, as the External sign-in page's recovery
  steps say, it lets the real service in again. Admins see the last applied
  reset on the External sign-in card.
- The assistant on a person's own Anthropic or OpenAI key, beside or instead
  of the instance's key. It is set in **Settings** > **Assistant**, or in the
  assistant pane where the instance has no key. The key is kept encrypted,
  never shown again and readable by no admin. It goes only to
  `api.anthropic.com` or `api.openai.com`: the base address and other
  provider variables apply to the instance key alone. The model line says
  whose key answers, and a rejected key names who must replace it. Changing
  or removing a key ends the turns begun on the old one; a confirmation sent
  for one of them answers `assistant_key_changed`. New operations `GET`,
  `PUT` and `DELETE /api/account/assistant-key`, with the tools
  `get_assistant_key`, `set_assistant_key` and `remove_assistant_key`.
- Instance limits, in **Settings** > **Limits**: how many maps, projects and
  people one instance holds. All are off by default, and can be locked with
  `DEZFIL_MAPS_LIMIT`, `DEZFIL_PROJECTS_LIMIT` and `DEZFIL_PEOPLE_LIMIT`.
  While one is set, Maps, Projects and Users show "3 of 20" beside the
  heading. Creating past a limit answers `instance_limit_reached` with the
  limit and the count; lowering a limit deletes nothing.
- A longest token lifetime, in the same tab or `DEZFIL_TOKEN_LIFETIME_MAX`.
  It bounds what new tokens may be given and removes **Never** while it is
  set; tokens made earlier keep their own expiry. A tokens setting above the
  bound answers `400 invalid_request`, and a stored one reads as the bound.
- A clear answer on a full disk. At 512 MB free or less on the data volume,
  uploads, imports, conversions and other new file work answer
  `409 storage_full` and write nothing, and a declared upload must fit above
  that line. Stored GeoParquet files stay downloadable; CSV and GeoJSON
  conversions are refused. A write the volume refuses answers
  `507 storage_exhausted` and leaves no partial file. When there is room for
  it, the instance keeps a 64 MB reserve and releases it in 8 MB steps so
  signing in, signing out, revoking and deleting can still work and space can
  be freed; once the reserve is used up, they answer `507` too. Data, Add
  data and the Storage card say when storage is full, and `GET /api/config`
  and `GET /api/instance/storage` carry the volume's state.
- A classed paint carries `wholeNumbers`: whether the result it classified
  is a whole-number type. On whole numbers the legend names what each class
  holds: breaks 1, 2, 3 read "≤ 1", "2", "3", "> 3", and breaks 4, 14
  read "≤ 4", "5 – 14", "> 14". Computing classes sets it; a layer write
  that changes the SQL or the aggregation without sending a paint removes
  it from the stored paints the server does not recompute. An additive
  change to the paint in the API description.
- A field's statistics read takes `distribution=classification`: the
  values a classification sees, filters applied and an aggregated layer's
  `value` or `count`, binned equal on a log axis for skewed positive values
  and a linear one otherwise, with the bin `edges`, the `axis` and the
  field's `wholeNumbers`. Without it the read answers as before.

- Opening a map, workflow, dataset, project or template you cannot reach
  names the kind, as in "Map not found" with **Go to Maps**. A missing item
  and one you cannot reach read the same.

### Changed

- A classed colour's legend reads each class as what it holds: the first
  "≤" its boundary, the last ">" the one below it, a value equal to a
  boundary in the lower class. It read "<" and "≥", which named the first
  class's top value as outside it. Class boundaries show every digit they
  need, in the legend and in the Style panel's boundary fields.
- The Style panel's histogram for a classed colour draws the values its
  classification sees, on the read's axis: skewed counts spread out on a
  log axis, each bar takes the colour of the class it holds, and handles
  that would overlap stagger above and below the track. A released handle
  on whole numbers lands on the nearest whole number that keeps the order.
- A new classed colour starts on Natural breaks over whole numbers, such as
  counts, and on Quantile over any other number: on picking a numeric
  column, on switching Continuous to Classified, and on cells made with no
  numeric colour to carry. Where Natural cannot classify the values, all
  of them equal, it starts on Quantile. A method you pick or a layer
  already holds is kept, and the classification request still takes the
  method it is given.

- Each account holds at most two unsubmitted assistant reservations and four
  turns running or waiting for a confirmation, so one account cannot hold the
  assistant from the others.
- The API description and the MCP server report the release's version; both
  said 0.1.0.
- The screens before sign-in no longer show a coordinate in the picture's
  corner.
- Updated libraries, among them the spatial engine's Node client to DuckDB
  1.5.6, better-sqlite3 13, the OpenAI SDK 7 and the Anthropic SDK 0.135.

### Upgrading from 0.1.0

- Breaking: redeeming a sign-in link now revokes the account's API tokens and
  ends its assistant work begun before it, running and parked. Issuing the
  link also removes the account's own AI key. Scripts that used the account's
  tokens need new ones after a password reset.
- Compatibility: with outside sign-in on, `POST /api/users` answers without
  `signInUrl` and `expiresAt`, changing an email answers
  `external_sign_in_only`, and the recovery script refuses to run. With it
  off, nothing changes.
- Compatibility: an instance whose data volume has 512 MB free or less
  refuses uploads, imports and conversions after the upgrade, with
  `storage_full`, until space is freed. A reserve is made only once there is
  more than 576 MB free.
- Compatibility: the assistant status read answers per caller, with
  `instanceKey` and `payer`. A turn reservation is no longer refused for
  capacity: the submission is, with `409 assistant_capacity`, and the
  reservation stays for a retry. A third unsubmitted reservation answers
  `409 assistant_reservation_limit`, and a reservation where neither the
  caller nor the instance has a usable key answers `404 assistant_disabled`.
- Compatibility: `GET /api/config` carries `instanceLimits`, with the
  instance's counts of maps, projects and people, to every signed-in
  account, whether or not a limit is set.
- Compatibility: a classed colour's legend reads "≤" and ">" where it read
  "<" and "≥".
- Compatibility: on its first start this version adds tables to the metadata
  database, for personal assistant keys and the outside sign-in service. To
  go back to 0.1.0, restore the backup taken before the upgrade, as Upgrade
  says.

## [0.1.0]

First public release.

### Added

- Upload geospatial files and keep them as durable tables, with large sets
  served as vector tiles.
- A SQL workspace over a server-side spatial engine, where a query is the
  source of truth for a map layer.
- A map builder on a vector basemap: layers, styling, colormaps, an editable
  legend, interactivity, and drawing on the map.
- Workflows that chain the spatial operations into a repeatable pipeline.
- Read-only connections to a PostGIS database.
- Publishing a map as a shareable view, and exporting it as an image.
- Local accounts: the first one is the admin, each account's maps, workflows
  and datasets are private to it, and a project's owner shares the project
  with other accounts as viewers or editors.
- Templates: finished maps and workflow examples on open data, to open or
  copy.
- An assistant on the map, SQL and workflow pages, running on an Anthropic or
  OpenAI key set on the server.
- Map card pictures drawn on the server from each map's saved state.
- An HTTP API covering every capability the interface uses, an MCP server over
  the same surface, and a packaged plugin for MCP clients.
- A single container image that runs the whole application offline, with the
  spatial extensions baked in, published as `ghcr.io/dezfil/dezfil` for
  `linux/amd64` and `linux/arm64`.

### Upgrading from an earlier build

These notes are for an instance that ran a build from before this release.

- Breaking: application pages and API operations now require a current cookie
  session or an account bearer token, including configuration, OpenAPI, MCP,
  assistant and exports. Anonymous API clients receive `authentication_required`.
  Published token-scoped reads, viewer/embed, readiness and entry remain public.
  Complete first-account setup and create client tokens in Settings.
  Cookie mutations require the instance Origin. Account administration
  requires an admin.
- Breaking: user SQL refuses file readers, file-relation shorthand and engine
  path or definition discovery with `sql_rejected`, even for a file its author
  owns. File-referencing PROJ coordinate definitions are refused too; EPSG
  codes and inline definitions without files still work. Saved queries and
  published layers that use them fail until their owner changes the SQL to
  name an uploaded dataset. Review saved queries before you upgrade.
- Breaking: a client that changes a map or a workflow, its layers and steps
  included, sends the edit revision it last read in `X-Edit-Revision`. A change
  without one answers `400 invalid_request`, and one sent with an older
  revision answers `409 stale_revision`. Deleting a layer and unpublishing a map
  answer with JSON that carries the map's next revision, where they answered
  with no body.
- Compatibility: `PUT /api/maps/{id}/thumbnail` now refuses authorized browser
  uploads with `410 picture_upload_retired`. Use
  `POST /api/maps/{id}/picture/refresh`. Reading existing pictures is unchanged.
- Compatibility: SQL drafts and history that a browser kept before accounts
  belong to no account, so they are discarded the first time an account signs
  in there. Copy any draft you need before you upgrade. From then on, signing
  out or signing in as another account clears them in that browser. Saved
  layer and workflow SQL is unaffected.
- Compatibility: on its first start, this version gives every map, dataset,
  workflow, connection and project to the recorded original account, the one
  made at setup, even when another account is the admin or it is deactivated.
  With no account yet, setup gives them to the account it makes, so keep the
  instance private until you have made it. Other accounts start with nothing
  of their own, and every project keeps its owner, with no members until its
  owner adds people. Dataset and connection names need to be unique only
  within one owner's work, so two accounts can each have a `roads`.
- Compatibility: each account gets a SQL name, made from its display name and
  kept when the name changes. A deleted account keeps its SQL name for good, so
  SQL that names it never reaches an account made later. Each map and workflow
  takes its owner's SQL name as its SQL home, so a plain dataset name in its
  SQL means that account's dataset, whoever opens it. Saved SQL that names
  `main.<table>`, `memory.<table>` or `memory.main.<table>` keeps working.
- Compatibility: maps and workflows show **Unknown** as the author of the
  changes made before this version. Changes after it name the account that
  made them.

[Unreleased]: https://github.com/Dezfil/Dezfil/compare/v0.15.0...HEAD
[0.15.0]: https://github.com/Dezfil/Dezfil/compare/v0.14.2...v0.15.0
[0.14.2]: https://github.com/Dezfil/Dezfil/compare/v0.14.1...v0.14.2
[0.14.1]: https://github.com/Dezfil/Dezfil/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/Dezfil/Dezfil/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/Dezfil/Dezfil/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/Dezfil/Dezfil/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/Dezfil/Dezfil/compare/v0.11.1...v0.12.0
[0.11.1]: https://github.com/Dezfil/Dezfil/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/Dezfil/Dezfil/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/Dezfil/Dezfil/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/Dezfil/Dezfil/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/Dezfil/Dezfil/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/Dezfil/Dezfil/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/Dezfil/Dezfil/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Dezfil/Dezfil/compare/v0.3.0...v0.5.0
[0.3.0]: https://github.com/Dezfil/Dezfil/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Dezfil/Dezfil/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Dezfil/Dezfil/releases/tag/v0.1.0
