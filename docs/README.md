# Dezfil documentation

Every page under `docs/`, generated from the pages' own frontmatter. Find the
section for what you are doing, then the page whose "read when" line is
your situation. The same pages are published at https://dezfil.io/docs/.

This file is written by `npm run docs:write` and held by `npm run lint:docs`:
change the pages, then regenerate it.

## Get started

What Dezfil is, how to install it, and your first map.

- [What Dezfil is](start/what-is-dezfil.md)
  - path: `docs/start/what-is-dezfil.md`
  - summary: See what you can do with Dezfil, what each of its main screens is for, and how an instance runs and keeps your data.
  - read when: you want to know what Dezfil does before you install it; you want to see the main screens and what each one is for; you want to know how Dezfil runs and where it keeps your data; you want to script Dezfil or connect an AI agent to it; you want to know Dezfil's licence
  - audience: user, operator, developer, agent

- [Install](start/install.md)
  - path: `docs/start/install.md`
  - summary: Install Dezfil with Docker, Docker Compose or from source, create the admin account, and keep the instance running day to day.
  - read when: you want Dezfil running on your computer or a server; you choose between Docker, Docker Compose and a development checkout; you create the first admin account; you stop, start, upgrade, back up or check a running instance
  - audience: user, operator, developer, agent

- [Your first map](start/first-map.md)
  - path: `docs/start/first-map.md`
  - summary: Upload a CSV of world cities, put it on a new map, color the points by population and publish the map as a link.
  - read when: you have just installed Dezfil and want to build something; you want to turn a CSV with latitude and longitude columns into points on a map; you want to color points by a column and show a legend; you want to share a map as a link
  - audience: user

## Use Dezfil

Do things in the app: data, maps, SQL, workflows and sharing.

- [Import data](use/import-data.md)
  - path: `docs/use/import-data.md`
  - summary: Upload files, import from a link, Overture Maps or OpenStreetMap, and take snapshots of PostGIS tables.
  - read when: you want to upload a CSV, GeoJSON, Shapefile, GeoPackage, KML or GeoParquet file, or know which formats Dezfil reads; your CSV uploaded but shows no points, or its coordinate columns were not found; you want to import a file from a web address or a cloud storage bucket; you want places, buildings, roads or boundaries from Overture Maps or OpenStreetMap; you want to import the tables of a PostGIS database, or fetch an imported table again from its source
  - audience: user

- [Build a map](use/build-a-map.md)
  - path: `docs/use/build-a-map.md`
  - summary: Add layers to a map, style them, pick a basemap, edit the legend and draw your own points, lines and areas.
  - read when: you want to add a table or a SQL query to a map as a layer, or hide, reorder, rename, copy or delete one; you want to change how a layer looks: its colors, size, labels, or a type such as a heatmap or hex bins; you want another basemap, or a map style of your own; you want to move the legend or change its text; you want to draw points, lines or areas on a map
  - audience: user

- [Dezfil on a phone](use/on-a-phone.md)
  - path: `docs/use/on-a-phone.md`
  - summary: What the map builder, the SQL workspace, a workflow, Settings and Users look like on a phone, and what needs a wider window.
  - read when: you want to look at a map in the builder, or change it, on a phone; you want to run a query or a workflow on a phone; you look for a button in a narrow window
  - audience: user

- [Maps with other people](use/shared-maps.md)
  - path: `docs/use/shared-maps.md`
  - summary: What you can do with a map of a shared project, what it says when somebody saved first or a layer is not shared with you, and how to preview its public page.
  - read when: a map says that somebody saved a newer version of it, and your changes are marked unsaved; a map says View only or Read-only for now; a layer of a shared map is not available to you; a map says that it could not save your last change, or you reloaded one before you had finished a query, a tool or a widget; you want to see a map's public page before the map is public
  - audience: user

- [Widgets and tools](use/widgets-and-tools.md)
  - path: `docs/use/widgets-and-tools.md`
  - summary: Add widgets that count, chart and filter a map's data, and run a tool on a layer to make a new table and layer from it.
  - read when: you want a count, a chart or a note beside your map; you want readers to filter a map by clicking a category or dragging a range; you want to run a tool, such as a buffer, a join or a summary, on a layer; you want to know which tools there are, what each one makes and what it needs; a widget, a tool or a layer card shows a warning, or a tool is grayed out
  - audience: user

