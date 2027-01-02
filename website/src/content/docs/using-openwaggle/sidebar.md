---
title: "The sidebar"
description: "Find sessions and chats, search them, open pages such as Usage & Cost, and arrange the sidebar to suit how you work."
order: 1
section: "Using OpenWaggle"
kind: "guide"
---

The sidebar on the left of the main window lists your sessions and chats, and holds the pages you come back to, such as **Scheduled tasks** and **Usage & Cost**. This page goes through it from top to bottom: how to find a session, what its row tells you, and how to arrange the sidebar the way you work.

## What the sidebar holds

From top to bottom:

- The title bar, with the OpenWaggle name and **Hide sidebar** at its right end.
- **Pages**, the places you come back to.
- The toolbar, with **Search**, **New session** and **Open project folder**.
- **Pinned**, the sessions you pinned. It appears once you pin one.
- **Projects**, which groups sessions by project, and **Chats**, the sessions that belong to no project. **Projects** comes first unless you swap them. Projects with no active sessions hide from **Projects** automatically until you start a draft in one.
- The state chips, which count your listed sessions by state, such as **Working**, **Error**, or **Done**, when any session is not idle.
- **Settings**, with the update button beside it while an update is on its way. See [Update OpenWaggle](/docs/configuration/app-settings#update-openwaggle).

![The whole sidebar, with Pages and More, the toolbar, two pinned sessions, the projects, Chats, the state chips and Settings](/screenshots/sidebar.png)

**Pinned**, **Projects** and **Chats** each scroll on their own, so a long list in one never pushes another out of sight. **Projects** takes the height that is left over. **Pinned** shows up to five rows before it scrolls. A section with nothing to list shrinks to its heading.

To start a session, click **New session** in the toolbar or press `Cmd+N` on macOS or `Ctrl+N` on Windows and Linux. The **Start new session** picker lists **No project (New chat)** at the top, every project you have opened (including hidden projects with no sessions), **Add project folder…** and **Clone a repository…** at the bottom. Click **⋯** on any project row in the picker to open it in Finder, rename it, mute its notifications or remove it. Hold `Shift` while clicking **New session** to skip the picker and start a draft directly in the open project, or a chat while a chat is open. Press `Esc` or click outside the picker to close it.

The picker lists the projects you use most first, by how many sessions you started in each in the last 30 days. Archived sessions count, workers do not. Projects you have not used in that time follow in alphabetical order. To keep a project at the top, click the star on its row, or choose **Add to favorites** from its **⋯** menu. Starred projects get their own **Favorites** group above **Projects**. The star shows on every favorite, and on other projects when you point at the row. Click it again, or choose **Remove from favorites**, to move the project back. Favorites only change the order in the picker. The sidebar's **Projects** section keeps its own order.

To set how tall **Chats** grows before it scrolls, drag the line between **Chats** and **Projects**. The line brightens when you point at it. You can also press `Tab` until the line has focus and use the up and down arrow keys, which move it one row at a time. **Chats** keeps at least two rows.

### Project icons

Each project shows an icon beside its name, in **Projects** and in the **Start new session** picker. OpenWaggle looks for one in the project folder and stops at the first image it finds. Icons the project declares come first, which are the `<link rel="icon">`, `shortcut icon` and `apple-touch-icon` links in `index.html` (in the folder, `public/` or `src/`) and the `icons` of `manifest.json`, `site.webmanifest` or `manifest.webmanifest`. Next come the usual files, such as `favicon.svg`, `favicon.png` or `favicon.ico` in the folder, `public/`, `static/`, `app/`, `src/app/` or `assets/`, the Next.js `app/icon` and `app/apple-icon` files, `build/icon.png`, `resources/icon.png` and logos in `.github/`. In a monorepo, OpenWaggle then repeats the search in each folder under `apps/` and `packages/` and in `website/`. A file over 512 KB is skipped.

When the folder has no icon and the project's `origin` remote is on github.com, the project shows the avatar of the repository's owner. OpenWaggle downloads it from github.com without signing in, sends no token or cookie, and keeps the copy for 7 days. If you are offline, it uses the copy it has. Other Git hosts never get a request. To stop these downloads, turn off **Use git host avatars as project icons** in **Settings > Appearance**. Icons found in the project folder keep working.

With no image at all, the project shows its monogram, up to two letters on a tinted rounded square. The letters come from the name the project shows, so they follow a rename.

| Name | Monogram | Why |
| --- | --- | --- |
| `TC-mapping`, `OpenWaggle` | **TC**, **OW** | Two or more capitals give the first two. |
| `project-knowledge`, `3d-viewer` | **PK**, **3V** | Otherwise the first letter of the first two words. Words split at `-`, `_`, `.`, `/`, `@` and spaces. |
| `gosafe`, `myApp` | **GO**, **MY** | A single word gives its first two letters. |

The tint is one of six colors picked from the project's path, so a project always keeps the same one. OpenWaggle shows the monogram first and swaps an image in when it arrives. It looks again when you open the picker, so a new icon file shows within about a minute.

### Fold Projects or Chats

Click **Projects** or **Chats** on its heading to fold the section to its heading, and click it again to unfold it. The heading keeps its count and its buttons while it is folded. From the keyboard, press `Tab` until the heading has focus, then press `Enter` or `Space`.

- When you fold **Chats**, **Projects** takes the space **Chats** used.
- When you fold **Projects**, **Chats** grows into the space **Projects** used, up to the height of all its rows.

While either section is folded, the line between them is gone, because there is nothing to share. The height you dragged **Chats** to comes back when you unfold. A folded section unfolds when you add to it from its own controls: **New chat** on the **Chats** heading unfolds **Chats**, and opening a project folder, picking a project in **Start new session** or moving a chat to a project unfolds **Projects**. Opening a session from search or anywhere else leaves it folded, and so do Shift+clicking **New session**, **New chat** from the picker or shortcuts, and the command palette.

To hide the sidebar, click **Hide sidebar** or press `Cmd+B` on macOS or `Ctrl+B` on Windows and Linux. **Show sidebar** at the top left of the window brings it back.

### Clone a repository

**Clone a repository…** is in the **Start new session** picker beside **Add project folder…**. You also find it in the command palette, in the project menu above the composer, and on the welcome screen.

The dialog has two ways in. **From host** lists the repositories of the account you signed in with on GitHub, GitLab or TanStack Source, and of its organizations and groups. Type to search. **From URL** takes an HTTPS or SSH address. A host OpenWaggle does not know is cloned as plain Git, with your own SSH keys and Git credentials, and OpenWaggle never sends it a provider token. OpenWaggle refuses `file://` paths, `ext::` addresses and addresses that start with a dash.

Pick the parent folder and the folder name, then click **Clone repository**. The parent folder starts as the one you cloned into last, or else the parent of your latest project. Click **Choose…** to pick another.

The clone runs in the background. The sidebar shows its progress with **Cancel**, and **Try again** if it fails. When it finishes, the folder becomes a project and the banner offers **Open project**. You can open a draft session on the folder while it clones. The composer waits, and sending works once the clone is done. If the repository is already a project through any of its remotes, the dialog offers **Open existing project** instead of a second copy.

### When the window is short

The sidebar itself never scrolls. When the window is too short for everything, **Projects** keeps room for four rows and the other sections give up space in this order:

1. **Pages** moves its rows into **More**, one at a time, until only **More** is left.
2. **Chats** gives up rows, down to two.
3. **Pinned** gives up rows, down to two.
4. **Pages** folds to its heading.

When you fold **Projects**, it keeps no room, and **Chats** takes what the other sections leave.

As the window grows, the rows come back in the reverse order. Your page order stays as you set it.

## Open a page

A page is a place you come back to, as opposed to a preference you set once in [Settings](/docs/configuration/app-settings). Each page has a row under **Pages**, and opens in the main area beside the sidebar, which stays where it is. The row of the open page is highlighted. Opening a session leaves the page.

There are ten pages. These five show as rows at first:

- **Pull requests & Issues**, the pull and merge requests that wait on your review, the ones you opened, the issues assigned to you and the others you take part in, on every GitHub, GitLab and TanStack Source host you connected. Its number adds the requests that wait on your review to the open issues assigned to you. See [The Pull requests & Issues page](/docs/using-openwaggle/pull-requests-page).
- **Scheduled tasks**, every task in every project. See [Scheduled tasks](/docs/using-openwaggle/scheduled-tasks).
- **Memory**, the notes the agent keeps about you. See [Memory](/docs/using-openwaggle/memory).
- **Usage & Cost**, what your sessions spent. See [Usage and cost](/docs/using-openwaggle/usage-and-cost).
- **Archived items**, to find and restore archived sessions. See [Find and restore archived sessions](#find-and-restore-archived-sessions) below.

The other five are behind **More**:

- **Skills**, the project's skills. See [Skills](/docs/extending/skills-system).
- **Agents**, the worker limits and the project's agent definitions. See [Agent definitions](/docs/extending/agent-definitions).
- **Extensions**, the extensions you installed and **Browse** to find more. See [Extensions](/docs/extending/plugins).
- **MCP**, your MCP servers. See [MCP connections](/docs/configuration/mcp).
- **Waggle Mode**, your Sequential Waggle pairs, Parallel Waggle lineups and their defaults. See [Waggle](/docs/using-openwaggle/waggle-mode).

These lists show the order of a new install. An update that adds **Pull requests & Issues** puts it first too, unless you arranged your pages before. Then it keeps your order and puts it last, behind **More**. To bring it forward, choose **More**, then **Arrange pages…**, and move **Pull requests & Issues** above the line. [Arrange the pages](#arrange-the-pages) has the other ways.

**More** shows how many pages it holds. Click it to open one of them. The settings each page holds are listed in the [Settings reference](/docs/reference/settings#sidebar-pages).

![The Pages section with its More menu open, listing Skills, Agents, Extensions, MCP and Waggle Mode, then Arrange pages…](/screenshots/sidebar-pages-more.png)

A page's row shows only its name, with three exceptions. **Pull requests & Issues** shows how many things wait on you, the requests that wait on your review plus the open issues assigned to you, or a number with a **+** when a host has more than it read. Point at it to read the two parts. **Usage & Cost** shows what you spent today, once you have spent something. **Scheduled tasks** shows a dot when a task needs your attention. When **Scheduled tasks** is behind **More**, the dot shows on **More**. When **Pull requests & Issues** is behind **More**, **More** shows its number, after a pull request icon.

Click **Pages** to fold the section to its heading, and click it again to unfold it. OpenWaggle remembers the fold. **Projects** and **Chats** fold the same way, as [Fold Projects or Chats](#fold-projects-or-chats) describes.

### Arrange the pages

You choose the order of the pages, and with it which ones show as rows. No page can be hidden. There are three ways to move a page:

- Drag it. Drag a row up or down among the rows that show, or onto **More** to put it behind **More**. To bring a page out, open **More** and drag the page from the menu onto a row. It takes that row's place, and the last row moves into **More**.
- Focus a row and press `Option+ArrowUp` or `Option+ArrowDown` on macOS, or `Alt+ArrowUp` or `Alt+ArrowDown` on Windows and Linux. On the last row, the down arrow moves the page into **More**.
- Choose **More**, then **Arrange pages…**. It lists every page in your order, with a move up and a move down button on each, and a line after the fifth page. Pages above the line show as rows, and pages below it are in **More**. Each move applies at once. **Reset order** puts back the default order, and **Done** closes the list.

From the keyboard, **Arrange pages…** is the way to bring a page out of **More**.

## Find a session

### Search

Click **Search** in the toolbar, or press `Cmd+F` on macOS or `Ctrl+F` on Windows and Linux, and type. While the field holds text, one list of matching sessions takes the place of **Pinned**, **Projects** and **Chats**, while **Pages** and the toolbar stay in place. Search matches a session's title, its project's name and the pull or merge requests it links. Type a request's number, such as `#212`, `!212` for a GitLab merge request, or just `212`, or words from its title. A request you unlinked doesn't count. The best matches come first: a session whose request has the number you typed, then a title that starts with what you typed, then a title with a word that starts with it, then a title that contains it, then sessions whose project's name or request title matched. Within each of those, the most recent session comes first.

Each row names the session's project, or says **Chat** for a chat. A worker found this way names the session that started it. A session found by a request shows that request's number and state on its row, with its title when you point at it. When nothing matches, the list says **No sessions match**.

![Search with "the" typed, listing chats first, then sessions in jotter and OpenWaggle, with two workers named by the session that spawned them](/screenshots/sidebar-search.png)

While you type in the field:

- The up and down arrow keys move through the list.
- `Enter` opens the highlighted session, or the first one when none is highlighted.
- `Escape` clears the search and brings the sections back.

With fewer than three characters, search looks only at the sessions the sidebar has already loaded, unless you typed a request's number. From three characters it also searches the sessions the sidebar has not loaded yet, and adds them at the end of the list as they arrive. Archived sessions are never in the list. Find them on the **Archived items** page.

Search never hides rows inside **Projects** or **Chats**. Those lists always show every session. OpenWaggle forgets the search and any active state chip when you quit.

### Show sessions in one state

The state chips sit above **Settings**. Each chip names a state and counts the sessions the sidebar lists in that state across **Pinned**, **Projects**, and **Chats**, such as **Error 1**, **Working 2**, or **Done 1**. Idle sessions have no chip, and the row of chips disappears when every session is idle.

Click a chip to open the search list limited to that state, across every project and chat, including collapsed projects. The most recent session comes first, and you can type in the search field to narrow it further. Click the chip again, or press `Escape`, to bring the sections back.

The counts cover only the rows the sidebar lists. Unpinned workers stay in the Hive panel and are never counted here. Opening a **Done** session clears it from the count.

### See what a collapsed project holds

A project's heading counts its sessions by state, one small badge per state, such as **Error 1** or **Working 2**. A session that finished since you last opened it counts as **Done**, in a muted badge. Idle sessions are not counted, and a project with nothing to report shows how many sessions it has instead.

The counts cover only the rows the project lists. Workers stay in the Hive panel and are never counted here. When a worker needs you, its Queen's row says so. See [Hives and sessions](/docs/using-openwaggle/hives-and-sessions).

To clear a **Done** count, open the session.

## Read a session's row

Each of **Pinned**, **Projects** and **Chats** chooses one of three row layouts:

- **1-Line** shows the status icon when non-idle, the title and the time of last activity on one line. A session linked to a pull or merge request shows its glyph before the time, a Queen shows its worker count, and a popped-out session shows the pop-out icon.
- **Compact** adds a second bar under the title for the workspace branch, divergence, worktree diff delta, running terminals, Queen worker badge and linked pull request.
- **3-Zone** puts a dedicated status and timing strip above the title when a session is active, finished, or carrying an idle signal (**Waiting on your edit**, workers needing you, **Popped out**, **Unsent draft**, or running terminals). Quiet idle cards omit that top strip and place the time beside the title, while the bottom bar shows telemetry.

New installs start with **3-Zone** in **Projects** and **Compact** in **Pinned** and **Chats**. Plain idle cards without a pull request, Queen workers, divergence, worktree diff, unsent draft or running terminals auto-fold to one line until you turn **Auto-fold quiet idle** off.

Rows that need your action, in the **Needs you**, **Interrupted** or **Error** state, carry a left-edge bar and directional tint. Active runs stay on a neutral card with a moving bottom progress line and elapsed time. Hover a row to reach **Inspect**, **Pin**, **Archive** (with an **Undo** toast), **Pop out** and the **...** menu.

### Turn on detailed rows

Each of **Pinned**, **Projects** and **Chats** has a **Row display options** button on its heading. Clicking it opens a panel beside the sidebar so you can watch rows update as you pick **1-Line**, **Compact** or **3-Zone**, toggle **Auto-fold quiet idle**, **Worktree diff (+/−)** and **Status tint & shimmer**, or jump to **Settings > Appearance > Sidebar session rows** for every display and merged-request cleanup option.

![The jotter project showing 3-Zone session cards for Error, Working, Needs you, Done and Interrupted with their branches](/screenshots/sidebar-states.png)

| State | Meaning |
|-------|---------|
| Needs you | The agent needs approval or an answer from you. |
| Working or Connecting | Work is in progress. The card shows the active phase and elapsed run time. |
| Checks running | The agent is idle, and a pull request it watches is still running checks. The tooltip says **Working while checks run**. |
| Interrupted | Work stopped before it finished. Open the session to decide how to continue. |
| Error | A request or action failed. Open the session for details. |
| Waggle | A Sequential Waggle with two agents is running. |
| Done | Work finished while you were away, with the last turn's duration. |

An idle session has no state label.

A session with [workers](/docs/using-openwaggle/hives-and-sessions) also shows **Working** while any worker below it is running, and **Done** when the last of them finishes while you are away. Click a Queen card's worker badge to open a compact drawer listing only the workers that currently need you or are running, with a link to the full Hive panel.

Hover an icon for details about where the session works:

| Icon | Meaning |
|------|---------|
| Chess queen | The session is a Hive's Queen. The count beside it is its direct workers, and an orange dot counts workers that need you. See [Hives and sessions](/docs/using-openwaggle/hives-and-sessions). |
| Pickaxe | The session is a Hive worker. A count beside it is the workers it started itself. |
| Branch | The Git branch name shown beside the icon. |
| Split | The session works in its own worktree, not in the folder you opened. Isolated worktrees also show `+n -m` line diffs. |
| List tree | The conversation has more than one branch. The count is beside it. |
| `↑n` `↓n` | Commits ahead of and behind the branch's upstream. |

Conversation branches are other paths through the conversation, not Git branches. The [Session Tree](/docs/using-openwaggle/session-tree) shows them.

### See a session's pull requests

A session linked to a pull or merge request shows one request's glyph on its row, in the colour of its state: green when open, gray for a draft, purple when merged and red when closed. An open or draft request comes before a merged or closed one, and the branch's own request before the others. A request on a host OpenWaggle can't read shows a link glyph, but only when the session links nothing else, since any real request comes first.

A red dot on the glyph means the request's checks failed or a reviewer requested changes. Checks that failed on a merged or closed request add no dot. In **Compact** and **3-Zone** layouts, the glyph also shows the number and state, such as **#212 Open**, and **+2** when the session links two more.

When idle, unpinned project sessions have merged requests, a cleanup banner appears under the project heading with a one-click **Archive** button and an **Undo** toast. You can turn off the banner or turn on automatic archiving for merged idle sessions in **Settings > Appearance > Sidebar session rows**.

Point at the glyph, or press it, to open its card, **Linked to this session**. The card lists every request the session links, the main one first. Each shows its state, its review, which checks failed or how many still run, its unresolved comments, and whether OpenWaggle watches it. Click a title to open the request where your requests open, the inspector unless you changed it. Click a number to open the request on its website. Click a failed check's name to open the inspector on **Checks** with that check's log open, or the unresolved comments to open it on **Conversation** at the first unresolved thread. Either way the card closes and focus moves into the inspector. **Copy link** beside each request copies its address. With the keyboard, Tab moves through each request's title, number, **Copy link** and these links in order, and `Escape` closes the card and puts focus back on the glyph. When the main request merged, the card says **This session's pull request merged.** and offers **Archive session**.

[Follow the session's pull requests](/docs/using-openwaggle/session-summary#follow-the-sessions-pull-requests) shows how to link and unlink them.

## Arrange the sections

The controls on each section's heading are always visible.

- **Projects** has **Row display options** and **Projects options**. **Open project folder** sits in the toolbar beside **New session**.
- **Chats** has **Row display options**, **New chat** and **Chats options**.
- **Pinned** has **Row display options** and **Pinned options**.

### Swap Projects and Chats

**Projects** comes before **Chats** at first. To swap them, open **Projects options** and choose **Move below Chats**, or open **Chats options** and choose **Move above Projects**. The item always says where the section goes, so after a swap it reads **Move above Chats** or **Move below Projects**. No other section moves.

### Sort projects and sessions

**Projects options** orders both the projects and the sessions inside them. It orders **Chats** too, which has no sort of its own. Under **Sort by**, pick **Date** or **Name**. Under **Order**, pick **Newest first** or **Oldest first** for **Date**, and **A to Z** or **Z to A** for **Name**. **Date** orders sessions by their last activity and projects by when their first session started, so a project stays in place while you work in it. Projects with no active sessions hide from **Projects** until you open a draft in one, and stay available in the **New session** picker. The menu works from the keyboard: the arrow keys, **Home** and **End** move between options, **Enter** picks one, and **Escape** or **Tab** closes it.

**Pinned options** has its own sort: **Manual**, **Recent**, **Oldest** or **Name (A->Z)**. With **Manual**, drag the pinned rows into the order you want. `Cmd+1` to `Cmd+9` on macOS, or `Ctrl+1` to `Ctrl+9` on Windows and Linux, open the first nine pinned sessions in the order **Pinned** shows them.

OpenWaggle remembers the sorts, which projects you collapsed, the order of **Projects** and **Chats**, the height of **Chats**, your page order, which of **Pages**, **Projects** and **Chats** you folded, and each section's row layout and display preferences between launches. [Data and file locations](/docs/reference/data-locations) says where.

## Find and restore archived sessions

The **Archived items** page lists every archived session, and every archived branch of a session you still use, newest first. Use it to bring back a session you archived by mistake.

- **Search** looks in a session's title, its project, the session a branch belongs to, and the conversation itself. Every word you type has to appear somewhere, and you can leave off the end of a word, so `refac` finds "refactor". A match inside the conversation shows the passage it came from.
- **Project**, **Archived date** (last 24 hours, 7 days, 30 days, or older) and **Type** (sessions or branches) narrow the list. Each option shows how many items you would see if you chose it.
- While you search, the best matches come first. Otherwise the list groups items by when you archived them: Today, Yesterday, Earlier this week and so on. **Sort** switches to newest or oldest first.
- **Restore** puts an item back in the sidebar, and the confirmation offers **Undo**, which archives it again with its original date. You can select several items, Shift-click to select a range, or select every match, up to 1,000 in the order the list shows, and restore them together. Changing the search or a filter clears the selection.
- **Open** shows an archived session without restoring it. It keeps its archived notice and **Restore** button, and stays out of the sidebar until you restore it. Opening a branch opens the session it belongs to.
- **Delete** deletes archived sessions for good after you confirm, once for the whole selection. You cannot undo it. The agent no longer finds them when it searches past sessions. If the selected sessions saved notes, the confirmation has one checkbox that deletes all of their notes too. It starts off, and **Show notes** lists them. OpenWaggle keeps a selected session that someone restored somewhere else in the meantime, for example in another window. You can restore archived branches here, but not delete them.

The sidebar hides archived branches, and the full Session Tree still marks them.
