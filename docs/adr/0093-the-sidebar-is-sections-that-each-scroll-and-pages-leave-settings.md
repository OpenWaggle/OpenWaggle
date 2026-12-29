---
status: accepted
---

# The sidebar is sections that each scroll, and pages leave Settings

The sidebar listed Pinned, Chats and Projects in one scroll area, under the lockup, two action rows, an always-on filter field and a row of state chips. Chats grew fastest and came first, so eight two-line Chat rows took 417px and the Projects heading started about 640px down. The chip row appeared and disappeared with Session state and moved every row under it. Places a person opens every day, Scheduled tasks and Usage & Cost among them, were tabs of Settings, which covers the sidebar.

The sidebar is now a column of sections that each keep their own height and scroll inside themselves. Places the person returns to are Sidebar pages with their own rows, and they open beside the sidebar.

The spec is `docs/specs/sidebar-sections.md`. It has the 23 decisions with what each one rejected, and the prototype measurements. The terms are in `CONTEXT.md` under "Sidebar quick access". The maintainer made every decision from an interactive prototype, one question at a time.

## Context

Two other coding-agent apps were read before deciding. OpenChamber puts its sessions in one list with a header of icon actions and a footer. T3 Code keeps one scroll area and a search field that opens on demand. Neither has a section that can push another out of view, because neither has two lists of Sessions. OpenWaggle has two since ADR 0076, and a third, Pinned, since the sidebar remodel.

`SidebarScrollArea` records why the three shared one scroll: when only the project list scrolled, nine Pinned rows pushed the projects out of reach in a windowed sidebar. That fix moved the problem to whichever section comes first.

Heights matter more than they look. The prototype sidebar needs about 1,020px to show Pages, Pinned, Chats and Projects at five rows each. A maximized window on a 14-inch laptop is about 900px, and the main window's minimum is 600px (`electron-main-window.ts`).

## Decision

- **Sections, top to bottom.** The title bar strip, three action rows, Pages, Pinned, then Projects and Chats, then the State strip and Settings. Projects comes before Chats by default and the person can swap those two (ADR 0076, amendment of 2026-12-18). No other section moves.
- **Each section has its own height and scroll.** Projects takes the spare height in either position. Chats is as tall as its rows, up to a height the person sets by dragging its edge. Pinned shows up to five rows. A section with nothing to list folds to its heading, and Pinned is not drawn while nothing is pinned.
- **A short window takes from Pages first.** Projects keeps a minimum height. When the window cannot give it that, Pages moves its rows into More one at a time, down to the More row alone. Then Chats loses rows, then Pinned, each down to two. Last, Pages folds to its heading. Rows return in the reverse order. The whole sidebar never scrolls, because that nests one scroll in another and puts a section below the fold again.
- **Sidebar pages.** Nine places leave Settings and the footer and get a row each: Scheduled tasks, Memory, Usage & Cost, Archived items and Skills show, and Agents, Extensions, MCP and Waggle Mode sit behind a More row. A page opens in the main area beside the sidebar, which stays, with its row highlighted. The person orders the rows by dragging or from an "Arrange pages…" list with move up and move down buttons, and no page can be hidden. The test for a page is that it holds things the person sees or manages. A tab that only configures behaviour stays in Settings, which keeps General, Notifications, Browser, Web search, Project actions, Shortcuts, Appearance, Permissions, Worktrees and Connections.
- **A page's row says little.** Its name, and a figure only when the figure moves while the person works. That is today's spend on Usage & Cost and the attention dot on Scheduled tasks.
- **Actions are labelled rows.** New session, New chat and Search, each with its shortcut. The Search row becomes the field in place and Escape puts the row back.
- **Search lists, it does not narrow.** While the person types, one ranked list takes the place of the sections, best match first and then most recent. Each row names its project or says it is a Chat. It matches a Session's title and its project's name, as the filter did.
- **The State chips move, and open the search list.** They sit in a row above Settings and are otherwise as they were: one chip per state that has a Session in it, and no row while none has. A chip opens the search list limited to that state.
- **Rows are one line.** A "Detailed rows" icon on the heading of Pinned, Projects and Chats gives that section's rows the second line with state, phase and branch. Each section remembers its own choice and all three start off.
- **Heading controls are always visible.** Projects has "Detailed rows", "Open project folder" and a menu that holds the sort and the order item. Chats has "Detailed rows", "New chat" and a menu with the order item. Pinned has "Detailed rows" and a menu with its sort. The sort in the Projects menu orders Chats too, as before. A project's own heading does not change.
- **The lockup sits in the title bar strip.** It keeps its 28px height beside the window buttons, the strip stays in fullscreen to hold it, and its own row goes. A "Hide sidebar" button sits at the far end of the strip. Until now only the shortcut and the command palette hid the sidebar.