- [Query with SQL](use/sql.md)
  - path: `docs/use/sql.md`
  - summary: Query your tables in the SQL workspace, see the result as rows or on a map, and keep it as a table, a file or a map layer.
  - read when: you want to query your tables, or ones shared with you, with SQL; you want to see a query result on a map; you want to keep a query result as a table, a file or a map layer; a query is refused, fails or takes too long; you want to run SQL from a script or an AI agent
  - audience: user, agent

- [Workflows](use/workflows.md)
  - path: `docs/use/workflows.md`
  - summary: Chain tools on a canvas into a workflow, run it, look at each result and run it again when its data or settings change.
  - read when: you want to repeat the same analysis steps on a table without doing them by hand each time; you want to filter, join, buffer or summarize data and keep the result as a table; you want to see a step's result as rows or on a map, or add it to a map; you changed a node or its data, or a node says it is edited, stale, failed or cannot run; you can open a workflow someone shared but cannot change or run it
  - audience: user

- [Workflows with other people](use/shared-workflows.md)
  - path: `docs/use/shared-workflows.md`
  - summary: What you can do in a workflow of a shared project, whose results a run makes, and what the canvas says when somebody else saved first.
  - read when: a workflow says that somebody saved a newer version of it, and your changes are marked unsaved; a workflow says View only or Read-only for now; you want your own copy of a workflow that belongs to someone else; you run someone else's workflow and want to know what happens to their tables
  - audience: user

- [Templates](use/templates.md)
  - path: `docs/use/templates.md`
  - summary: Open a finished map or workflow example, see how it is made and where its data comes from, and make a copy of your own to change.
  - read when: you want a finished map or workflow example to start from; you want to see how a template is made: its data, its SQL and its styling; you want to know where a template's data comes from and under which licence; you want your own copy of a template to change; the Templates page says the template catalogue is turned off or did not answer
  - audience: user

- [Share and publish](use/share-and-publish.md)
  - path: `docs/use/share-and-publish.md`
  - summary: Share a project with people on your Dezfil, publish a map as a link anyone can open, embed it in a web page, or save it as a PNG image.
  - read when: you want people on your Dezfil to see or edit your maps, workflows and data, and to know what a Viewer or an Editor can do; you want to change someone's role, remove them, hand a project over or leave one, or a project says Read-only for now; you want anyone with a link to see a map without an account, or to put the map on another web page; you want to choose which fields and controls a published map shows; you want a picture of a map for a report or slides, or a project's data, maps and workflows as files
  - audience: user

- [Take something out of a project](use/take-out-of-a-project.md)
  - path: `docs/use/take-out-of-a-project.md`
  - summary: Who can take a map, workflow or table out of a project, what ends and what stays, and how to put it back.
  - read when: you want people to stop seeing one of your maps, workflows or tables without deleting it; you left a project and want your own work out of it; a removal cannot be undone, or a call answers undo_unavailable
  - audience: user, agent

- [The assistant](use/assistant.md)
  - path: `docs/use/assistant.md`
  - summary: Ask the assistant in plain words to change a map, write SQL into the editor, or explain a workflow node and its last run.
  - read when: you want to change a map by asking in plain words; you want the assistant to write a SQL query, or explain a workflow node or a failed run; the assistant asks you to confirm an action, or you want to stop or undo what it did; you want to choose another model or effort; the assistant pane asks for an API key
  - audience: user

- [Your settings](use/settings.md)
  - path: `docs/use/settings.md`
  - summary: Change your look, light or dark, how your lists are laid out and sorted, and your name, picture, email and password.
  - read when: you want the dark theme, another color, typeface, background or panel style, or the side menu always open; a layer's settings in the map builder are too long, or you want data cards to show where the data lies; you want your maps, data, workflows or projects as a list, or sorted another way; you want to change your display name, picture, email or password; you want to know which choices follow you to another browser
  - audience: user

- [Your AI key](use/ai-key.md)
  - path: `docs/use/ai-key.md`
  - summary: Add your own Anthropic or OpenAI key so the assistant answers you on it, then replace or remove it.
  - read when: the assistant pane asks for an API key; you want the assistant to answer you on your own key, where the instance has one too; you want to replace or remove your key, or the note says it was rejected
  - audience: user

## Self-host

Install, secure, configure and back up your own instance.

- [Docker Compose](self-host/docker-compose.md)
  - path: `docs/self-host/docker-compose.md`
  - summary: Run Dezfil as a lasting instance with Docker Compose: the data in a named volume, the keys in a file, a restart policy and a health check.
  - read when: you want Dezfil to keep running on a server and come back after a crash or a reboot; you move from the quick start to an instance people rely on; you want to set the encryption key with `DEZFIL_SECRET_KEY` instead of the one Dezfil makes; you want to keep provider keys out of `compose.yaml`; you want Docker to tell you whether Dezfil is healthy
  - audience: operator

