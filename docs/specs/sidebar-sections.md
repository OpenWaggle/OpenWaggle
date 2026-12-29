# Sidebar sections

## Status

Decided with the maintainer on 2026-12-18, recorded in ADR 0093 and built. Decision 24, folding
Projects and Chats, was added on 2026-12-20. On 2026-12-27 the maintainer approved the flush
three-density card redesign, Signal vs. Motion status colour grammar (ADR 0021 amendment), bounded
inline Queen Worker drawer (`CONTEXT.md` amendment), lazy hover inspector, worktree-only diff delta,
and merged change-request cleanup. The terms are in
`CONTEXT.md` under "Sidebar quick access". The order of Projects and Chats is also the 2026-12-18
amendment to ADR 0076. "As built" below says where the code is and what it does beyond the
decisions.

## What was asked

Chats grew and pushed Projects down: eight two-line Chat rows took 417px, and with the lockup, two
action rows, the filter field and the state chips above them, the Projects heading started about
640px down. The chip row also appears and disappears with Session state, which moves every row
under it. The maintainer asked for a sidebar where neither happens, with search opened on demand
and no chips, after looking at how OpenChamber and T3 Code solve it.

## Decided

1. **Order.** Projects come before Chats by default. The person can swap those two. Every other
   section keeps its place.
2. **Height.** Projects takes the spare height in either position. Chats is as tall as its rows up
   to a height set by dragging its edge. Each scrolls inside itself. A section with nothing to list
   folds to its heading.
3. **Pages section.** Always above Projects and Chats. It shows five Sidebar pages and keeps the
   rest behind a More row. Its heading folds. No page is ever hidden. Its height changes only in a
   short window (decision 9).
4. **Arranging pages.** Both ways ship. Dragging a row moves it, among the five or into and out of
   More, and a sixth page dropped among the five pushes the last one into More. "Arrange pages…" in
   More opens the same order as one list with move up and move down buttons, for the keyboard and
   for anyone who does not drag.
5. **What a page opens.** A Sidebar page opens in the main area beside the sidebar, which stays, with
   the page's row highlighted. Opening a Session leaves the page. A tab that becomes a page leaves
   Settings, so Settings keeps only preferences. Rejected: a row that deep-links into Settings,
   which is far cheaper but hides the sidebar on every click.
6. **The pages.** Nine, in this default order: Scheduled tasks, Memory, Usage & Cost, Archived
   items, Skills, then in More: Agents, Extensions, MCP, Waggle Mode. Eight are Settings tabs
   today and Usage & Cost is a footer button. Settings keeps General, Notifications, Browser, Web
   search, Project actions, Shortcuts, Appearance, Permissions, Worktrees and Connections. The
   test: a page holds things the person sees or manages. Notifications stays in Settings because
   its tab configures notifications and lists none.
7. **Figures on a page's row.** A row shows its name, and a figure only if the figure moves while
   the person works. Today that is two: today's spend on Usage & Cost, and the dot on Scheduled
   tasks when a task needs attention, which the Settings tab already shows. Rejected: a count on
   every page, because thirty-one skills is the same number every day and nine numbers bury the two
   that change.
8. **Pinned.** A section of its own between Pages and Projects, showing up to five rows and
   scrolling inside itself; with nothing pinned it is not drawn. Rejected: leading the area
   Projects scrolls in, where pins scroll out of view, and staying above Pages, which moves Pages
   down on the first pin. Today Pinned, Chats and Projects share one scroll area, which
   `SidebarScrollArea` records as the fix for nine Pinned rows pushing Projects out of reach; a
   bounded Pinned section answers that differently, with decision 9 for a short window.