## Amendment of 2026-12-20: Projects and Chats fold

The Projects and Chats headings fold their section to the heading and back, as the Pages heading does, and the sidebar remembers each fold (spec decision 24). A folded Chats leaves Projects the spare height. A folded Projects gives Chats the height it frees, up to its rows. The edge between them is drawn at rest so the person can find it, and it is offered only while both are open. The height dragged before a fold comes back on unfold. A section's own add or move action unfolds it so the result shows; opening a Session from elsewhere does not. Pinned does not fold.

## Amendment of 2026-12-22: the State strip is removed

The State strip and its chips are gone, with the search list a chip opened. The decision above that "the State chips move, and open the search list" no longer holds, and Sidebar search is only the text typed in its field.

The chips counted every Session, Workers included (ADR 0051), so a busy Hive filled them with Workers the person never opened: `Done 17` after one Hive's review rounds. The only way to clear the Dock badge was to open that chip's list and visit Workers one by one, while the Session the badge stood for sat unread in a collapsed project. Everything else a chip said is shown elsewhere. A Queen's Desktop notification and her sidebar line say when a Worker needs the person, each listed row shows its own state, and a collapsed project's heading carries Roll-up pips.

The Roll-up pips now count Done as well, as a muted pip with the state's icon on a neutral ground. Before, they kept only the attention and in-flight states, so a finished Session in a collapsed project had no sign outside the chip. They count only the rows the sidebar lists, so a Worker left to the Hive panel never counts. A finished Session listed under a project now shows on its project's heading even while the project is collapsed. Pinned rows and Chats have no heading pips; they show their own row state.

Rejected: keeping the chips and counting only listed rows. It stops the Worker counts, but the strip still repeats what the rows and pips say, and it still takes height from Projects and Chats when it appears. Opening a project by itself when it holds a Session with a notification was also rejected, because it overrides the person's choice to collapse it.

The cost is that "every interrupted Session, wherever it is" is no longer one click. The Host's `interrupted` and `unreadTerminalStatus` list filters stay in the Session query contract, which any client may call. The app no longer calls them.

## Amendment of 2026-12-24: the State strip returns over listed rows only

