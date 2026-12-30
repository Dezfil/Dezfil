---
title: "Troubleshooting"
summary: "Find the symptom your instance shows, from a container that stops at start-up to a refused upload, and fix it."
read_when:
  - "the container stops right after it starts, or health answers unready"
  - "sign-in fails behind your reverse proxy, or your domain sends the browser to another address"
  - "an upload is refused, its connection drops, or storage is full"
  - "the assistant does not answer, or map cards show no pictures"
  - "you forgot the admin password"
audience:
  - operator
checked: none
order: 9
---

Check the container, its log and its health.

::::tabs

:::tab[Docker]

```sh title="Terminal"
docker ps -a --filter name=dezfil
docker logs --tail 50 dezfil
curl http://localhost:3000/api/health
```

:::

:::tab[Docker Compose]

Run these in the folder that holds your `compose.yaml`.

```sh title="Terminal"
docker compose ps -a
docker compose logs --tail 50
curl http://localhost:3000/api/health
```

:::

::::

- The first shows the container's state: `Up` while it runs, `(unhealthy)` under Compose when health checks fail, and `Exited (1)` or `Restarting (1)` after a refused proxy setting.
- The second shows the last 50 lines of the log. An error at start-up is near the end.
- The third asks Dezfil whether it can serve. No answer while the container is `Up`: wait 30 seconds, then check the port that `-p` or `ports:` publishes.

```json title="Output"
{"status":"ready"}
```

As an admin, also open **Settings** > **System**. The **Status** card shows the **Data folder**, **Query engine**, **Tile builder**, **Image renderer** and **Metadata database**, and each row's **Test** button checks that part on the spot.

## Start-up

### Dezfil does not start

No page opens, and `docker ps -a` shows `Exited (1)`, or `Restarting (1)` under Compose, where Docker keeps trying. The log's last line names the cause, after `[start] Dezfil could not start:`. A refused proxy setting comes after `Error:`.

