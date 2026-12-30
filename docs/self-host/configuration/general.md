---
title: "General"
summary: "Name the instance, write the sign-in page's message, choose where people land after they sign in, and link to your own imprint, privacy and help pages."
read_when:
  - "you want to give the instance a name or a sign-in message"
  - "you want to tell people whom to ask when they lose their password"
  - "you want people to land on another page after they sign in"
  - "you want published maps to link to your imprint, your privacy notice and a way to report a map"
  - "you want the side menu to link to your own help"
audience:
  - operator
  - agent
checked: none
order: 1
---

An admin sets the first four on the **General** tab of **Settings**. They have no variables, so nothing locks them, and a change applies at once.

The two [links to your own pages](#link-to-your-own-pages) are variables alone.

<!-- settings-general:start -->

| Setting | Variable | Settings key | Default | Values | What it does | Changes |
|---|---|---|---|---|---|---|
| **Instance name** |  | `instanceName` | unset | Text, up to 80 characters | Name beside the wordmark and in browser titles. | In Settings, live |
| **Sign-in** › **Message** |  | `signInMessage` | empty | Text, up to 280 characters | Optional message on the sign-in page. | In Settings, live |
| **Lost password contact** |  | `lostPasswordContact` | empty | Text, up to 120 characters | Contact line for password recovery; empty uses the built-in line. | In Settings, live |
| **Landing page** |  | `landingPage` | `home` | `home`, `projects`, `maps`, `workflows`, `data` or `sql` | Preferred entry destination after sign-in. | In Settings, live |
| **Operator's page** | `DEZFIL_OPERATOR_URL` |  | unset | An `https` address, or `http` on `localhost`, without a user name or password; any other value shows no link | The page that says who runs this instance: its imprint, its privacy notice and how to report a map. Every published map and embed links to it. | By variable, after a restart |
| **Help page** | `DEZFIL_HELP_URL` |  | unset | An `https` address, or `http` on `localhost`, without a user name or password; any other value shows no link | The operator's own help. The side menu links to it for everyone signed in. | By variable, after a restart |

<!-- settings-general:end -->

The sign-in page shows the message as plain text, and names the contact in its lost-password line. The landing page is for people who asked for no page: whoever followed a link to a map gets that map after signing in with a password. [Configuration](../configuration.md) shows how a change in Settings applies.

## Link to your own pages

A published map can tell its readers whose server it is on. Set the variables where you set the others, as [Configuration](../configuration.md) shows, and restart:

```yaml title="compose.yaml"
services:
  dezfil:
    environment:
      DEZFIL_OPERATOR_URL: "https://maps.example.com/about"
      DEZFIL_HELP_URL: "https://maps.example.com/help"
```

| Setting | Where the link is | Who sees it |
|---|---|---|
| **Operator's page** | **Contact and privacy**, in the lower right corner after **made with Dezfil** | Everyone who opens a published map or an embed |
| **Help page** | **Help**, below **Docs** in the side menu | Everyone signed in |

On the operator's page, put your imprint, your privacy notice and a way to report a map, or links to them. Both links open in a new tab.

A variable that is unset shows no link. Neither does an address that is not `https`, or `http` on `localhost`, nor one with a user name or a password. Dezfil then names the variable in its log as it starts.

With a sign-in service, the side menu also has **Manage account**, which needs no variable of its own: see [An external sign-in service](external-sign-in.md).