- [Reverse proxy and HTTPS](self-host/reverse-proxy.md)
  - path: `docs/self-host/reverse-proxy.md`
  - summary: Serve Dezfil at your own domain over HTTPS, with Caddy or nginx in front of it.
  - read when: you put Caddy or nginx in front of Dezfil, to reach it at your own domain over HTTPS; you need to know what to set DEZFIL_TRUSTED_PROXIES to; sign-in works on the server but fails through your domain; uploads, long imports or the assistant's answers fail or stall behind nginx; you want a cache of your own to serve your published maps
  - audience: operator

- [Configuration](self-host/configuration.md)
  - path: `docs/self-host/configuration.md`
  - summary: Change your instance's settings in the app or with environment variables, and check which value is in effect.
  - read when: you want to change how your instance behaves; you set an environment variable and want to check that it took effect; you want to know whether a change applies at once or after a restart; you look for a setting's default or the values it takes
  - audience: operator, agent

- [Set up the assistant](self-host/assistant.md)
  - path: `docs/self-host/assistant.md`
  - summary: Give the in-app assistant an instance key from Anthropic or OpenAI, or leave it to each person's own key; choose its models, and check that it answers.
  - read when: you want to turn on the assistant for your instance; you want to change which models people can choose, or offer one Dezfil does not list; you need to know what the assistant sends to the AI provider; people on your instance add their own AI keys; the assistant pane shows an error instead of an answer
  - audience: operator

- [Back up and restore](self-host/backup-and-restore.md)
  - path: `docs/self-host/backup-and-restore.md`
  - summary: Back up your instance's data folder and its encryption key, then restore them on the same machine or a new one.
  - read when: you want a backup before an upgrade, a move or a big change; you want to know which files hold your maps, data and accounts; you need to restore an instance from a backup, or move it to another machine; you want to know where the encryption key is and whether DEZFIL_SECRET_KEY must be kept with the backup; saved database connections or service addresses fail after a restore
  - audience: operator

- [Upgrade](self-host/upgrade.md)
  - path: `docs/self-host/upgrade.md`
  - summary: Move your instance to a new version of Dezfil, keep its data, and go back to the old version if you need to.
  - read when: a new version of Dezfil is out and you want to run it; you want to know what a new version does to your data when it starts; you want to go back to the version you ran before an upgrade; Dezfil does not start after an upgrade; after an upgrade, Settings cannot read a saved address
  - audience: operator

- [Users](self-host/users.md)
  - path: `docs/self-host/users.md`
  - summary: Add people to your instance, make someone an admin, reset a forgotten password, and get back in when no admin can sign in.
  - read when: you want to give someone an account on your Dezfil; you want to make someone an admin, or take admin access away; someone forgot their password, or their sign-in link stopped working; you want to close an account, or delete it with its work; you lost the admin password and no other admin can sign in
  - audience: operator

- [What leaves the instance](self-host/what-leaves-the-instance.md)
  - path: `docs/self-host/what-leaves-the-instance.md`
  - summary: See every outside request your instance can make, what each one sends, and the setting that turns it off or points it at your own server.
  - read when: you need to know which outside services your instance contacts, and what each one receives; you run Dezfil on a network without internet access, or behind a firewall that allows only some hosts; you want basemap tiles, templates or OpenStreetMap data to come from your own servers; you want to know what a visitor's browser contacts when they open a published map; an import, a connection or a service is refused because its address is on a private network
  - audience: operator

- [Troubleshooting](self-host/troubleshooting.md)
  - path: `docs/self-host/troubleshooting.md`
  - summary: Find the symptom your instance shows, from a container that stops at start-up to a refused upload, and fix it.
  - read when: the container stops right after it starts, or health answers unready; sign-in fails behind your reverse proxy, or your domain sends the browser to another address; an upload is refused, its connection drops, or storage is full; the assistant does not answer, or map cards show no pictures; you forgot the admin password
  - audience: operator

- [Build a sign-in service](self-host/sign-in-service.md)
  - path: `docs/self-host/sign-in-service.md`
  - summary: Generate an Ed25519 key, sign a browser-bound ticket and return the person to an instance that trusts your service.
  - read when: you build a service that signs people into Dezfil; you need the ticket claims, signing format and browser return address
  - audience: developer, operator, agent

### Configuration

