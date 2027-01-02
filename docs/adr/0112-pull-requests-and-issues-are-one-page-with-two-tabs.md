---
status: accepted
---

# Pull requests and Issues are one page with two tabs

Issue #702 gave the sidebar two pages for the same hosts and the same people: Pull requests, and then Issues. Both list
what a person takes part in, both have a list, saved views and a detail, and a pull request says which issues it closes
while an issue says what fixes it. Two rows sent a person back and forth with no way to follow that link.

The maintainer chose the layout below on 1 January 2027, from prototype C2, and decided the four points under it. They
amend ADR 0108, which named the Pull requests page.

## One page, one bar

The sidebar has one row, **Pull requests & Issues** (`pull-requests-issues` in `sidebar-pages.ts`). The page's 48 px bar
holds the two kind tabs, "Pull requests `n` | Issues `n`", where the title was, and on its right the active kind's primary action
(**New issue** on Issues), the host filter and Refresh. Each kind keeps its own list tabs, filters, saved views,
search and open item. Only the active kind's body is mounted.

- **The bar stays a drag region.** `SidebarPageFrame` takes the tabs in place of the title (`tabsInBar`); its heading stays
  for a screen reader. The controls are no-drag and the macOS window-button inset stays when the sidebar is hidden.
- **Narrow widths.** In a window as narrow as the sidebar's sheet (`max-md`, 767 px) the tabs read "PRs `n` | Issues `n`"
  and lose their icons; the tools become icons by the bar's own width (under 36rem), as the sidebar leaves the page less
  than C2's mock sidebar does. Each tab draws its chord (`⌘⇧[`, `⌘⇧]`) from a 44rem bar, and a dot when the other tab
  holds more than it did when the person last looked. In drill-in the tab row
  stays above the detail, so switching kind is one click.
- **The tabs are a real `tablist`.** Left and Right move between them.

## The four decisions

1. **The shortcut is `Cmd+Shift+[` and `Cmd+Shift+]`** (`Ctrl+Shift` elsewhere), the previous and next tab, scoped to the
   page and reserved so a user binding cannot take it. `Cmd+1` and `Cmd+2` stay with pinned sessions. The tabs'
   tooltips show it and the tabs draw it beside their name where the bar has room (C2 draws `⌘1` and `⌘2` there, which
   the pinned sessions keep).
2. **The sidebar number is what waits on the person**: pull requests waiting for their review plus open issues assigned
   to them, split in its tooltip. The issues part is read in the background after the chat is ready, like the pull
   request figure, so it adds nothing to the chat-ready requests or the initial bytes.
3. **The last tab used opens**, with its own list tab, filters and open item, kept across restarts in the window's
   `localStorage`. A link to one pull request or issue always opens its own tab.
4. **Old addresses keep working.** `/pages/pull-requests` and `/pages/issues`, with or without an item, redirect to the
   merged page and its tab; a stored page order that names `pull-requests` keeps its place, and the old `issues` entry
   drops out. The cross links are a pull request's **Closes** row, read from its description, and an issue's **Fixed by**,
   read from the host. GitHub gives it with `closedByPullRequestsReferences` and GitLab with `closed_by`, each in a
   second request that never fails the detail, so an older GitHub Enterprise Server still opens an issue. TanStack Source
   has no such link.

## Consequences

- The docs and memory describe one page. The user guide keeps the address `using-openwaggle/pull-requests-page`, so no
  link breaks.
- Adding a third kind means another entry in `PAGE_KINDS` and a body, not another sidebar page.