9. **A short window.** Projects keeps a minimum height, five rows in the prototype. When the
   window cannot give it that, Pages moves its last rows into More one at a time, down to the More
   row alone. Then Chats loses rows, then Pinned, each down to two. Last, Pages folds to its
   heading. Rows return in the reverse order as the window grows, and the order the person set for
   the pages does not change. Rejected: the lists shrinking before Pages, and the whole sidebar
   scrolling, which nests one scroll inside another and puts Chats below the fold again. Why it
   matters: the prototype sidebar needs about 1,020px to show Pages, Pinned, Chats and Projects at
   five rows each, a maximized window on a 14-inch laptop is about 900px, and the main window's
   minimum is 600px (`electron-main-window.ts`). Those heights are the prototype's, not the app's.
10. **Actions** *(superseded by decision 25)*. New session, New chat and Search are three labelled rows with their shortcuts,
    in place of two action rows and an always-on field. Search opens from its row, which becomes
    the field in place, and Escape puts the row back. Rejected: three icons in the header, which
    say nothing without hovering.
11. **Search.** While the person types, one ranked list takes the place of the sections: best
    match first, then most recent, each row naming its project or saying "Chat". Up and Down move
    through it from the field. It matches what the filter matches today, a Session's title and its
    project's name. Rejected: narrowing the sections in place, as the filter does today, which
    splits the matches across three lists that each scroll and leaves Pages in the way. Given up:
    the project headings, so a project's name lists its Sessions flat.