- [General](self-host/configuration/general.md)
  - path: `docs/self-host/configuration/general.md`
  - summary: Name the instance, write the sign-in page's message, choose where people land after they sign in, and link to your own imprint, privacy and help pages.
  - read when: you want to give the instance a name or a sign-in message; you want to tell people whom to ask when they lose their password; you want people to land on another page after they sign in; you want published maps to link to your imprint, your privacy notice and a way to report a map; you want the side menu to link to your own help
  - audience: operator, agent

- [Instance defaults](self-host/configuration/defaults.md)
  - path: `docs/self-host/configuration/defaults.md`
  - summary: Choose what new maps, new layers, the workflow canvas, the SQL console and a fresh image export start with.
  - read when: you want new maps to open somewhere else, or on another basemap; you want new layers to start with other colors, opacity or sizes; you want to change what the workflow canvas, the SQL console or the image export card opens with
  - audience: operator, agent

- [Basemaps and imagery](self-host/configuration/libraries.md)
  - path: `docs/self-host/configuration/libraries.md`
  - summary: Choose which basemaps the instance offers, set up satellite imagery, and pin a basemap style of your own.
  - read when: you want to hide a basemap from the pickers; you want to offer satellite imagery with your own tile address; you want every map to use your own basemap style, such as on a network without internet access
  - audience: operator, agent

- [Data and services](self-host/configuration/services.md)
  - path: `docs/self-host/configuration/services.md`
  - summary: Point the instance at an address finder, a travel-time service, an Overpass server or S3 storage, and choose its template catalogue.
  - read when: you want to turn on place search and geocoding with an address finder; you want travel-time areas, or your own Overpass server for OpenStreetMap; you want the server to reach a host on your private network; you want imports from private cloud storage buckets
  - audience: operator, agent

- [Security and rules](self-host/configuration/rules.md)
  - path: `docs/self-host/configuration/rules.md`
  - summary: Set how long sign-ins and links last, the shortest password, and who may create tokens, publish, embed, add connections and import.
  - read when: you want people to stay signed in for a shorter or longer time; you want only admins to publish, create tokens, add connections or import from links; you want to limit which sites may embed a published map; you want to close every published map at once, as after a restore, and open them again later
  - audience: operator, agent

- [Storage and programs](self-host/configuration/storage.md)
  - path: `docs/self-host/configuration/storage.md`
  - summary: Set the data folder, the key that encrypts saved connection passwords and addresses, and the programs that build tiles and render images.
  - read when: you want to keep the data in another folder; you want to set the encryption key yourself; the tile builder or the image renderer is somewhere else on the server
  - audience: operator, agent

- [External sign-in](self-host/configuration/external-sign-in.md)
  - path: `docs/self-host/configuration/external-sign-in.md`
  - summary: Configure a trusted sign-in service and recover from a leaked signing key with a one-time door generation reset.
  - read when: you want a trusted service to sign people into your instance; you need the external sign-in variables and their formats; your door signing key leaked or a forged ticket locked out the legitimate door; you restore a backup with a door generation reset configured
  - audience: operator, developer

## API and agents

Script Dezfil over HTTP, or connect an AI agent through MCP.

- [API quickstart](api/quickstart.md)
  - path: `docs/api/quickstart.md`
  - summary: Create an API token, then list your maps, upload a CSV, run SQL, add a layer and publish the map, with curl or JavaScript.
  - read when: you want your first working calls to the Dezfil API; you need an API token for a script or an agent; you want to upload data, run SQL, or build and publish a map from code; a call answers authentication_required, invalid_request or stale_revision
  - audience: developer, agent

- [How the API works](api/http-api.md)
  - path: `docs/api/http-api.md`
  - summary: Call Dezfil's HTTP API from a script: the address, signing in, editing with revisions, who may do what, paging, errors and PostGIS connection strings.
  - read when: you call Dezfil over HTTP from a script, a program or an agent; you need an API token, or want to know how the app's browser session signs in; a change to a map or workflow answers invalid_request or stale_revision; a call answers forbidden or not_found for something you expect to reach; you want to page through a long list of tables
  - audience: developer, agent

- [Connect an AI agent](api/mcp.md)
  - path: `docs/api/mcp.md`
  - summary: Connect Claude Code, Codex, Cursor or another MCP client to Dezfil and add the Dezfil plugin, so an agent can work with your maps, data and workflows.
  - read when: you want an AI agent to build maps, query data or run workflows in Dezfil; you add Dezfil to Claude Code, Codex, Cursor or another MCP client; you want to limit what an agent can do with your account; an agent's calls answer 401, token_expired, forbidden or stale_revision; you want the Dezfil skill and references in Claude Code or Codex
  - audience: user, operator, developer, agent

