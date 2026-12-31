---
title: "Your settings"
summary: "Change your look, light or dark, how your lists are laid out and sorted, and your name, picture, email and password."
read_when:
  - "you want the dark theme, another color, typeface, background or panel style, or the side menu always open"
  - "a layer's settings in the map builder are too long, or you want data cards to show where the data lies"
  - "you want your maps, data, workflows or projects as a list, or sorted another way"
  - "you want to change your display name, picture, email or password"
  - "you want to know which choices follow you to another browser"
audience:
  - user
checked: none
order: 9
---

![The Appearance tab of Settings: the You and Instance groups in the column on the left, a Preview of a map in the builder above the cards, and the Color and contrast card with a picture for each color, Kelp picked](../images/use/settings-appearance.webp)

Your own settings sit under **You** in **Settings**: **Account**, **API & MCP** and **Appearance**. Your look and your list choices change only what you see.

## Change the look

1. Click **Settings** at the foot of the side menu, then **Appearance**.
2. In the **Color** row, click **Harbor**.

![The Appearance tab after picking Harbor: the side menu, the column, the Preview and the Color and contrast card tinted blue, and Reset to Dezfil's default at the right of the Settings heading](../images/use/settings-look-harbor.webp)

You should see the whole workspace take the new color at once, and **Saved** beside the row for a moment.

Above the cards, **Preview** shows a small builder over a map in your look. It stays in sight as you scroll, so you see what a pick does to the cards and panels over a map.

There is no Save button: each pick is kept the moment you click it. Every row works the same way, and its first choice is Dezfil's default.

| Card | Row | Choices | What it changes |
|---|---|---|---|
| **Color and contrast** | **Color** | **Kelp**, **Harbor**, **Heather**, **Slate** | The interface's tint: accents, primary buttons, active marks, focus and the background's ink. Never a data color. |
| | **Contrast** | **Standard**, **More contrast** | Borders, dividers and quieter text. **More contrast** makes them stronger in both themes. |
| **Panels and background** | **Panels** | **Glass**, **Liquid**, **Paper** | How cards and panels are drawn: frosted glass, liquid glass with a light on its rim, or opaque paper with no blur. |
| | **Transparency** | **Clear**, **Medium**, **Firm** | Shown while **Panels** is **Liquid**: how much of the map shows through its cards and panels. **Firm** shows the least and reads best over any map. |
| | **Background** | **Atlantic chart**, **Plain**, **Graticule**, **Hex lattice** | The texture behind the workspace and in the header bar. **Plain** has none. |
| **Text** | **Typeface** | **Inter**, **System** | The face of everything you read: Inter, or your computer's own. Identifiers and values keep the mono face. |
| **Layout** | **Corners** | **Rounded**, **Soft** | The rounded edges of cards, fields, buttons and panels. **Soft** is tighter. |
| | **Side menu** | **Opens on hover**, **Always open**, **Icons only** | How the side menu opens: when your pointer or focus rests on it, always open with labels, or icons only. In a window narrower than 760 pixels it always opens over the page, with the button at its top. |
| **Extras** | **Short layer settings** | **Off**, **On** | [How much of a layer's settings](#show-less-of-a-layers-settings) the map builder shows at first. |
| | **Small maps on data cards** | **Off**, **On** | Whether a dataset's card on **Data** [shows where its data lies](#see-where-your-data-lies). |

To go back, click **Reset to defaults** at the top right of a card. It shows while one of the card's rows differs from the default, and returns every row of the card, **Transparency** too while it is out of sight.

**Reset to Dezfil's default**, at the right of the **Settings** heading, returns every pick at once. It shows while any pick differs from the default.

Either reset turns into **Undo** for six seconds, and stays while your pointer or focus rests on it.

People who open your published maps see Dezfil's default look, whatever you picked.

### Show less of a layer's settings

A layer's panel in the map builder shows every visualization type and opens every section. For a shorter one, set **Short layer settings** in the **Extras** card to **On**. A map open in another tab of the same browser follows at once. With it on:

- **Visualization** leaves out the types the layer's data rules out, and says why: **The other types need points.** or **Arc and Line need an origin and a destination.** A type that is off only because the layer draws as map tiles stays, grayed out.
- **Visualization** and the section with the layer's color start open, and the others start closed. A closed section says what is set, such as **Single color, 1.2** for an outline or **Automatic** for a tooltip.

A section you open or close yourself stays that way for that layer until you reload the page.

### See where your data lies

On **Data**, in **Grid view**, a dataset's card has a drawing of its kind of shapes, with its number of rows over it. For a small map instead, set **Small maps on data cards** in the **Extras** card to **On**. A **Data** page open in another tab of the same browser follows at once. With it on:

- The map shows the dataset's own shapes, light or dark as your theme is. The name comes first, and the number of rows and the size stand in small under it.
- The server makes a map the first time its card is on somebody's screen, one after the other, and makes the pictures of maps and image exports first. So new cards get theirs bit by bit, on their own. A dataset that changed gets a new one.
- A dataset without geometry, one without a single shape, and one whose map cannot be made keep the drawing.

The map of a large dataset shows some of its rows, taken evenly from all of them.

## Switch between light and dark

Click the theme button at the right of the top bar: a moon while the page is light, a sun while it is dark.

You should see the page switch at once. Dezfil starts light. In the builder, a map on the **Auto** basemap follows the theme.

To find the button from Settings, type `dark` in **Search settings** and choose **Light or dark**. You should see the theme button light up for a moment.

> [!NOTE]
> Switching the theme while your own published map is open in the builder switches the theme its readers see as well.

## Lay out and sort your lists

**Maps**, **Data**, **Workflows** and **Projects** each have a **Sort** dropdown and two buttons, **Grid view** and **List view**, in the bar above the list.

1. Open **Maps** in the side menu.
2. Click **List view**. You should see your maps as rows, with the columns **Map name**, **Project**, **Layers**, **Status** and **Last changed**.
3. Under **Sort**, choose **Name A–Z**. You should see the rows in alphabetical order.

![The Maps screen in List view, sorted Name A–Z: three maps as rows with their Map name, Layers, Status and Last changed, one of them Published, under the Sort dropdown and the Grid view and List view buttons](../images/use/settings-maps-list.webp)

Each screen keeps its own layout and sort. The next time you open it, it opens the same way. A project's page keeps its view too.

| Screen | Sort choices | Starts with |
|---|---|---|
| **Maps** | **Recently changed**, **Recently created**, **Name A–Z** | **Grid view**, **Recently changed** |
| **Workflows** | **Recently changed**, **Recently created**, **Name A–Z** | **Grid view**, **Recently changed** |
| **Data** | **Recently updated**, **Name A–Z**, **Row count**, **Size** | **Grid view**, **Recently updated** |
| **Projects** | **Recently changed**, **Name A–Z**, **Largest** | **Grid view**, **Recently changed** |

## Change your name or email

1. Click your picture or initials at the foot of the side menu. **Settings** opens on **Account**.
2. Change **Display name** (up to 80 characters) or **Email**. **Save** and **Cancel** appear while a field differs from what is saved.
3. For a new email, also type your password in **Current password to change email**.
4. Click **Save**. You should see **Saved** beside the field.

You sign in with the new email from then on.

Your **SQL name** stays as it is. Other people's queries name your datasets with it, as [Query with SQL](sql.md#other-peoples-datasets) shows.

If your Dezfil signs people in through a sign-in service, **Email** is read-only, with the line **Your email comes from the sign-in service.** Change it at that service; Dezfil takes the new email the next time you sign in. **Display name** works as above.

## Set your picture

1. On **Account**, click **Change** beside your initials.
2. Choose a JPEG, PNG or WebP image of up to 10 MB. You should see your picture in place of your initials, on the card and in the side menu.

There is no Save button: the picture is kept the moment you choose it. A name, email or password you are typing stays as you left it, unsaved, and **Cancel** leaves the picture.

Dezfil crops the picture to a square from its middle and keeps its own copy, without the camera, place or time the photo recorded. Everyone signed in to your Dezfil sees it wherever Dezfil shows you, such as **Users**, **Share** and your work in their lists. People who open your published maps never see it.

To go back to your initials, click **Remove**.

## Change your password

![The Account tab: the round picture showing the initials beside Change and the note that pictures are cropped to a square, then Display name, the SQL name beneath it, Email, and Change password opened with Current password and New password fields](../images/use/settings-account.webp)

1. On **Account**, click **Change password**.
2. Fill in **Current password** and **New password**. The line under **New password** names the fewest characters it needs.
3. Click **Change password**. You should see **Password changed**.

Your other browser sessions end, so those browsers ask you to sign in again. Your API tokens keep working.

If your Dezfil signs people in through a sign-in service, **Account** has no **Change password**. Your password, if you have one, belongs to that service.

## The other tabs

- **API & MCP** holds **API / MCP tokens** and the **MCP server** card. The [API quickstart](../api/quickstart.md) and [Connect an AI agent](../api/mcp.md) show how to use them.
- **Assistant** holds [your own AI key](ai-key.md).
- Under **Instance**, **General** shows the instance's name and its sign-in settings. Only admins change them; [Configuration](../self-host/configuration.md) covers the tabs an admin sees.
- **Search settings**, at the top of the column, finds any setting by its name.

## Where your choices are kept

| Choice | Where you change it | Kept |
|---|---|---|
| Your look | **Settings** › **Appearance** | With your account, in every browser you sign in on |
| Layout and sort of a list | **Maps**, **Data**, **Workflows**, **Projects** | With your account, for each screen |
| Layout of a project's page | **Grid view** or **List view** on the page | With your account, one for all projects |
| SQL source grouping | **By person** or **By project** in **SQL**, as [Query with SQL](sql.md#other-peoples-datasets) shows | With your account |
| Light or dark | The theme button in the top bar | In this browser only |
| Name, picture, email and password | **Settings** › **Account** | With your account |

Your SQL draft and query history stay in each browser too, as [Query with SQL](sql.md) explains.

## Troubleshooting

**"Enter your current password to change your email." shows under the password field.** You changed **Email**. Type your password in **Current password to change email**, then click **Save**.

**The card says "An account already uses this email address."** Another account has that email. Choose another one, or ask an admin.

**The card says "Enter your current password."** The current password you typed is wrong. Type it again.

**The card says "Too many wrong current passwords. Try again later."** After too many wrong current passwords, Dezfil pauses your password and email changes. Wait up to 15 minutes.

**The card asks for more characters, or says "This password is too common. Choose a different one."** Choose a longer password that is less common.

**Another browser shows another theme or look.** The theme belongs to each browser: click the theme button there. A page already open takes your new look when you reload it. The picks in **Extras** are the exception: a page open in another tab of the same browser takes them at once.

**The card says "The file is an SVG image. Choose a still JPEG, PNG or WebP image."** Dezfil keeps still JPEG, PNG and WebP pictures only, never an SVG, a GIF or an animated image. Save the picture as a JPEG or PNG and choose it again. Your picture stays as it was.

**The card says "The file is over the 10 MB limit for a picture, which is fixed."** Choose a smaller file. [Limits](../api/limits.md) lists the picture's limits.

**You forgot your password.** Ask an admin to open your account in **Users** and click **Reset password**. They get a sign-in link to pass to you. [Users](../self-host/users.md) has the details. If your Dezfil signs people in through a sign-in service, recover it at that service.

## Next steps

- Build on what you see: [Build a map](build-a-map.md).
- Query your datasets and other people's: [Query with SQL](sql.md).
- Read and change the same preferences from a script with `GET /api/settings` and `PATCH /api/settings`: the [operation reference](https://dezfil.io/docs/api/reference/system/#get-api-settings).