12. **State strip.** The State chips move to a row above Settings and are otherwise what they are
    today: one chip per Session row state that has a Session in it, with its count, and no row at
    all while no state has one. A chip opens the search list limited to that state; typing narrows
    it, and the chip again or Escape brings the sections back. A chip whose list is open stays at
    zero, as today, so the way back never disappears. The prototype grouped the states into three
    counts and kept the row with "Nothing running" when idle; the maintainer asked for both to
    stay as built. Cost: the row can wrap to a second line with many states, and Projects or Chats
    gives up its height when the row appears. Rejected: a chip opening its own small list over the
    sidebar, a second kind of list to build; and no row, with counts on the section headings,
    where a finished Chat below the fold shows nowhere. **Removed 2026-12-22, restored 2026-12-24**
    (ADR 0093's amendments): the 2026-12-22 removal fixed chips counting hidden Workers through
    separate Host queries and added muted Done Roll-up pips. On 2026-12-24 the State strip returned
    above Settings for cross-project state triage (#744), now counting and filtering only the
    non-archived rows the sidebar lists (Pinned, Projects and Chats) through the same resolver as
    project Roll-up pips, with no extra Host count queries and no hidden Workers.
13. **Row height.** The person chooses. Rows are one line by default, and a "Detailed rows" switch
    gives the two-line row of today, with state, phase and branch. The first prototype had the
    switch and the maintainer confirmed it when asked again. Decision 19 says where it sits.
    Rejected: one fixed height for everyone; and two lines only while a Session is active, where rows change
    height when a Run starts or ends.
14. **Changing the order.** A menu on the Projects heading and on the Chats heading, whose item
    says "Move above Chats" or "Move below Chats", so the result shows as it is chosen. It sits at
    the same level as the heading controls that exist today. Rejected: dragging a heading, which
    lands a few pixels from the edge that sets the height of Chats; and a choice in Settings,
    which covers the sidebar while it is made.
15. **Adding from a heading** *(Projects part superseded by decision 25)*. The Projects heading keeps "Open project folder", and the Chats
    heading gains a "New chat" icon beside its menu. This replaces "New chat has no second
    button", which the earlier prototypes showed.
16. **Heading controls** *(Projects part superseded by decision 25)*. Projects has three icons: "Detailed rows", "Open project folder" and a
    menu. The menu holds the sort that `SidebarProjectSortMenu` offered (Sort by, Order) and
    the order item; it is now `SidebarProjectsOptionsMenu`. Chats has "New chat" and a menu holding the order item, and decision 19 adds
    "Detailed rows" to it and to Pinned. "Detailed rows"
    stays an icon because it is flipped back and forth; the sort is set once and can sit one click
    deeper than today. Rejected: everything but adding in the menu; and four icons on Projects,
    where the menu would hold one item.
17. **Lockup.** It moves into the title bar strip, beside the window buttons, at the 28px height it
    has today, and its own 44px row goes. In fullscreen the strip stays to hold it. The maintainer
    chose the strip and asked for the full size; the prototype had drawn it at 20px. Rejected: its
    own row, as today; and no lockup in fullscreen, where the app has no name on screen.
18. **Hide sidebar.** The sidebar gains a button that hides it, at the far end of the title bar
    strip, so the lockup stays beside the window buttons. Today only the shortcut (⌘B) and the
    command palette hide it, and the header shows "Show sidebar" once it is hidden
    (`ShowSidebarButton`). Rejected: between the window buttons and the lockup, the one place
    where Hide and Show share a spot, which pushes the lockup away from the window buttons; and
    the footer beside Settings, the opposite corner from Show sidebar.
19. **Detailed rows, per section.** Pinned, Projects and Chats each have their own "Detailed rows"
    icon on the heading and remember their own choice, all off at first. The maintainer proposed
    it in place of the question of which rows one switch changes. It costs one more icon on
    Pinned (two) and on Chats (three), and three preferences instead of one. A Chat has no branch
    and no project, so its second line holds its state or only its time. Rejected: one switch on
    the Projects heading that also changes Pinned, a control on one heading acting on another.
20. **A project's own heading** *(superseded by decision 25)*. Unchanged. It keeps the controls it has today, the "+" that
    starts a Session in that project included.
21. **Pinned heading.** Its "Detailed rows" icon and a menu that holds the Pinned sort, so the
    three headings read alike.
22. **Sorting Chats.** Chats has no sort of its own. The sort in the Projects menu orders Chats
    too, as it does today (`sidebar-project-groups.ts` sorts `chats` by the same `sortMode`).
23. **Heading controls are always visible** *(Open project folder moved to the toolbar in decision 25)*. Today they appear on hover or focus.
24. **Folding Projects and Chats** (2026-12-20, after #662). The Projects heading and the Chats
    heading fold their section to the heading and back, as the Pages heading does, and the fold is
    remembered. Folding Chats is how the person gives Projects more room, so Projects keeps the
    spare height. Folding Projects gives Chats the height it frees, up to its rows (option A), and
    both folded stack the headings with the spare space empty below. The line between the two
    sections is drawn at rest, so the person sees they can drag it; it was drawn only on hover and
    the maintainer did not find it. It is there only while both are open, and the height dragged
    before a fold comes back on unfold. This holds in either order. Pinned does not fold.
    Rejected: Chats keeping its dragged height while Projects is folded, which leaves a gap under
    a short Chats that nothing can use. A section's own add or move action unfolds it, so its
    result shows: "New chat" in the Chats heading unfolds Chats, and opening a project folder,
    starting a session in a project and moving a Chat to a project unfold Projects. Opening a
    Session from search, the palette or a Hive leaves the folds as they are, and so do the New
    session and New chat action rows, their shortcuts and the palette's new-session commands, which
    belong to no section. Rejected: no action
    unfolds, which left a new draft or a moved Chat shown nowhere in the sidebar.
25. **Pages on top, one-line toolbar, hidden empty projects, and New session modal** (2026-12-29,
    Variant A from interactive prototype). **Pages** moves above the actions directly under the
    title bar strip (keeping its 5-row default and short-window rule). Below Pages sits one 44px
    toolbar holding an always-visible Search input (`⌘F`), **New session** (`⌘N`), and **Open
    project folder**. Typing in Search replaces only the session lists below the toolbar, keeping
    Pages and the toolbar visible. Projects with 0 unpinned Sessions (and 0 Parallel Waggle groups)
    and no open draft hide from Projects automatically, including all-pinned projects; the Projects
    heading shows only the listed project count, drops its duplicate **Open project folder** button,
    and per-project headings drop their hover `+` button. Clicking **New session** or pressing
    `⌘N` opens `NewSessionModal` (lazy-loaded in `WorkspaceShell`), listing **No project (New
    chat)**, every known project (active and hidden) with inline `...` management actions (Open in
    Finder, Rename, Mute, Remove), and **Add project folder…** in the footer. Shift+clicking **New
    session** skips the modal and starts directly in the open project (or a Chat).

## As built

- **Where it lives.** `src/renderer/src/features/sidebar/`. `components/Sidebar.tsx` stacks the
  title bar strip, `SidebarSections`, the State strip (`SidebarStatusChips`) and the footer.
  `components/SidebarSections.tsx` lays out Pages on top, `SidebarToolbar` (Search, New session,
  Open project folder), and either `SidebarSearchResults` or Pinned, Projects and Chats;
  `lib/sidebar-section-layout.ts` is the short-window rule as a pure function, fed by a
  `ResizeObserver` (`hooks/useSidebarSectionLayout.ts`).
- **Pages.** `/pages/<id>` (`routes/pages.$page.tsx`) shows a page in `SidebarPageFrame`, and
  `/settings/<moved tab>`, `/usage`, `/skills` and `/agents` redirect to it. Only `/settings` hides
  the sidebar (`activeViewFromPathname`). The chat store still names the Session the reader left
  for a page, so archiving or deleting that Session from the sidebar forgets it and stays on the
  page (`leaveRemovedActiveSession`); only a reader viewing the Session is moved to its neighbour.
  Archiving a project's Sessions, removing a project and archiving a branch follow the same rule,
  and all read where the reader is when the removal settles (`isOnSidebarPage`). A Run that ends
  in that Session while a page or Settings is open is not marked seen, so its row shows Done. The ids, labels and the count shown are in
  `shared/lib/sidebar-pages.ts`.
- **Decision 4 as built.** A shown row drags among the shown rows, or onto the More row to go
  behind More first; a page drags out of the More menu onto a shown row, which pushes the last
  shown row into More. From the keyboard, Alt+ArrowUp and Alt+ArrowDown move a shown row and
  Alt+ArrowDown on the last one moves it behind More; a page leaves More from "Arrange pages…".
- **Figures.** The Usage & Cost row reads today's spend from `useTodaySpend` and the Scheduled
  tasks row its dot from `useScheduledTasksNeedAttention`, once each for the Pages section. Both
  show in the More menu, and the More row carries the dot while Scheduled tasks is behind it.
- **Search.** `sidebar-filter-store.ts` keeps its file name and holds the search (`query`,
  `activeState`, `focusRequest`); nothing narrows in place. Ranking is
  `lib/sidebar-search-ranking.ts`. Text-only searches read unloaded Sessions from the Host in pages
  (`useRemoteSidebarSessions`: three characters, 150ms); a State chip filters only the listed
  sidebar rows so its count always matches its list and hidden Workers never appear. A page that
  lands after rows are on screen is ranked among itself and added after them, so nothing moves
  under the highlight.
  Not in the decisions and chosen while building: no row is highlighted until an arrow is pressed,
  Enter with none opens the best match, the arrows stop at the ends (ArrowUp with no highlight
  goes to the last row), opening a row leaves the search open. When the highlighted Session leaves the
  list (it was archived or deleted), the highlight stays at that place on the row that took it, so Enter
  never opens the best match in its stead. Only an arrow scrolls a row into view; the pointer
  highlights without scrolling.
- **Rows (2026-12-27 flush 3-density card redesign).** Pinned, Projects and Chats each choose one of
  three flush densities (`oneline` 30px, `compact` 52/54px, `card` 68px) via the per-section
  Display popover (`SidebarSectionOptions.tsx`), plus shared telemetry and cleanup switches in
  **Settings › Appearance › Sidebar session rows** (`SidebarRowsAppearanceSettings.tsx`). Fresh
  installs default Projects to `card` (3-Zone Card) and Pinned/Chats to `compact`; upgraded
  installs map legacy `detailedRows: true` to `card` and `false` to `oneline` losslessly. Quiet
  idle cards without a linked change request, Queen Workers, git divergence, worktree diff,
  terminals, or project label auto-fold to one line by default (`autoFoldQuietIdle: true`).
  Rows follow the Signal vs. Motion colour grammar (ADR 0021 2026-12-27 amendment): directional
  left-fade tint + 3px bar (`sidebar-card-needs-me`) is reserved strictly for *Needs Me Now*
  (`awaiting-input` in `--color-warning`, `error`/`interrupted` in `--color-error`); active runs
  keep a neutral card surface with a GPU-composited bottom progress shimmer hairline
  (`sidebar-card-shimmer`, `--color-progress` for standard runs, `--color-review` for Waggle) and
  ticking elapsed duration (`SessionLiveDuration`); unseen `completed` cards show emerald check +
  last-turn duration. Telemetry (`SessionRowTelemetryBar.tsx`) shows monospace branch/worktree
  slug, divergence (`↑↓`), worktree-only line diff delta (`+N -M`, strictly omitted on local
  checkouts), running terminals, linked change request, and a clickable Queen Worker pill that
  expands a lazy-loaded bounded drawer (`SessionQueenWorkersDrawer.tsx`) showing only **Needs you**
  and **Running Workers** plus `Open Hive panel →`. Hover actions add one-click Archive with Undo
  toast (`api.unarchiveSession`) and a lazy-loaded Row Hover Inspector (`SessionRowHoverInspector.tsx`).
  Projects also show a merged change-request cleanup strip beneath the project heading
  (`SidebarProjectMergedStrip.tsx`, on by default) and an opt-in auto-archive guardrail for merged
  idle unpinned sessions (`useAutoArchiveMergedSessions.ts`, off by default). The layout counts
  each section's rows at the height it draws (`SIDEBAR_ROW_PX`).
- **Title bar strip.** 44px, kept in fullscreen and on Windows and Linux. The 80px left inset is
  macOS outside fullscreen only (`windowButtonsInset`). The chat header's Show sidebar had no
  inset before and sat under the window buttons with the sidebar hidden; it has the same inset
  now. Hide sidebar and Show sidebar hand focus to each other.
- **Decision 24 as built.** `SidebarSectionHead` takes a `fold` (folded, toggle, the id of the
  list), and makes the label, count and a chevron one button with `aria-expanded` and
  `aria-controls`; the heading's controls stay buttons beside it. `projectsFolded` and
  `chatsFolded` are Sidebar view preferences. In `sidebar-section-layout.ts` a folded Projects is
  its heading with no minimum and Chats' list is the room left (`chatsBodyPx`, still squeezed in
  the decision 9 order), a folded Chats is its heading, and `chatsResizable` says when the handle
  is drawn. The add and move actions unfold through `revealProject` in the view store (project
  drafts from the sidebar, `openwaggle <path>` and navigation requests, and Move chat to project)
  and `setChatsFolded(false)` in the Chats heading's "New chat"; the New chat row and its shortcut
  leave Chats folded, as the New session row, its shortcut and the palette leave Projects. Not in
  the decision and chosen while building: opening a Session elsewhere leaves a fold alone; and an empty section still shows only its heading, whatever
  its fold, except an empty Chats holding the "Load more sessions" row below. "Load more sessions" ends
  the Projects list, so while Projects is folded and the catalog has more, Chats ends with that row
  instead, counted as one Chat row: a Chats list that fits never scrolls, so scrolling alone could
  not reach older Chats.
- **Empty sections.** An empty Chats or Projects shows only its heading, so "No chats yet", "No
  projects yet" and "N chats pinned above" are gone.
- **Not built.** In a window too short for even the squeezed sections (under about 384px for
  them), Projects gets less than its minimum. When Pages is folded only for lack of room, its
  heading still toggles the person's own fold, with nothing to see until the window grows. A row
  of the search list opens its menu (pin, rename, archive and the rest) only from a right-click:
  the row is an option of the field's list, not a focus stop, and the shared `ContextMenu` does
  not take focus when it opens, so a key on the field would open a menu the keyboard cannot use
  (#664).
  From the keyboard, Enter opens the Session and its row in the sections has the menu button.

## Open

Nothing. Every question asked so far has an answer above.