After a fix, [replace the container](configuration.md#set-a-variable) if you changed a variable, or else run `docker restart dezfil`:

| The log says | Fix |
|---|---|
| `Data directory /data is not writable`, or `attempt to write a readonly database` | The files in the volume belong to another user, often after a restore. Give them to `node`, the user Dezfil runs as, as [Back up and restore](backup-and-restore.md#after-a-restore-the-log-says-data-directory-data-is-not-writable) shows. |
| `[storage] The disk is full and the reserve is used up`, then `database or disk is full`, `unable to open database file` or `no space left on device` | Free space on the disk that holds the volume, or enlarge it. Keep Dezfil's own files together. |
| `Data directory <PATH> cannot be created` | `DEZFIL_DATA_DIR` names a folder the container cannot create. Remove the variable: the image keeps its data in `/data`. |
| `DEZFIL_SESSION_COOKIE must be a non-empty cookie-name token` | Use only letters, digits, `-` and `_` in the name, or remove the variable. |
| `Invalid trusted proxy network` or `Invalid ingress address` | `DEZFIL_TRUSTED_PROXIES` takes IP addresses and CIDR ranges, as [Trusted proxies](reverse-proxy.md#trusted-proxies) lists. A host name is refused. |
| A `DEZFIL_EXTERNAL_SIGN_IN_` variable or `DEZFIL_EXTERNAL_SIGN_OUT_URL` | Supply both public keys and audience, a door address, and the first owner on an empty store. [External sign-in](configuration/external-sign-in.md) gives the formats. |
| `DEZFIL_EXTERNAL_SIGN_IN_GENERATION_RESET must be a non-negative safe whole number` | Correct the reset value or remove it. It is checked in either sign-in mode. Follow the [leaked-key recovery steps](configuration/external-sign-in.md#recover-from-a-leaked-door-key) when replacing a compromised key. |
| `A newer version of Dezfil updated this data` | The container runs an older version than the one that last used the volume. Start the newer version again, or restore the backup from before the upgrade, as [Upgrade](upgrade.md#go-back-to-the-old-version) describes. The database is unchanged. |
| Any other line | Right after an upgrade, go back to the old version as [Upgrade](upgrade.md#go-back-to-the-old-version) describes. Otherwise, or as well, keep the line for a bug report. |

### "port is already allocated" or "address already in use"

`docker run` or `docker compose up` stops with one of these messages. Another container or program holds port 3000 on this machine.

Serve Dezfil on another port: change the first `3000` in `-p 127.0.0.1:3000:3000` or under `ports:`. `docker ps` lists which containers hold which ports.

A `docker run` that stopped here made its container all the same. Remove it with `docker rm dezfil` before you run the command again.

### "The container name "/dezfil" is already in use"

`docker run` or `docker compose up` refuses because a container called `dezfil` exists, often a stopped one. A new container gets none of its image's version or variables: list them as [Set a variable](configuration.md#set-a-variable) shows. Then run `docker rm -f dezfil` and your command again with them, `DEZFIL_SECRET_KEY` too if you set one. The volume keeps your data.

With Docker Compose, give `image:` that image and put those variables under `environment:` in `compose.yaml`, or in `.env` as [Docker Compose](docker-compose.md#3-make-the-keys-file) does, then run `docker compose up -d`.

### Dezfil asks you to create the first account again

The container runs on an empty volume, not the one that holds your data. Do not create an account: the first one becomes the admin. [Back up and restore](backup-and-restore.md#dezfil-shows-create-the-first-account-after-a-restore-or-a-move) shows how to start it on yours.

### Health answers "unready"

```json title="Output"
{"status":"unready","reason":"An unexpected server error occurred."}
```

Dezfil cannot write to its data folder, or it runs without its own start command. The log line after `[health] readiness unavailable:` says which. Free disk space or fix the mount. Otherwise remove any command you gave the container: `command:` in Compose, or words after the image name in `docker run`.

```json title="Output"
{"status":"unready","reason":"The query engine that runs SQL is not answering."}
```

The log line after `[health] query engine unavailable:` gives the cause. Each health check starts an engine that failed to start again, at most every 30 seconds. A `[query engine]` line says that a query ended the engine; the next query starts it.

**Test** on the **Query engine** row names a missing spatial extension. For another error, keep the log line for a bug report.

### A variable has no effect

Open **Settings** > **System** and find the variable in **Server settings**. **Environment** under **Source** means the server took it. Any other source means it did not: a container keeps the variables it was created with, so [replace the container](configuration.md#set-a-variable).

With Docker Compose, a line in `.env` reaches Dezfil only when the service has `env_file: .env`, as the file of [Docker Compose](docker-compose.md#2-write-the-compose-file) does. Install's file has none: put the variable under `environment:` instead.

**Default** also shows for a value Dezfil cannot use. The setting's row on its own tab, such as **Limits**, then reads "`<VARIABLE>` in the server's environment is not valid, so the default is used." A number takes digits alone, such as `10240`, in the unit the name ends with.

## Sign-in and the reverse proxy

### Sign-in says "This request must come from the same instance."

Dezfil sees another address than your browser, most often `http` where the browser has `https`. It reads the proxy's headers only from an address in `DEZFIL_TRUSTED_PROXIES`.

Set the variable to the address [Trust the proxy](reverse-proxy.md#2-trust-the-proxy) prints, and check that the proxy sends `X-Forwarded-Proto`. Replace the container and sign in again. You should see **Home**.

### Sign-in links point at `127.0.0.1:3000`

Dezfil builds the sign-in links **Users** hands out from the host it receives, and nginx sends its own unless told otherwise. [Reverse proxy and HTTPS](reverse-proxy.md#sign-in-links-from-users-point-at-1270013000) shows the fix.

### Pages show "Invalid request provenance."

Every page answers with it: a trusted proxy sent forwarding headers that disagree. [Reverse proxy and HTTPS](reverse-proxy.md#troubleshooting) says which, and the fix.

### Pages say "The instance cannot accept sign-ins yet."

Dezfil runs without its own start command, which every request needs. Remove it as [Health answers "unready"](#health-answers-unready) shows.

### Sign-in says "Too many sign-in attempts. Try again at …"

Sign-in pauses after too many failures within 15 minutes, for one account or from one address. Behind a proxy Dezfil does not trust, every visitor shares the proxy's address.

Wait until the time shown, and trust the proxy. To allow more failures, raise the **per address** or **per account** number of **Failed sign-ins before a pause** in **Settings** > **Security**.

### Published maps say "Too many requests"

A layer of a published map reads "unavailable: Too many requests. Retry after the indicated delay." Each visitor's address has its own budget, and behind an untrusted proxy all visitors share one.

Trust the proxy, or raise **Requests per visitor** and **Tile requests per visitor** in **Settings** > **Limits**.

### Signing in to one instance signs you out of another

Two containers on one machine, opened as `localhost` on different ports, use the same session cookie name. Each sign-in replaces the other's cookie.

Give one of them its own name, such as `-e DEZFIL_SESSION_COOKIE=dezfil_session_b`, and replace that container. A new name signs everyone out of that instance once, so tell its people to sign in again.

### External sign-in refuses arrival

| Code | Fix |
|---|---|
| `invalid_ticket` | Start again from the instance. Check the audience, signing key, clock, five-minute ticket lifetime and door generation. A restart ends browser starts in flight. |
| `already_signed_in` | The browser already holds the account named in the response. Sign out before starting another sign-in. |
| `account_not_invited` | An admin must invite the verified email. An email bound to another identity cannot be reassigned. |
| `account_deactivated` | An admin must reactivate the account. |
| `external_sign_in_only` | Use the sign-in service. Password sign-in, links and local recovery are unavailable in this mode. |
| `token_outdated` | Sign in again and create a new API token. A generation raise or a door generation reset ended the old one. |

The [door guide](sign-in-service.md) lists the ticket claims and browser exchange.

## Uploads and imports

### An upload says "Upload exceeds the size cap of … MB."

The file is larger than **Largest upload**. Raise it in **Settings** > **Limits**, on the **Imports** card. If the row is locked, change `DEZFIL_UPLOAD_MAX_MB` instead and replace the container.

A link import names its cap instead, as in "The remote file is … MB; the cap is … MB.": raise **Largest link import** the same way. [Limits](../api/limits.md) gives both ranges.

### An upload ends with "The connection dropped. The file may still have imported."

Something between the browser and Dezfil cut the upload, most often the proxy. nginx refuses any request over 1 MB unless its `client_max_body_size` allows more.

Look on the **Data** page first: the file may have arrived. Then raise the proxy's limit as [Reverse proxy and HTTPS](reverse-proxy.md#uploads-over-1-mb-fail-behind-nginx) shows. Imports and queries that fail after a minute behind nginx need its [read timeout](reverse-proxy.md#long-imports-or-queries-fail-after-a-minute-behind-nginx) raised.

### "The requested address is not reachable from this server"

A PostGIS connection, a link import or a service address points at a private network, which Dezfil refuses by default. Inside the container, `localhost` is the container itself, not your machine.

List the host or its range in `DEZFIL_EGRESS_ALLOWLIST` and replace the container. [Private addresses](what-leaves-the-instance.md#private-addresses) shows how, and which address reaches a database on the Docker host.

### A query or an import stops at its memory or time limit

| The message ends with | Change |
|---|---|
| `Narrow it down, or raise DEZFIL_QUERY_MEMORY_MB.` | `DEZFIL_QUERY_MEMORY_MB`, the memory that queries and tools share, then replace the container |
| `Reduce the work, or raise DEZFIL_TRUSTED_MEMORY_MB and restart.` | `DEZFIL_TRUSTED_MEMORY_MB`, the memory for imports and other data work, then replace the container |
| `An admin can change "Query time limit".` | **Query time limit** in **Settings** > **Limits** |
| `Change DEZFIL_QUERY_TIMEOUT_S and restart to change "Query time limit".` | `DEZFIL_QUERY_TIMEOUT_S`, then replace the container |

Both memory budgets come out of the machine's memory, so leave the container room for both. [Limits](../api/limits.md) lists every limit with its setting.

## Storage is full

```text title="Output"
This instance's storage is full: <free> free of <total>. Delete datasets or maps you no longer need, or ask an admin to free space.
```

| Symptom | Action |
|---|---|
| New file work is refused | Sign in and delete unwanted datasets or maps. Admins can clear **Service caches** in **Settings** > **System**. |
| Cleanup also answers `storage_exhausted` | The recovery reserve is finite. Free space elsewhere on the volume or enlarge it, keeping Dezfil's remaining files together. |
| The **Data** page or **Add data** shows "Storage is full: <free> free.", or the **Storage** card names the threshold | It goes once free space is above the threshold. |
| The log reports full or available storage | Each transition names the data folder and free bytes once. Repeated requests in the same state add no transition line. |
| An account shows **Deletion unfinished** | Free space for compaction, then click **Finish deleting** in the red note on **Users**. See [Delete an account](users.md#deactivate-or-delete-an-account). |

Retry above the [storage threshold](../api/limits.md#storage-space).

## The assistant and map pictures

### The assistant pane says "Add your own API key to use the assistant."

Nobody has a key. They can [add their own](../use/ai-key.md), or you set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` and replace the container. On the **Assistant** card of **Settings** > **System**, **Instance key** then reads **Set**.

For a key the provider refuses, or a provider the server cannot reach, see [Set up the assistant](assistant.md#troubleshooting).

### Map cards show no pictures

Admins see "No map pictures: this instance has no renderer." at the foot of the page. In **Settings** > **System**, click **Test** on the **Image renderer** row:

| The row says | Fix |
|---|---|
| **Not found**, and the test says "The image renderer's browser is not where its setting points." | `DEZFIL_CHROMIUM_PATH` names a file that is not there. In the container, remove the variable: the image brings Chromium where [Storage and programs](configuration/storage.md) says. A checkout needs Chromium added, as [Development setup](../contribute/development-setup.md#add-the-programs-the-container-brings) shows. |
| **Could not start** | Chromium is there, but its launch failed. If you set `DEZFIL_CHROMIUM_PATH`, check that it names a Chromium browser. |

After a fix, replace the container: Dezfil looks for the renderer as it starts, then once an hour. Image exports through the API or the assistant fail with "The image renderer's browser is not available on this instance." for the same reasons.

## Accounts and keys

### You forgot the admin password

In password mode, with no other admin to sign in, run `docker exec -it dezfil reset-password` on the server: it prints a one-time link to choose a new password. [Recover the admin account](users.md#recover-the-admin-account) has the rest, and [its messages](users.md#the-recovery-command-stops-with-a-message) what to do when it stops.

### A link says "This sign-in link is unavailable."

The link expired, was used, or was replaced by a newer one. An admin makes a new one on **Users**, as [Users](users.md#the-person-sees-this-sign-in-link-is-unavailable) shows. For a recovery link, run the script again.

### Saved addresses say "The instance’s encryption key cannot read the saved address. Save it again."

Dezfil runs with another encryption key than the one that saved them, often after a restore or a move. Saved PostGIS connections fail for the same reason.

[Back up and restore](backup-and-restore.md#saved-connections-or-service-addresses-fail-after-a-restore) says which key to put back, and what to save again when it is lost.

### The log says "DEZFIL_SECRET_KEY must be 64 hex characters (32 bytes)."

The key you set has another form, so Dezfil encrypted nothing with it. **Encryption key** still reads **Set**, and saving an address fails with "An unexpected server error occurred."

Give the variable the key you kept and replace the container, as [Docker Compose](docker-compose.md#settings-says-the-instances-encryption-key-cannot-read-the-saved-address-save-it-again) shows for `.env`.

## Next steps

- [Configuration](configuration.md): how a setting reaches the server, and where to see the value in effect.
- [Reverse proxy and HTTPS](reverse-proxy.md): serve Dezfil at your own domain.
- [Back up and restore](backup-and-restore.md): keep the data folder and its key safe.
- [Users](users.md): add people, and get back in when no admin can sign in.
