---
title: "Security and rules"
summary: "Set how long sign-ins and links last, the shortest password, and who may create tokens, publish, embed, add connections and import."
read_when:
  - "you want people to stay signed in for a shorter or longer time"
  - "you want only admins to publish, create tokens, add connections or import from links"
  - "you want to limit which sites may embed a published map"
  - "you want to close every published map at once, as after a restore, and open them again later"
audience:
  - operator
  - agent
checked: none
order: 5
---

An admin sets these on the **Security**, **Publishing** and **Data & services** tabs of **Settings**, and a change applies at once. The rules have no variables of their own, save the four of the pause, which variables alone set when the server starts. The token lifetime takes a separate bound from **Limits**.

<!-- settings-rules:start -->

| Setting | Variable | Settings key | Default | Values | What it does | Changes |
|---|---|---|---|---|---|---|
| **Stay signed in for** |  | `security.sessionDays` | `30` days | `1`, `7`, `30` or `90` | How long a session lasts after its last use. A session keeps the expiry it holds; its next use renews it by this length. | In Settings, live |
| **Invite and reset links last** |  | `security.linkDays` | `7` days | `1`, `3`, `7` or `14` | How long an invitation or a password reset link stays valid. A link keeps the lifetime it was issued with. | In Settings, live |
| **Failed sign-ins before a pause** › **Per account** |  | `security.failedPerAccount` | `5` per 15 minutes | A whole number from 3 to 100 | Failed sign-ins for one account, within a fixed 15 minutes, before its next attempt pauses. Wrong current passwords on password and email changes pause those changes at the same count, counted apart. Never above the count per address. | In Settings, live |
| **Failed sign-ins before a pause** › **Per address** |  | `security.failedPerAddress` | `20` per 15 minutes | A whole number from 10 to 1,000 | Failed sign-ins from one network address, within a fixed 15 minutes, before its next attempt pauses. Never below the count per account. | In Settings, live |
| **Shortest password** |  | `security.passwordMin` | `8` characters | A whole number from 8 to 64 | The fewest characters a password set from now may have. Passwords set earlier keep signing in. | In Settings, live |
| **Who may create tokens** |  | `tokens.create` | `everyone` | `everyone` or `admins` | Whether every account or only admins may create API tokens. Tokens made earlier keep working. | In Settings, live |
| **New tokens expire after** |  | `tokens.expiry` | `never` | `never`, `30d`, `90d` or `1y` | The lifetime a new API token takes, from its creation. Tokens made earlier keep their own. | In Settings, live |
| **Who may publish** |  | `publishing.publish` | `everyone` | `everyone`, `admins` or `none` | Whether every account, only admins or no one may publish a map or change a publication. Published maps stay public and can be unpublished. | In Settings, live |
| **Embedding on other sites** |  | `publishing.embedding` | `any` | `any`, `listed` or `off` | Which other sites may show a published page in a frame: any site, only the listed sites (at least one), or none. | In Settings, live |
| **Embedding on other sites** › **Listed sites** |  | `publishing.embedSites` | none | Up to 50 sites, each `http` or `https` with a host and an optional port | The sites that may show a published page in a frame while embedding is limited to listed sites; never empty while it is. | In Settings, live |
| **Who may add database connections** |  | `connections.create` | `everyone` | `everyone` or `admins` | Whether every account or only admins may add a database connection. Connections made earlier keep working. | In Settings, live |
| **Who may import from links** |  | `imports.links` | `everyone` | `everyone` or `admins` | Whether every account or only admins may import from web addresses and cloud storage. Tables from links keep refreshing. | In Settings, live |
| **Pause public access** | `DEZFIL_PAUSE_PUBLIC_ACCESS` |  | off | `0`, `false` or `off` leaves public access open, in any letter case; any other value pauses it, `no` among them | Whether published maps, their embeds and their data answer as unavailable, to everyone. Sign-in and the health check stay open, and signed-in work goes on. | By variable, after a restart |
| **Note during a pause** | `DEZFIL_PAUSE_NOTE` |  | unset, a built-in sentence | Text | The sentence an admin reads on every page while published maps are paused. | By variable, after a restart |
| **Link during a pause** | `DEZFIL_PAUSE_LINK` |  | unset, the steps in these docs | An `https` address, or `http` on `localhost`, without a user name or password; any other value leaves the built-in link | The page that sentence leads an admin to, such as where the pause is lifted. | By variable, after a restart |
| **Words of that link** | `DEZFIL_PAUSE_LINK_TEXT` |  | unset, How to lift the pause | Text | What the link to your own page says; the built-in link keeps its own words. | By variable, after a restart |