- [Errors](api/errors.md)
  - path: `docs/api/errors.md`
  - summary: Read the error answer a failed API call returns, and know what to do about the codes a script or an agent meets most often.
  - read when: a request or a tool call fails and you want to know why; you write a client or an agent that decides what to do when a call fails; a call answers stale_revision, rate_limited, query_timeout or query_result_too_large; you look up an error code this page does not list
  - audience: developer, agent

- [Limits](api/limits.md)
  - path: `docs/api/limits.md`
  - summary: Find every limit Dezfil holds requests to, what you get when you reach one, and the setting that changes it.
  - read when: a request answers 409, 413, 422, 429 or 507 and you want to know which limit it reached; a query shows only its first rows, or answers query_result_too_large; you want to raise the largest upload, the query time limit or another limit; an assistant message, an agent's upload or a tool's download is too large; visitors to a published map get rate_limited
  - audience: developer, agent, operator

## Contribute

Work on Dezfil's code.

- [Development setup](contribute/development-setup.md)
  - path: `docs/contribute/development-setup.md`
  - summary: Run a checkout for development, run the checks and tests the pipeline runs, and start the instances the browser suite and the scripts need.
  - read when: you set up a checkout to change Dezfil's code; you want to run the pipeline's checks before you push; you run the unit tests or the browser suite against an instance of your own; a test needs DEZFIL_TEST_PG_URL or another test-only variable; you regenerate the docs index, the design specimen or another generated file
  - audience: developer

- [Architecture](contribute/architecture.md)
  - path: `docs/contribute/architecture.md`
  - summary: Find where each part of the Dezfil container lives in the source, and keep the rules that hold the parts together.
  - read when: you change the code or the Dockerfile and need to know where a part lives or what the image carries; you wonder why Dezfil needs no database server or second service; you trace a layer from the browser to the query engine and back; you add a feature and want to know which rules it must keep; you add an API operation and want the UI, the assistant and MCP clients to get it
  - audience: developer

- [How this is built](contribute/how-this-is-built.md)
  - path: `docs/contribute/how-this-is-built.md`
  - summary: Take a change from an idea to main: describe the behavior, build it on a branch with its tests, pass the checks and get it reviewed.
  - read when: you plan to contribute a change and want to know what is expected of it; you write a change with an AI coding agent; you want to know what a reviewer looks for before a pull request merges; you say in a pull request what you tested and what you did not; a pull request check says a commit is not signed off or its message carries an internal reference
  - audience: developer

- [Write a docs page](contribute/write-docs.md)
  - path: `docs/contribute/write-docs.md`
  - summary: Write or rewrite a page under docs/ that people and agents can act on, and pass every check of npm run lint:docs.
  - read when: you write a new page under docs/ or rewrite one; npm run lint:docs fails on a page you changed; you add a code block, a tab set, a notice or a picture to a page; you take a page off the list of pages not yet rewritten; you change a writing rule or the check that holds it
  - audience: developer, agent

## About

Licence, credits, changes and policies.

- [Licence and credits](about/licence-and-credits.md)
  - path: `docs/about/licence-and-credits.md`
  - summary: Check Dezfil's licence, the libraries, fonts and tools it includes, and the map data credits your maps show.
  - read when: you want to know Dezfil's licence and what it lets you do; you need the libraries, fonts and tools Dezfil includes, and their licences; you want to know where a map, a published map or an exported image shows its map data credit; you add your own basemap or satellite imagery and need its credit on the map; you publish a map made from a template or imported data and want to credit its sources
  - audience: user, operator, developer, agent

## Also

- [Changelog](../CHANGELOG.md) (About): What changed in each release.
- [Security policy](../SECURITY.md) (About): Which versions get fixes and how to report a vulnerability.
- [Contributing to Dezfil](../CONTRIBUTING.md) (Contribute): How to get a change from your machine into the project.
- [Contributor Covenant Code of Conduct](../CODE_OF_CONDUCT.md) (Contribute): The standards for taking part and how they are enforced.
- [The OpenAPI description](api/openapi.json) (API and agents): the HTTP API as the server serves it, generated from the source; the operation reference is built from it.
- [The image manifest](images/manifest.json): one row per picture and recording, each scene in its light and its dark take, with the scene it shows, the take's theme, its size and when it was taken.