The State strip and its chips return above Settings, opening Sidebar search limited to the chosen state, because people working across several collapsed projects still need a one-click cross-project view by state (#744).

Unlike the pre-2026-12-22 strip, the chips read no separate Host terminal or interrupted counts and never count hidden Workers. They count and filter only the non-archived rows the sidebar lists (Pinned, Projects and Chats) through the same `useSidebarRowStates` resolver that drives rows and project Roll-up pips, so every chip's count matches the exact list it opens. Both the muted Done project pips and the Worker read-notification guard from 2026-12-22 stay.

## Amendment of 2026-12-24: a tenth page, Pull requests

Issue #702 adds a tenth page, **Pull requests**, first in the default order, so the default rows are Pull requests, Scheduled tasks, Memory, Usage & Cost and Archived items, and Skills joins Agents, Extensions, MCP and Waggle Mode behind More. An install that still holds the old default order, which is nearly every install because the order is saved with the other sidebar preferences, gets the new default, with Pull requests first. An order the person arranged keeps its places and gets the new page at its end, behind More, as any page added later does. The rule is applied each time the saved order is read, and the old default stays recognisable only until the app saves a page order with the new page appended, so this rule ships in the release that first ships the page. The row's figure is the count of open requests waiting on the person's review, "20+" when the hosts cap it, and nothing when it is zero or no host is connected. While Pull requests sits behind More, the More row shows the figure too, after the pull request glyph, so it does not read as one number with the row's count of pages.

## Amendment of 2026-12-27: Flush three-density session cards, Display popover, and Settings configuration

Measuring the 316px sidebar exposed a 46px dead left gutter on idle rows (`pl-6` plus an always-reserved status glyph column) and mid-word truncation on detailed rows where status, phase, Hive metadata, and linked change requests competed on one second line.

- **Three row styles per section (`oneline`, `compact`, `card`).** The binary "Detailed rows" switch on `Pinned`, `Projects`, and `Chats` becomes a per-section **Display** popover choosing between **One-line** (`oneline`), **Compact Card** (`compact`, 2-zone), and **3-Zone Card** (`card`), plus quick visual toggles and a link to **Settings › Appearance › Sidebar Session Rows** where default style, telemetry toggles (branch slug, worktree-only diff delta, live/last-turn duration, linked change request badge, semantic tint/shimmer), and cleanup behaviour live. All three styles drop the 46px dead left gutter to a flush 9–12px inset. In **3-Zone Card**, Zone 1 is signal-only: it renders for live statuses or active idle signals (Waiting on your edit, Workers needing you, Popped out, Unsent draft, running terminals — suppressing duplicate badges in Zone 3) and omits itself on quiet idle rows instead of repeating a workspace tag above the branch bar.
- **Defaults and upgrade migration.** Fresh installs default to `card` (3-Zone Card) in **Projects** and `compact` (Compact Card) in **Pinned** and **Chats**. Upgraded installs map saved `detailedRows: true` to `card` and `detailedRows: false` to `oneline` so compact users keep their density while gaining the flush layout.
- **Auto-fold quiet idle (on by default, toggleable).** In card modes (`compact` and `card`), completely quiet idle Sessions with no linked change request, no Queen Workers, no divergence, and no worktree diff fold to a single compact line by default; users who prefer uniform card heights can turn it off in the Display popover or Settings (amending decision 13).
- **Signal vs. Motion colour grammar.** Cards follow the 2026-12-27 amendment to ADR 0021: only **Needs me** states carry a left-fade surface tint and 3px left bar; running Sessions use a neutral surface plus an animated bottom progress shimmer; unseen Done and Idle stay neutral.
- **Merged change-request cleanup and opt-in auto-archive.** A Session is eligible only when its primary Linked change request is `merged` (with no other linked request `open`/`draft`), the Session is idle (not running, awaiting input, interrupted, or unseen Done), unpinned, and has no running or Needs-you Workers. Projects show an inline 1-click merged cleanup strip by default (with Undo); automatic archiving of eligible merged Sessions (additionally excluding the currently open Session) is opt-in (off by default) in **Settings › Appearance**.
- **Consistent flush geometry across every sidebar surface.** Pinned rows show their project name (or `Chat`) and `⌘1–9` shortcut in the bottom bar with a hover-revealed drag grip; Chats collapse an empty bottom bar automatically when no Hive/terminal metadata is present; Sidebar search results use Compact Card; conversation branch sub-rows drop from `pl-11` to `pl-5` with a subtle vertical guide; and Parallel Waggle groups adopt the same flush card framing and violet running shimmer.

## Amendment of 2026-12-29: Pages on top, one-line toolbar, and empty projects hide

The three stacked action rows (New session, New chat, Search) are replaced by one compact toolbar (`SidebarToolbar`, 44px) placed directly under **Pages** and above the session lists (Pinned, Projects, Chats). **Pages** moves to the top directly under the title bar strip, keeping its 5-row default and short-window shrinking rule.

- **One-line toolbar.** Always-visible Search combobox (`⌘F`), **New session** icon button (`⌘N`, square-pen glyph), and **Open project folder** icon button. Typing in Search or toggling a State chip replaces only the session sections below the toolbar, keeping Pages and the toolbar in place. Escape clears the query and any active state chip and blurs the field.
- **Empty projects auto-hide.** A project with 0 unpinned Sessions (and 0 Parallel Waggle groups) and no open draft hides from the Projects section, including projects whose Sessions are all Pinned. Starting a draft in a hidden project or adding a folder reveals it with its Draft row; leaving without sending hides it again. The Projects heading count covers only listed projects, and **Open project folder** moves to the toolbar so it is not duplicated.
- **Per-project `+` removed.** Starting a new Session goes through the single **New session** modal (`NewSessionModal`, opened by the toolbar button, `⌘N`, or the Command Palette). It lists **No project (New chat)** at the top, every known project (active and hidden 0-session ones), inline per-row actions (`...` for Open in Finder, Rename, Mute, Remove) so hidden projects stay manageable without a sidebar toggle, and **Add project folder…** in the footer. Shift+clicking the toolbar **New session** button skips the modal and starts a draft directly in the current project (or a Chat while a Chat is open). **New chat** remains one click from the Chats heading (`+`), the modal, `⇧⌘N`, or the Command Palette.

## Considered options

- **Keep one scroll area and put Projects first.** The smallest change. Rejected, because the section that comes second is then below the fold instead, and a long project list hides every Chat.
- **Every section movable.** Dropped. Each section would need a rule for where it may go, and the person asked to swap two.
- **Rows that deep-link into Settings.** Far cheaper than moving nine places out of Settings. Rejected, because every click would hide the sidebar the row lives in.
- **Icons in the header for New session, New chat and Search.** Rejected. An icon says nothing until it is hovered.
- **Search that narrows the sections in place**, as the filter did. Rejected. The matches split across three lists that each scroll, and Pages stays in the way.
- **Three counts in a strip that never changes height**, needs you, working and finished. The prototype drew this and the maintainer chose the strip from it, then asked for the chips to stay as built. The cost of that choice is that the chip row can wrap, and that Projects or Chats gives up its height when the row appears. The amendment of 2026-12-22 removed the chips.
- **One "Detailed rows" switch on the Projects heading** that also changed Pinned. Rejected, because a control on one heading would act on another section.
- **Dragging a heading to change the order.** Rejected. The Chats heading sits a few pixels from the edge that sets its height, so two different drags would start in nearly the same place.

## Consequences

- Pinned no longer shares a scroll with Projects. A person with nine pins sees five and scrolls for the rest. The bounded section, with the short-window rule, is what now keeps Projects in reach.
- Settings has ten tabs, not eighteen. A route to a tab that became a page redirects to the page, so a saved link still lands.
- A page's route keeps the sidebar. `activeViewFromPathname` no longer treats `/skills`, `/agents` or `/usage` as views that hide it.
- **Sidebar filter** has no user. Nothing in the sidebar narrows in place, and the term stays in the glossary only to say what **Sidebar search** is not.
- The sidebar remembers more: the section order, the height of Chats, the order of the pages and three "Detailed rows" choices, kept with the sort and the collapsed projects as **Sidebar view preferences**. The search is still never saved.
- Hide sidebar is at the far end of the strip and Show sidebar is in the header, so the two buttons are apart. The maintainer chose that over moving the lockup away from the window buttons.
- The strip's height against the window buttons was measured on macOS only. On Windows and Linux the window buttons are not on the left, and the strip there was not checked.