<!-- settings-rules:end -->

- A rule refuses new actions and takes nothing away. A refused action answers `403 rule_refused`, with `error.rule` naming the rule, and the screens show that action disabled.
- Every signed-in account and agent reads the rules it follows as `rules` in `GET /api/config`, with the shortest password as `passwordMin`.

## Pause public access

Start Dezfil with `DEZFIL_PAUSE_PUBLIC_ACCESS=1` to close what people reach without a sign-in: every published map, its embeds and its data. Use it when you [restore a backup](../backup-and-restore.md#restore), so owners can check their maps first. The pause holds until you start it without the variable, and it leaves no mark in the data folder.

| During a pause | What people get |
|---|---|
| A published map's link or embed, live or not | A page that says **Map unavailable**, with status 503 |
| The calls under `/api/published/` | `503 public_access_paused`, with or without a credential |
| The sign-in pages, sign-in links and `GET /api/health` | The same as without a pause |
| Everything behind a sign-in | The same as without a pause, with the maps marked **Paused** and the reason in the top bar. Publishing and unpublishing are kept, and readers see the result once the pause is lifted |

Admins read a sentence and a link to these steps under that mark. `DEZFIL_PAUSE_NOTE`, `DEZFIL_PAUSE_LINK` and `DEZFIL_PAUSE_LINK_TEXT` put your own in their place, such as your status page. Everyone else reads that whoever runs the server lifts the pause.

To check that the pause is on, ask the server's health:

```sh title="Terminal"
curl http://localhost:3000/api/health
```

```json title="Output"
{"status":"ready","publicAccessPaused":true}
```

Without `publicAccessPaused`, published maps are open. The server's log also says at start that public access is paused, and `GET /api/config` carries `publicAccessPaused` as `true` or `false`.

To lift the pause, [replace the container](../configuration.md#set-a-variable) without the variable. A plain restart keeps it. Each link opens again at the address it had.

## Token lifetimes

| **Longest token lifetime** on **Limits** | **New tokens expire after** offers |
|---|---|
| `none`, the default | `never`, `30d`, `90d`, `1y` |
| `30d` | `30d` |
| `90d` | `30d`, `90d` |
| `1y` | `30d`, `90d`, `1y` |

Set `tokenLifetimeMax` through the instance settings operation, or lock it with `DEZFIL_TOKEN_LIFETIME_MAX`. [Limits](../../api/limits.md#limits-an-operator-changes) lists its values and how to change it.

A stored `tokens.expiry` above the bound reads as the bound in `GET /api/config` rules and in the settings row's `value`. Its `storedValue` stays unchanged.

New tokens take that effective lifetime. Existing tokens keep their expiry, including tokens without one. Sign-in mode does not change the bound.

For clients, the settings row's `write.values` contains the offered choices. Submitting a choice above the resulting bound answers `400 invalid_request`; the whole settings change is refused.

Lowering the bound alone leaves the stored rule intact. Removing the bound makes that rule effective again.

## Sign everyone out

An admin can end every account's sessions and API tokens in either sign-in mode.

1. In **Settings**, under **Instance**, open **Security** and click **Sign everyone out**. You should see **Sign everyone out?** and what ends.
2. Click **Sign everyone out** again. You should see the sign-in page: your own session ended too.

Through the API:

```sh title="Terminal"
curl -s -X POST https://maps.example.com/api/instance/sign-out \
  -H "Authorization: Bearer <ADMIN_TOKEN>"
```

```json title="Output"
{"signOutGeneration":1,"doorGeneration":0}
```

The numbers are the stored generations after the raise. Each call increases `signOutGeneration`; `doorGeneration` stays unchanged. Over MCP, `sign_everyone_out` requires confirmation and names the caller's credentials too.

Every session and token made before either generation rose loses access, including yours. Older assistant work is interrupted and parked runs end. Accounts, roles, memberships and identity bindings stay unchanged.

Sign in again and make new tokens. Old tokens answer `401 token_outdated`. An external ticket's higher door generation, or a raised startup floor, has the same effect on earlier credentials.

For a leaked door key, an operator's [door generation reset](external-sign-in.md#recover-from-a-leaked-door-key) ends every credential even when it lowers the door generation. It changes no account.

In [external sign-in mode](external-sign-in.md), session and token lifetimes still apply. Password and link settings stay stored but those sign-in methods are unavailable. Failed arrivals use the per-address allowance.

[Configuration](../configuration.md) shows how a change in Settings applies.
