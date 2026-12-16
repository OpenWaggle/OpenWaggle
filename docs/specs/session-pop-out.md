# Session pop-out

## Status

Built: version 1, as this spec describes it. ADR 0082 records the design, the guide is
`website/src/content/docs/using-openwaggle/session-pop-out.md`, and the memory topic is
`.agents/memory/session-pop-out.md`.

Unconfirmed on macOS: what "Open after the spike" lists as not confirmed, and `Mod+W` and the
traffic lights in a visible run of the finished build.

Not run on Windows or Linux: what the pop-out does there comes from Electron's API notes (decision
13), and the nightly canary does not check window stacking.

## What was asked

R3 Code, Ryan Florence's fork of T3 Code, opens one thread in a window of its own, with no sidebar,
from an icon in the thread row's hover actions. Its source could not be found, so this design works
from a screenshot and the prompt. During planning the maintainer changed the model to
picture-in-picture, as Arc and Zen do with video. The Session floats above other apps while you work
elsewhere, then returns to the app.

## Name

The window is the **Session pop-out**, a term in `CONTEXT.md`, and its labels are "Pop out", "Return
to app" and "Popped out" (decision 5). "Picture-in-picture" and "Mini-player" already name Browser
preview windows, "Session window" reads like **Transcript window**, and "thread" is T3's word.

## Version 1

The Session pop-out is a small window that holds one Session's chat: a header, the transcript, the
composer and, when the window is wide enough, the Session Summary. It floats above other apps. It
has no sidebar, terminal, right panel or Browser preview. A Session is in the main window or in the
pop-out, never in both, and there is at most one pop-out.

| What the user does | What happens |
| --- | --- |
| Presses Pop out (header button, sidebar row icon, row menu, command palette, Shortcut command) | The Session's chat moves into the pop-out with its composer draft. A main window that was showing it goes to the home screen. The sidebar row stays and reads "Popped out". |
| Presses Return to app, or runs the Shortcut command in the pop-out | The pop-out closes and the main window opens the Session with its draft. A closed main window is reopened. |
| Opens the popped-out Session in the main window (row click, Session link, command palette, Hive row) | The same as Return to app. |
| Closes the pop-out (close button, `Mod+W`) | The pop-out closes and the main window stays on what it shows. The Session is an ordinary row again, its run continues and its draft is kept. |
| Clicks something the pop-out cannot show for its Session (Open diff, a file link, a Summary item that opens a panel, the running Workers) | The Session returns to the main window with that thing open. |
| Clicks a link to another Session, Settings or a new session | It opens in the main window. The pop-out stays. |
| Pops out a second Session | The first pop-out closes, and its Session becomes an ordinary row with its draft kept. Then the second pops out. |
| Closes the main window | The pop-out stays and the run continues. A Dock click reopens the main window on the home screen. |
| Archives or deletes the popped-out Session | The pop-out closes (decision 20 has the cases). |
| Quits and relaunches | The pop-out does not reopen. |

## Why a second window

R3 most likely loads the normal thread page in a second window and hides the sidebar. That is cheap
for T3 Code, a web client of its own server. In OpenWaggle the shell owns native resources per
renderer (Browser preview views, terminal layout), persists its layout stores as whole
`localStorage` values, and runs app-wide monitors, so two full shells would fight over all of it.
The pop-out has a small shell of its own, and everything else stays in the main window.

Host events, streamed deltas, Follow-up edit holds (ADR 0044), terminals, Session resources and Git
operations already worked per window. ADR 0082's Context lists what assumed one window.

The chosen option is a second `BrowserWindow` with its own renderer, at the cost of one renderer
process and one app boot. A `window.open` page with a React portal was rejected, because the chat,
composer, hotkeys and Escape stack assume one active Session and one document, and the pop-out would
die with the main window. A second app instance was rejected, because only one GUI process can own
desktop tools. The whole shell without its sidebar, as R3 shows, waits under "Further out".

## Design

### Window registry (main process)

`src/main/app-windows.ts` is an app-layer registry above the `DesktopWindows` port. It records the
main window and the pop-out with its Session, and answers `mainWindow()`, `popOutWindow()`,
`rendererWindows()`, `isRendererWindow()` and `windowRoleOf(surface)`. `windowRoleOf` gives the role
of a `webContents`'s window: the main window, the pop-out with its Session, or `null`.

- An entry goes only when its page is destroyed, so a pop-out whose renderer hangs while it closes
  is still found and destroyed.
- `rendererWindows()` lists the pop-out after the main window. It leaves out a page whose renderer
  is gone, from `render-process-gone` until `did-navigate` or `destroyed`. Broadcasts
  (`broadcast.ts`, `publishStartupStatus`) go to it, so Browser preview windows get no app events.
- One `destroyed` listener per page tells every module that keeps per-window state, through
  `onRendererPageGone`, which also fires on a navigation or reload.

The role reaches the renderer as a renderer argument that the preload reads and exposes as
`window.api.getWindowRole()`, the way the home directory does (`src/preload/startup-api.ts`).
`src/shared/window-role-argument.ts` and its test pin the format. The main window passes no
argument, and a pop-out passes `--openwaggle-window-role=pop-out:<id>`, its Session id in
`encodeURIComponent` form. Any other form reads as `unreadable`, and the renderer's entry
(`main.tsx`) closes such a window before it mounts anything, so the whole app never opens in a small
floating window. The argument survives reloads, and editing the URL hash cannot change it. The
preload passes the Session id on as text and the renderer brands it (`shared/lib/window-role.ts`),
which keeps Effect out of the preload.

A pop-out window belongs to one Session for its whole life, and popping out another Session opens a
new window. Reusing it would save about 170 ms of renderer start, too little for a second path.

### The pop-out window

The Electron adapter implements `DesktopWindowsShape.openPopOutWindow` in
`electron-pop-out-window.ts`. What both windows share (web preferences, CSP, link and navigation
handlers, media permissions, the DevTools shortcut) lives in `electron-app-window.ts`. Both open
through `openAppWindow` in `src/main/app-window-opening.ts`, which registers the window in
`app-windows.ts` and confines its embedded frames (`webSecurity.guardEmbeddedFrames`). A window
whose frame guard throws is destroyed.

- Size. A first pop-out opens at 420 × 600 (`POP_OUT_DEFAULT_SIZE`). The minimum is 420 × 400
  (`POP_OUT_MINIMUM_SIZE`), and there is no maximum (decisions 10 and 11).
- Placement (decision 11). `session-pop-out-placement-memory.ts` keeps the window's last resting
  place (`DesktopWindows.restingBoundsOf`, Electron's `getNormalBounds()`) in
  `session-pop-out-window.json` under `userData`. It writes 500 ms after the last move or resize
  (`POP_OUT_PLACEMENT_WRITE_DELAY_MS`) and when the window closes, through a temporary file and a
  rename. It saves nothing while the window is minimized or maximized.
- `popOutWindowBounds` (`session-pop-out-placement.ts`) uses the saved place only while a strip 32px
  high and 120px wide of its top is inside one display's work area (`REACHABLE_TITLE_STRIP`). It
  clamps the size between the minimum and the work area of the display holding most of the window
  (`areaHoldingMost`), and moves a window whose size changed inside it (`placeWithin`). Without a
  usable place the pop-out opens in the bottom right corner of the main window's display, 24px in,
  or of the primary display when the main window is closed.
- Staying on top (decisions 12 to 14), with the settings of `browser-preview-picture-in-picture.ts`:
  - macOS: `type: 'panel'`, `setAlwaysOnTop(true, 'floating')`, and `setVisibleOnAllWorkspaces` with
    `visibleOnFullScreen` and `skipTransformProcessType`.
  - Windows: `setAlwaysOnTop(true)`.
  - Linux: `setAlwaysOnTop(true)` and `setVisibleOnAllWorkspaces(true)`. Wayland does not support
    the first, and the code does not detect Wayland.
- Native full screen is off (`fullscreenable: false`). Windows and Linux keep a taskbar entry, so
  the pop-out can be found with the main window closed.
- `backgroundThrottling` is off, so a streaming run keeps painting behind other apps. It and the
  macOS window type sit in one place, `POP_OUT_WINDOW_CHOICES` in `electron-pop-out-window.ts`.
- The window loads `#/sessions/<id>` with the branch and node the main window showed, and the page
  query `?window=pop-out`, which only the startup frame reads.
- It shows on its first `ready-to-show` only, with focus in the composer ("Details filled in" 4), so
  a reload does not take focus from other apps. Under automation it never shows.
- Its title is the Session title. `PopOutHeader` sets `document.title`, so Mission Control and the
  taskbar can name the window and a rename follows.

The port closes a window in two ways, and its contract cases cover both. `destroy(window)`
closes at once and runs no `close` listener. `holdClose(window, onCloseRequested)` answers each
close the window is asked for with `hold` or `close`, through `preventDefault` on its `close` event.
After a close the main process holds no pop-out `BrowserWindow` or `webContents`.

### Popping out, returning and closing

A main-process controller, `src/main/session-pop-out.ts`, owns the state: no pop-out, or one Session
with its window. It announces each change to the renderer windows (`session-pop-out:changed`), and a
window reads the state as it starts (`session-pop-out:get-state`). `session-pop-out-window.ts`
opens, watches and closes the window for it.

**Drafts.** Drafts live in memory in each renderer's composer store (`scopedDrafts`, keyed by
project, Session, workspace and branch), so the controller carries them and a window pulls them.

- A draft is its `input`, `attachments` and `selectedWagglePreset`. It crosses with its place in the
  Session (`pending`, `stash`, or a key's tail such as `node:<id>`), so the receiving window files
  it under a key it builds itself, and a Chat moved to a project keeps its draft.
- A handover also carries the open draft branch (`draftBranchSourceNodeId`) and an open Follow-up
  edit ("State shared between windows").
- `handOverSessionDrafts` (`features/session-pop-out/lib/session-draft-handover.ts`) gives the main
  window's drafts up in one store action. It commits Lexical's batched edits, collects the scoped,
  edited, stashed and pending drafts, marks their attachments and clears them in one `set`. They
  come back as they were when the pop-out does not open.
- The pop-out reads its drafts at every start, before its chat renders
  (`session-pop-out:read-drafts`, from `routes/-pop-out-boot.ts`). A failed read is tried again
  after 0.5, 2 and 10 s, then every 10 s (`POP_OUT_DRAFT_READ_RETRY_DELAYS_MS`).
- Once a read works, the pop-out syncs its drafts 250 ms after a change
  (`POP_OUT_DRAFT_SYNC_DELAY_MS`) and on `pagehide`, which is how its close button keeps the draft
  (decision 6). A refused sync, or typing before a read has worked, shows one toast: "This draft
  could not be saved outside this window. Copy what you need before you close it."
- The main process keeps the latest drafts per Session (`session-pop-out-drafts.ts`), only from the
  current pop-out for its own Session, and marks them returned when the pop-out closes.
- The main window reads returned drafts, files them, then names what it filed (`{sessionId,
  returnId}`), and only then are they let go. An open request names a return not yet acknowledged,
  or whose text it filed (`filedReturnId`), and the drafts it gives up join an unfiled return's.
  Joined past a handover's bounds, the open is refused before another Session's pop-out closes.
  The return waits to be filed, one per Session at most. A failed filing is tried again after 1, 5
  and 20 s (`RETURNED_DRAFTS_RETRY_DELAYS_MS`), and a late one joins what was typed (`joinDrafts`).
- The giving window marks the attachments (`markAttachmentsSubmitted`), so its store neither
  releases their previews nor discards their copies on the Session Host
  (`composer-attachment-lifecycle.ts`).
- Every argument has a schema, which caps a Session's drafts at 256 and a draft's attachments at 64.
  Together they hold at most `SESSION_INPUT_LIMITS.persistedTextBytes` of text, 256 attachments and
  one largest image of preview bytes: the totals (`SESSION_DRAFT_HANDOVER_LIMITS`).

The flows:

1. Pop out. The main window asks with the Session, its branch and node, and its drafts. The
   controller closes a pop-out already open, whose Session becomes an ordinary row (decision 4),
   opens the window and announces the change. Opens run one at a time, and Pop out on the popped-out
   Session brings its window forward. A main window that showed the Session goes home (decision 19),
   and its store guard refuses the re-selection `useChatRouteEffects` would make.
2. Return to app. The pop-out asks with the route query (`search`), its draft branch and an optional
   reveal. The controller queues an `open-session` request and reveals the main window, reopening it
   if needed, before it closes the pop-out, so Windows and Linux never quit on `window-all-closed`
   here. The main window pulls the request as it pulls Session links, and one still loading gets it.
3. Opening the popped-out Session in the main window (a row click, a Session link, the command
   palette, a Hive row). Two guards (`features/session-pop-out/lib/main-window-guards.ts`) keep its
   chat from rendering until its drafts arrive, so one Session never has two composers.
   - The route guard, in the root route's `beforeLoad`, takes the Session back
     (`session-pop-out:take-back`) with its returned drafts before the route loads, and the previous
     screen stays meanwhile.
   - The store guard (`features/chat/state/session-selection-guard.ts`) refuses the Session at the
     entry of `setActiveSession` and `startDraftSession` until then, since a row click selects
     before it navigates.
   - The main window installs the store guard as "not the popped-out Session", the pop-out as "only
     its own Session, and no draft".
4. Close. Every close runs through `closePopOutWith` (`session-pop-out-window.ts`): Return, a
   take-back, a second pop-out, `session-pop-out:close`, and the window's close button and `Mod+W`,
   which `holdClose` holds. A close already running is joined. The order:
   1. Ask for the drafts (`session-pop-out:drafts-requested`, answered by a `final` sync), waiting
      at most 1,500 ms (`FINAL_DRAFTS_TIMEOUT_MS`).
   2. Park the pop-out's Follow-up edit holds in the main process (`parkFollowUpEditHolds`).
   3. Mark the drafts returned and broadcast `session-pop-out:drafts-returned`.
   4. Announce that nothing is popped out.
   5. Destroy the window, whatever threw before (`try`/`finally`).

   Until the last step the pop-out stays registered and popped out, so nothing opens its Session
   while the drafts travel.
   - While the app quits or installs an update (`onBeforeQuitForUpdate`, for 30 s), and once the
     renderer is gone, a close asks for nothing, so Quit is never cancelled. A held close goes
     through on `query-session-end` and `session-end`.
   - A close's reason (`PopOutCloseReason`) decides the drafts: `closed` returns them,
     `session-gone` returns them for New session (`sessionRemoved`), and `discarded`, the user's
     archive or delete, drops them. A running close takes the stronger reason
     (`strongerCloseReason`).
   - A pop-out whose route finds its Session missing calls `session-pop-out:close` with
     `reason: 'session-gone'` (`onRouteSessionMissing`).
5. Archive and delete (decision 20). The four removal channels take hooks from
   `ipc/session-removal-pop-out-hooks.ts`. Each marks the named Sessions before the Host call
   (`expectUserRemoval`), closes their pop-out as `discarded` once the Host answers
   (`discardSession`), and clears the mark when it refuses (`settleUserRemoval`). From Archived
   items only the Sessions the answer names as archived or deleted close (`removedByAnswer`), and
   an answer that does not decode closes none.
   - A Host `deleted` event closes the pop-out as `session-gone`
     (`session-host-renderer-bridge.ts`), and an `archived` event alone leaves it open with
     `ArchivedSessionNotice`.
   - While the user's delete runs, every Session the Host deletes counts as the user's, so a deleted
     Queen's popped-out Worker is discarded. A mark lasts until 5 s after the Host answers
     (`USER_REMOVAL_EVENT_GRACE_MS`), and at most 60 s (`USER_REMOVAL_MARK_MS`).
   - The confirm before a delete opens on the window that asked, the pop-out included
     (`dialog:confirm`), as a sheet on macOS. A confirm with no window ran a modal loop on macOS
     that held the main process, so the Session Host's 15 s desktop lease lapsed and a delete
     confirmed after it failed.

**Channels.** Each channel checks its caller's window role (`windowRoleOf`) before it decodes its
argument, and refuses any other caller (`ipc/session-pop-out-handler.ts`). The main process wrote
the role, so a page cannot claim another one. `session-pop-out-callers.unit.test.ts` sends each
channel a wrong caller.

| Channel | Caller |
| --- | --- |
| `session-pop-out:get-state` | any app window |
| `session-pop-out:open` (`{sessionId, branchId?, nodeId?, drafts?, filedReturnId?}`) | the main window |
| `session-pop-out:return` (`{sessionId, search, reveal?, draftBranchSourceNodeId?}`) | the pop-out whose role names the Session |
| `session-pop-out:take-back` (`{sessionId}`) | the main window |
| `session-pop-out:close` (`{sessionId, reason?: 'session-gone'}`) | the pop-out whose role names the Session |
| `session-pop-out:open-in-main-window` (a request, below) | the pop-out |
| `app:take-main-window-navigation-request` | the main window |
| `session-pop-out:sync-drafts` (`{sessionId, handover, final}`) | the pop-out whose role names the Session |
| `session-pop-out:read-drafts` (`{sessionId}`) | the pop-out whose role names the Session |
| `session-pop-out:take-returned-drafts` (`{filed}`) | the main window |

Four events go with them. `session-pop-out:changed` and `app:main-window-navigation-requested` go to
every app window. `session-pop-out:drafts-requested` goes to the closing pop-out, and
`session-pop-out:drafts-returned` to every window, though only the main window takes returned drafts
or pulls the navigation queue.

**Requests to the main window** are structured (`mainWindowNavigationRequestSchema`), never a
location the main window would have to read back:

| Request | Sent for | The main window |
| --- | --- | --- |
| `open-session {sessionId, search, draftText?, reveal?, draftBranchSourceNodeId?}` | Return, a click the pop-out cannot show, a link to another Session, a fork or clone made in the pop-out | Opens it, keeping a panel the query names (`navigateKeepingRequestedPanel`) |
| `new-session {projectPath}` | A new session or Chat, or a project picked in the pop-out | Starts it as the sidebar does (`openProjectInDraft`), so it alone writes the saved open project |
| `location {href}` | Anything else, such as Settings | Navigates there |

`createMainWindowRequests` (`session-pop-out-main-window-requests.ts`) keeps up to eight requests,
oldest first. A request whose reveal throws is dropped, and so is an `open-session` request for a
Session still popped out and not closing. The main window acts on each request on its own
(`useMainWindowNavigationRequests`), so one that fails does not stop the rest.

### Renderer: the pop-out

`routes/__root.tsx` reads the role once and picks the guard and shell before it mounts anything, and
only the main window mounts the link, project and navigation request hooks. The pop-out renders
`PopOutShell`: `PopOutHeader`, the chat of the Session its role names, and toasts.

`usePopOutLifecycle` mounts the store guard, the Host event refresh, resource and Hive invalidation,
notification reports and sounds, the Git refresh, a right panel controller, the shortcut map, the
Session status monitor and the background run monitor. The last is required, because hydration
reconnects to a streaming run only through the store it fills. Nothing else of the main window's
shell mounts there: no sidebar, terminal, right panel, Browser preview owner, request queue,
app-wide monitor, one-time notice, command palette or file picker.

The chat is the main window's `ChatPanelContent` (`routes/-pop-out-chat-view.tsx`). What it cannot
show returns the Session with a reveal (`sessionOpenRevealSchema`: `surface`, `panel`, `terminal` or
`turn-diff`).

- `usePopOutRightPanel` registers a `RightPanelController` that returns the Session for any surface,
  panel or Terminal, and the Session Summary's Terminal item asks it first
  (`toggleTerminalElsewhere`).
- Open diff sends its turn and file (`turnDiffReveal`), and the main window's diff panel opens them.
- The main window holds a reveal until the Session is open and loaded, at most 15 s
  (`session-open-reveal.ts`, `useSessionOpenReveal`).

Two guards keep the pop-out on its Session, since many places in the renderer navigate.

- The store guard refuses any other Session, and any new session draft, before React renders.
  Callers that prepare work first ask where the Session goes (`SessionSelectionGuard`'s `handOff`):
  `handOffSession` in `useSessionCopyWorkflow` and `handOffNewSession` in `useChatPanelEnvironment`
  send the request through `session-pop-out:open-in-main-window` and leave this window untouched.
- The root route's `beforeLoad` runs `popOutNavigationDecision(location, sessionId)`, which is pure
  and synchronous. Its own Session with only `branch` or `node` stays. Its own Session with a panel,
  diff, file or resource returns with that location (decision 7). Anything else goes to the main
  window as `open-session` or `location`, and the pop-out stays.

A cancelled navigation redirects by route with every panel key cleared (`cancelPopOutNavigation`),
since the Session route keeps panel keys (`retainSearchParams`) and a redirect by href looped. Only
navigations the user starts are forwarded. In a pop-out the router's output rewrite adds no
remembered panel (`router-location.ts`), and the input rewrite (`withoutPageQuery`) drops the page
query that TanStack's hash history appends.

**The header** is `PopOutHeader` (decision 15), with `HeaderSessionTitle`, `HeaderSessionIdentity`
and, on macOS, the traffic-light inset Settings uses. Its widths are in `rem`, growing with the
interface scale. The title and Return to app show at every width; the branch and project from 35rem
(`POP_OUT_HEADER_PLACE_REM`), 560px at 100% and 700px at 125%. The Session Summary toggle shows
where the Summary docks (`use-session-summary-space.ts`), from 752px at 100% and about 835px at
125%. Return to app keeps its words from 20rem (`POP_OUT_RETURN_LABEL_REM`); on a phone, its icon.

**On macOS the header is the window's handle.** All of it drags the window except Return to app,
the Summary toggle, Running Workers and the title's field while it renames (`windowHandle`). Out of
the drag region, a truncated title filled nearly all of a 420px header. A drag region takes no
pointer events, so the title renames from the keyboard (Tab, then Enter or F2), and its hints name
no double-click. On Windows and Linux (`usesAppleShortcuts`) the title bar drags the window and the
header is the main window's: no inset, a double-click renames. Buttons keep 40px areas with touch.

### Content at 420px

These rules hold in every window.

- Menus, listboxes and popovers stay inside the window (`useKeepPanelInsideWindow`,
  `shared/lib/panel-fit.ts`), which `Popover`, the model picker and the `@` list use.
- A panel past the window's edge, or past an ancestor that clips it, moves to the anchor's other
  side, 8px in (`PANEL_EDGE_INSET_PX`), and scrolls when no side holds it.
- The hook measures again when the panel, its anchor, the window or an anchor's ancestor changes
  size, and leaves a panel the clips give less than 24px where its classes put it.
- An action menu, such as the composer's +, opens on its first item (`focusChecked` on `Popover`).
- The model list is 13.75rem wide and 20rem high at most, a thinking level 40px with touch.
- The slash menu and the command palette's lists are at most 25rem high, and in a short chat at most
  40% of the chat (`[data-command-list]`).
- The composer's model picker shrinks and truncates (`min-w-0`). Under a 20rem toolbar
  (`@max-xs/composer-toolbar`) it shows its provider's icon, or a generic model icon, with the name
  as its tooltip and accessible name.
- Markdown tables scroll in their own box (`ScrollingMarkdownTable`), long words and links wrap
  (`overflow-wrap: break-word` on `.prose`), and the scrollbar corner is transparent.

### The chat surface at small sizes

Decisions 10 and 11 set the goal. The chat works at every pop-out size and down to a phone screen,
mobile first. Its fitting rules key on the chat's own size, never on the window, the pop-out or the
interface scale, and its touch rules key on the input.

Size and input:

- `useObservedChatSurfaceSize` measures the chat in `rem` before each paint, and `ChatPanel` marks
  `[data-chat-panel-main]` with `data-chat-narrow` or `data-chat-short` under 30rem
  (`CHAT_SURFACE_COMPACT_REM`) for the `chat-short` and `chat-small` variants. It writes the height,
  up to 40rem, to `--chat-block-size` for the rules that take a share of it; the transcript does not
  inherit it, so a resize restyles no message. The chat is no size container: one made each layout
  pass about 1.8 times as long, and Chromium left its queries stale after a resize.
- Hit areas and spacing sit behind `pointer-coarse:` and hover-only actions show behind
  `hover-none:`, so a small window used with a mouse keeps a mouse's density.
- The transcript keeps three lines, 4.5rem (`min-h-18`), the docked cards give way first and the
  composer's text area next, and the composer is always whole.
- Everything docked above the composer is one `[data-chat-dock]` (`ChatComposerDock`), the only
  part of the column that scrolls, in a roomy chat too. Its column is reversed, so a card grows
  upward as it opens. In a small chat it keeps its scroll bar's room (`scrollbar-gutter: stable`)
  and does not anchor its scroll (`overflow-anchor: none`), so its content keeps its place from its
  end as a notice resizes it.
- **The queue sits on the composer.** The queued messages are the dock's last card, in the main
  window too. The branch summary, a request, a question, an extension's card and the run-status
  widgets go above them, in the page as on screen, so Tab and the scroll keys reach them first.

Docked cards:

- **A request arrives opened** in every chat (decision 11). An Authorization request or a question
  shows its heading, question and decisions from its top, and leaves focus and the composer's draft
  where they are (`arrivesOpen` on `useDockedCardFold`).
- In a short chat one card is open at a time, and the others are one line (`DockedCardLine`: an
  icon, what it is, an action and a 40px fold toggle). Opening a card folds the others in that
  commit, and a request, question or branch summary shows before the queue, so an arriving request
  folds an opened queue (`docked-cards.ts`). The transcript follows its end through each change
  (`ScrollEchoes`). A request shows as its line, with its tool, headline (`FoldedRequestLabel`) and
  **Review** alone, after Hide, which holds for that request, or while the queue is open. Review is
  as wide as its words in a small chat, its chevron alone in a line under 12rem, still named Review
  (`@container/docked-line`), and Hide 5rem at least, over Review's place. The branch summary folds
  as it summarizes or waits for custom instructions too, with Summarize on its line only as it asks.
- The queue's line leads with "The first message needs you" when that pauses it, shortens to "Needs
  you" (`NeedsYouName`), then shows Resume as its icon (`useNeedsYouFit`). "Queued" shortens to
  2.25rem, then wraps away, and its count stays whole (`QueueCountName`).
- "Branch summary" and "Queued messages" never truncate, and the detail after them shows only where
  6rem of it fits (`DockedLineLabel`).
- An opened card's Hide toggle sits where its line's toggle was, or at the card's pinned end where
  the queue's line gives way under the card or the queue is open below it. The user's choice holds
  at any size, and focus inside a card keeps it open (`useDockedCardFold`).
- Opening a card focuses its first field or its title, never a decision, and a folded question keeps
  its answer (`useHeldAnswer`).
- A fold toggle acts once in a click chain that starts on it, and for a second after its click only
  a toggle takes a press where it was. A click held back there starts a chain of its own. Blur or a
  second with no click ends a chain (`useFoldDoubleClickGuard`).
- An opened card's decisions stay pinned and opaque at the dock's bottom (`DockedCardActions`), with
  0.375rem under them for touch (`pointer-coarse:pb-touch-edge`).
- Its heading stays pinned at the dock's top (`DockedCardHeader`): "Needs decision" and the tool for
  a request, "Waiting for you" for a question, the branch summary's heading, and the queue's heading
  in a narrow chat. A request pins its question there too only where the body then keeps Details
  whole (`roomToPinQuestion`, `useRoomToPinQuestion`), at most three lines and an ellipsis with the
  whole question as its tooltip (`PINNED_QUESTION_LINES`).
- Keyboard focus is kept clear of the pinned rows, and focus from a mouse press moves nothing
  (`revealInDock`, `focusedByKeyboard`).
- An opened card starts at its title, a request or question in a roomy chat too, and an opened queue
  at its first message unless a card opened above it shows first, until the user scrolls the dock
  (`useDockedCardTopInView`, `keyScrolls`). Each starts again once it may, a card above the queue as
  the queue opens, and a first message taller than the room shows from its top (`showFromTop`).
- Beside an opened queue a folded request's line stays pinned at the dock's top above the queue's
  heading. The folded queue's line pins on the composer, in a narrow chat too, where the opened card
  keeps a 2.5rem row of body beside a notice at its title and one line (`roomToPinLine`,
  `useRoomToPinLine`), the decisions above it (`--docked-line-below`). Elsewhere it scrolls, and two
  folded lines too long for the dock start at the request's (`useFoldedRequestInView`).

What gives way:

- In a short chat an opened card comes before the transcript's minimum (a `:has()` rule on
  `[data-chat-transcript-area]`), unless keyboard focus is in it (`:focus-visible`) or a notice shows.
- With a notice showing and the dock short of the card's pinned rows and one row of its body, things
  give way in this order (`noticeRoom` in `shared/lib/dock-room.ts`, `useNoticeRoom`,
  `data-dock-notice`):
  1. The card's body beyond that one row, which scrolls.
  2. The notice, down to its title and its message's first line (`--notice-room-line`).
  3. The folded queue's pin on the composer. The dock then grows no taller than its content less
     the line, so the card's decisions stay put as a notice goes.
  4. The message's line, leaving the notice's title (`--notice-room-title`).
- An opened card's heading and decisions, a pinned question and a folded request's line stay.

The rest of the chat:

- A question's choices are a select while the longest fits and wrapping radios otherwise
  (`useSelectWouldClip`), in a list at most 16rem and 40% of the chat high (`[data-choice-list]`)
  that keeps the checked one in view (`useCheckedChoiceInView`).
- The "Allow…" choices are a top-layer popover (`useTopLayerPopover`) a scrolling card cannot clip.
- Notices float over the transcript and end with it (`[data-notification-stack]`), starting
  `clamp(0.5rem, 100% - 4.5rem, 4.25rem)` below its top.
- A narrow or short chat shows one compact notice, three lines with Show more and "N more behind",
  and a message is at most 7.5rem and 20% of the chat there (`[data-notification-message]`).
- Once the user has turned the notices, a new one comes to the front (`useShownNotices`), and with
  touch the stack keeps room for Dismiss's 40px area (`--notification-stack-corner-room`).
- A Dismiss pressed from the keyboard hands focus to the Dismiss that takes its place, or to the
  composer when no notice is left (`useFocusAfterDismiss`).
- In a short chat the composer's text grows to 16% of the chat before it scrolls, and a
  queued-message edit takes the toolbar's first row.
- The toolbar is one row with a mouse down to 18rem, where the send controls take a second row, and
  wraps with touch in a small chat. The slash menu's column shrinks first
  (`chat-small:shrink-1000`).
- Under 20rem Open diff and Return to app are their icons, and with no model "Select model" stays
  whole while the thinking level goes (`data-model-none`).
- With touch every chat `button` gets a 40px `::after` (`globals.css`), divided by the scale of a
  notice drawn smaller behind the front one (`--hit-area-scale`), and touch sizes are
  `max(2.5rem, 40px)` (`min-h-touch` and other `*-touch` utilities), except menus and message text.
- A message's code block has the Code text size, not inline code's 0.875em (`.prose pre code`).
- Hover-only actions also show on keyboard focus, and Scroll to bottom is clipped to the transcript,
  with focus landing clear of it (`scroll-pb-12`).
- Toasts are at most `min(28rem, 100vw - 2.5rem)` wide.

### Renderer: the main window

- The popped-out Session's row in the sidebar and in the Hive panel (`HiveStateCell`) reads "Popped
  out", and its hover icon is Return to app.
- Archiving or deleting the Session the main window shows moves to its neighbour, never to the
  popped-out Session (`isSessionListed` in `useSidebarController`).

### State shared between windows

**Settings.** After a write through a channel in `SETTINGS_WRITING_CHANNELS`
(`ipc/settings-change-announcement.ts`), `rawHandle` sends `settings:changed` to every other
renderer window. The list holds `settings:update` and nine other channels, `extensions:invoke` among
them when an extension changed Settings or chose the open project, and a test checks it against the
registered handlers. An announcement that throws is logged and never fails the write.

The listener (`useSettingsSetup`, `settings-change-sync.ts`) re-reads Settings, keeps the window's
own open project, and re-reads that project's preferences. A window whose first read is still
running reads again when it ends. A Settings change made by the CLI reaches a window at its next
read, since the Session Host has no Settings event.

**Open project.** In the pop-out `setProjectPath` updates only that window's copy. The main window
is the only writer of the saved open project and recent projects.

**`localStorage`.** Most renderer stores write a whole value from memory, so the last writer wins.
`-pop-out-local-storage.component.test.tsx` fails when the pop-out root writes a key outside its list.

- Reading positions and prompt history read what is stored and write only the keys this window
  changed (`storeReadingPosition`, `storedPromptHistory`).
- The changed-files card, diff scope and terminal layout go through `mainWindowStorage()`
  (`shared/lib/main-window-storage.ts`), which keeps them in memory in a pop-out.
- Only the main window writes first-send recovery data (`background-run-recovery-storage.ts`). A
  first send in the pop-out, to an existing Session with no messages, keeps its recovery in memory.
- The window a Session returns to reads the Session Summary's stored open or closed choice as it
  renders (`isSessionSummaryPanelShown`), so both windows agree from the first frame.

**Follow-up edits.** Two windows never show one Session, so a hold is not contested. Holds are
leased to a window's page (ADR 0044), and a destroyed page releases its holds, so an open edit
travels with the drafts.

- The giving window puts the edit in the handover (`followUpEdit`) and forgets it, keeping the hold.
- Out, the pop-out's composer adopts the hold as it mounts (`adoptEdit`,
  `session-control:adopt-follow-up-edit` with `{sessionId, followUpId, holdId}`).
- Back, the close parks the pop-out's holds in the main process
  (`FollowUpEditHoldWindowLeases.park`). A parked hold is renewed by the main process, not handed to
  a main window page that may be closed or still loading.
- When the main window takes the Session's returned drafts, the parked hold goes to its page's lease
  (`handOverParked`), and its composer adopts it (`useAdoptHandedOverQueuedMessageEdit`). A failed
  adoption keeps the edited text as the draft (`keepEditAsDraft`) and lets the hold go.
- A parked hold always ends. The user's archive or delete and the Host's delete release it
  (`releaseParked`), as an open does the hold of a returned edit no draft it carries names. One
  parked 10 minutes with no taker ends (`PARKED_HOLD_DEADLINE_MS`), so its queue delivers.
- The adopt channel has no role check, like every `session-control:` channel. Any app window can
  already begin, save and cancel edits, and the Host decides whether a hold is live.

### Notifications, links and focus

- Each window reports the Session it shows (`set-viewing-session`, checked for the caller's role),
  and `desktop-notification-audience.ts` keeps one entry per window. A pop-out's entry is always its
  own Session, and a page that reloads drops its entry until it reports again.
- The focus rule (decision 18) reads the focused renderer window's Session. A focused Browser
  preview picture-in-picture viewer stands for the main window.
- The sound plays in the focused renderer window, else the main window, else the pop-out
  (`soundWindow`). The Windows overlay badge goes on the main window, else the pop-out.
- A banner click for the popped-out Session focuses the pop-out and queues no Session link
  (`focusPoppedOutSession` in `desktop-notification-presenter.ts`), since the main window's guard
  would turn the link into a take-back. A Session link from outside the app does return the Session.
- A request from the pop-out reveals the main window and reopens it when it is closed
  (`main-window-lifecycle.ts`). A Dock click or a second launch with only the pop-out open opens a
  main window on the home screen and leaves the pop-out.

### Hive

`inspectBrowserOwner` (`src/main/gui-desktop-services.ts`) counts the popped-out Session as open, so
Hive cleanup does not archive a Worker the user is watching. The main window keeps a Browser preview
owner lease for the popped-out Session (`usePoppedOutSessionBrowserOwner`), so `preview_open` from
its Run opens in the main window. With the main window closed the call fails, as for a background
Run. A lease that cannot start shows "Browser preview is unavailable for the popped-out session."
The Hive panel's rows use the sidebar's `SessionItemContextMenu`, so they offer Pop out, and a
Worker link in a popped-out Queen opens in the main window.

### Entry points and shortcuts

- `usePopOutSession` (`features/session-pop-out/hooks/`) pops a Session out. Drafts past the totals
  on their own (checked before it asks), or past any bound with a waiting return (then filed), get
  "This session's drafts are too large to move together. Send or shorten a draft, then pop out
  again." Past only a cap on their own, they get "Could not pop out this session."
- The sidebar row: `popOut` on `SidebarSessionActions`, the hover icon
  (`features/sidebar/components/SessionRowPopOutButton.tsx`) and the row menu's item
  (`SessionPopOutMenuItem` in `SessionItemContextMenu`). The popped-out row shows Return to app.
- The header's `features/session-pop-out/components/PopOutSessionButton.tsx`, with a Session open.
- The command palette's "Pop out session", in
  `features/command-palette/lib/global-command-pop-out-items.tsx`.
- `session.popOut` in the shortcut catalog, with no default keys (decision 16), handled in the main
  window by `BuiltInShortcutHandlers` (`src/renderer/src/shell/useWorkspaceLifecycle.ts`).

`shell/pop-out/usePopOutShortcuts.ts` runs the main window's capture (`useUnifiedShortcutCapture`)
with the user's bindings and a handler for every command, so a new command must say what it does in
the pop-out. A command with nothing to do there has no rule, so its key reaches the focused field.

| Command | Default keys | In the pop-out |
| --- | --- | --- |
| `rightPanel.close` | `Mod+W` | Closes the pop-out through `session-pop-out:close`, as its close button does. |
| `session.popOut` | none | Returns the Session (Return to app). |
| `chat.new` | `Mod+N`, `Mod+Shift+O` | Starts a new session in the main window (`handOffNewSession`). |
| `chats.new` | `Mod+Alt+N` | Starts a new Chat in the main window. |
| `request.focus` | `Mod+Shift+A` | Moves focus to a docked request. |
| `session.copyLink` | `Mod+Alt+L` | Copies the Session's link. |
| `commandPalette.toggle`, `filePicker.toggle`, `sidebar.toggle`, `terminal.*`, `rightPanel.*` but close, `diff.toggle`, `preview.*`, `sessionTree.toggle` | as in the main window | Nothing. |

### Startup frame

The static frame in `index.html` paints a sidebar. The blocking startup script
(`startup-interface-scale.ts`) reads `?window=pop-out` and sets `data-window="pop-out"` on the root,
and `html[data-window='pop-out'] [data-startup-sidebar]` hides the sidebar column in `index.html`
and `StartupSkeleton` alike. The query is presentation only.

### Automation and QA

Under `OPENWAGGLE_AUTOMATION=1` the pop-out is created hidden and never revealed or focused. A
script on the DevTools protocol finds it as a second page and tells the pages apart by URL
(`window=pop-out`) or `api.getWindowRole()`, never by title. Electron lists the newest window first,
so the website capture scripts skip a `window=pop-out` page and take the oldest other page.

### Performance

- The main process loads the controller, window adapter and IPC handler through one dynamic import
  (`session-pop-out-startup.ts`).
- The root route imports `routes/-pop-out-window.ts`, which holds one dynamic import of the
  pop-out's boot (`routes/-pop-out-boot.ts`). The boot imports only types, and loads the page
  (`-pop-out-root.tsx`) and the shell (`loadPopOutShell()`) on demand. A boot that fails is tried
  again on the next navigation. A static re-export of `PopOutShell` would pull the shell into the
  main window's first load, since Rolldown chunks a barrel's modules before it drops unused exports.
- The main window's first load carries only what it runs: the role module, its guards, the pop-out
  store, the header button and row state, the navigation requests, the returned drafts and the
  redirect (`pop-out-redirect.ts`).
- A module both the first load and a lazy chunk reach becomes a chunk of its own. Eight more are on
  the chat-ready path, among them `session-pop-out`, `ContextMenu` and `useUnifiedShortcutCapture`.
  Grouping them with Rolldown's chunk options would change how every renderer module is chunked, so
  it is the maintainer's call.
- Three build changes cut what the first load already carried: a lazy chunk's preload list leaves
  out what `index.html` loaded (`initial-chunk-preloads.ts`), the first load's icons share one chunk
  (`renderer-chunk-groups.ts`), and the stylesheet drops Tailwind's `@layer properties` fallback,
  which Electron never uses (`tailwind-property-fallback.ts`).
- `session-pop-out:get-state` is exempt from the backend gate (`GUI_BACKEND_GATE_EXEMPT_CHANNELS`),
  since only the main process answers it. On a fresh profile a Session route at launch waited up to
  about 130 ms for it.

Budgets against `performance/perf-budgets.json` on `main`, each changed by
`bun run perf:budgets:update` in whole steps. Ten are raised and four are lowered.

| Budget | Main | Now | Step | Why |
| --- | --- | --- | --- | --- |
| `main.startup.<mode>.bytes`, five modes (`gui`, `session-host`, `hive`, `run`, `mcp`) | 9,764,864 | 9,830,400 | +65,536 | The pop-out's main code in the one main bundle (measured 9,785,044) |
| `main.startup.modules` | 5,056 | 5,072 | +16 | The pop-out's 21 main modules, two from its fixes and one split out of `typed-ipc.ts` |
| `preload.bytes` | 25,088 | 26,368 | +1,280 | The pop-out's preload API, 14 typed calls |
| `renderer.initial.entry.bytes` | 245,760 | 241,664 | -4,096 | Preload lists without what `index.html` loaded |
| `renderer.initial.bytes` | 1,777,664 | 1,794,048 | +16,384 | Guards, navigation requests, returned drafts, the Pop out items, the panel fit. The icons chunk and the preload lists cut 16,510 |
| `renderer.chat-surface.bytes` | 790,528 | 835,584 | +45,056 | The chat at small sizes and the docked cards (measured 834,296) |
| `renderer.assets.files` | 580 | 564 | -16 | One chunk for 34 icons, then the pop-out's chunks and the shared chunks |
| `renderer.assets.bytes` | 17,825,792 | 17,891,328 | +65,536 | The pop-out's code and the stylesheet's new rules |
| `renderer.chat-ready.requests` and `.chunks` | 161 and 155 | 136 and 130 | -25 | One chunk for 34 icons, then the eight shared chunks |

Open time on the production build run hidden, for a Session of 30 turns with tables and code blocks,
from the Pop out click to the pop-out's paint entries and to two animation frames after its first
transcript row:

| | First paint | Transcript row in the DOM | Painted transcript |
| --- | --- | --- | --- |
| First pop-out after launch, 5 launches | median 171 ms (160 to 182) | median 289 ms (285 to 294) | median 296 ms (292 to 301) |
| Later pop-out, 5 runs | median 176 ms (155 to 183) | median 282 ms (269 to 292) | median 287 ms (275 to 297) |
| Dev build, 2 runs | 301 and 320 ms | 1,060 and 1,083 ms | 1,082 and 1,104 ms |

## The layout check

The layout check measures the chat at small sizes in the running app. Its scripts are kept outside
the repository, so this section gives the method.

- **App.** `bun run dev:debug` starts the app hidden, with an ephemeral profile and the DevTools
  protocol on the port it prints, 9223 to 9225, where a script drives both pages (`.agents/skills/electron-qa/SKILL.md`).
- **Sizes.** Pop-outs at 420 × 400, 420 × 600, 560 × 700, 800 × 900 and 1200 × 900, at 100%, 110%
  and 125%, with a mouse, and the two smallest with touch too. Phone pages 320 × 568, 360 × 640,
  390 × 844 and 568 × 320 at 100% with touch. The main window at 1200 × 800 (alone, with the right
  panel docked, with the Summary docked) and 800 × 600, at each scale with a mouse. The chat alone
  at 320 × 520 and 390 × 796 with touch.
- **Scale and input.** The script sets the scale through the page's own store
  (`usePreferencesStore.getState().setAppearanceTypography`), because `settings:changed` skips the
  writing page. It emulates touch with `Emulation.setEmulatedMedia`, setting `pointer` and
  `any-pointer` to `coarse` and `hover` and `any-hover` to `none`.
- **States.** Twenty-three, each screenshotted, among them every composer menu, a paused queue, a
  queued edit, notices and no model. Three states hold a request, three queued messages and an error
  notice, delivered to `useAgentLoopEventStore` as the Host sends them, and open each card in turn.
- **Rules.** A state fails on a sideways scroll, a box past the window, a transcript under 4.5rem
  (except with a card opened in a short chat), a composer or send button not whole, a docked action
  covered or scrolled out of reach, an opened card's heading or decisions not whole or not in view,
  a folded headline under two words, overlapping text or boxes, a menu or item less than 8px inside
  the window, a hover action hidden under keyboard focus, a Tab order that is not the page order, a
  notice with no room, or a real double-click on a fold toggle (down, up, down with a click count of
  2, up, at 60 and 150 ms) that does more than a single click. With touch it also fails on a target
  under 40 × 40, overlapping hit areas, targets closer than 8px, or a control shown only on hover.
- **Measuring.** A point a scroller clips but can scroll to counts as reached, and a point under the
  notification stack, Scroll to bottom or an open popover counts as covered. A pinned row is never
  reached by scrolling. Touch inertness reads the control's own computed `pointer-events`. Checks
  that move focus run after the screenshot.
- **Pass bar.** At 420 × 400 and larger, at each scale with a mouse and with touch, with a request
  open, the queue folded and a notice showing, the request's heading, question and decisions are
  whole, uncovered and hit at their centres, and the composer is whole. The cells that miss it are
  in "Known limits".

## Spike results

The spike ran hidden, on macOS arm64 with Electron 45.4.1, and was not merged. "Production" is
`bun run build` run by the development Electron binary, not a packaged app. Each column is seven
runs on a seeded Session of 60 turns.

| | Production build | Dev build |
| --- | --- | --- |
| Request to the first transcript row in the DOM | median 268 ms (251 to 293) | median 777 ms (749 to 819) |
| Request to a painted transcript | median 292 ms (276 to 304) | median 849 ms (808 to 873) |
| Pop-out renderer when idle | median 139 MB (131 to 139) | median 336 MB (323 to 340) |
| Main renderer on the home screen, pop-out open | median 116 MB (114 to 148) | median 353 MB (334 to 363) |

It found the need for both store guards, the draft handover's four changes (collect the edited
draft, keep each preview's `File`, mark attachments before clearing, load drafts before the composer
mounts), background throttling off, and the background run monitor in the pop-out. With both pages
running, no monitor polled twice.

### Open after the spike

The maintainer ran the pop-out visibly on macOS and kept `type: 'panel'`.

- Confirmed: typing into the composer with a browser in front, a fake stream arriving while it
  floated, and staying above other apps.
- Confirmed most likely on the spike build, to check again on the finished build: the pop-out
  working after the main window closes, `Cmd+A`, `Cmd+C`, `Cmd+V` and `Cmd+Z` in its composer, and
  staying above a full-screen app.
- Not confirmed: following to another desktop (the user docs say it does), the attach file dialog,
  `BrowserWindow.getFocusedWindow()` with the panel focused, and Restart to update in a held close.

## Decisions made

Settled with the maintainer in a `grill-with-docs` session. Code comments cite them as "decision N".

1. Version 1 is chat only. The pop-out has the header, transcript, composer and Session Summary. The
   diff, files, terminal, Browser preview and Hive panel open in the main window.
2. The pop-out works like picture-in-picture for video in Arc and Zen. A Session shows in one place
   at a time, and nothing is mirrored. Popping it out moves its chat into a small window that stays
   above other apps, and opening it in the main window closes the pop-out. Rejected: a Session shown
   in both windows.
3. The flow, confirmed against a prototype. Pop out is a button in the main window's chat header and
   a hover icon on the Session's sidebar row. A main window showing that Session goes to the home
   screen (decision 19). The sidebar row stays, marked as in its own window. Return in the pop-out,
   or a click on that row, shows the Session in the main window. The composer draft, attachments
   included, travels both ways.
4. One Session can be popped out at a time. Popping out a second closes the first pop-out, whose
   Session becomes an ordinary row with its draft kept, and the main window does not open it.
   Raising the limit later is a small change.
5. The name is Session pop-out, in `CONTEXT.md`. The header button and row icon say "Pop out", the
   pop-out's button says "Return to app", and the row reads "Popped out". "Picture-in-picture" stays
   the Browser preview's word.
6. The close button, and `Mod+W` in the pop-out, only close it. The main window keeps what it shows,
   the Session is an ordinary row again, its run continues and its draft is kept. Return to app is
   what shows the Session in the main window. On Windows and Linux with the main window closed,
   closing the pop-out leaves no window, so the app quits and the draft is lost, as decision 17
   loses an unsent draft. Return to app keeps it. The user docs say so.
7. A click in the pop-out on something it cannot show, such as Open diff or a file link, returns the
   Session to the main window with that thing open. Confirmed against a prototype. A link to another
   Session opens it in the main window and the pop-out stays.
8. Closing the main window leaves the pop-out open and the run going. Return to app reopens the main
   window on that Session. A Dock click on macOS, or a second launch, opens it on the home screen
   and leaves the pop-out. The home screen on a Dock click waits for the maintainer's confirmation.
   On Windows and Linux `onWindowAllClosed` (`src/main/index.ts`) fires once the pop-out closes too.
9. In version 1 a Session pops out only when the user presses Pop out, as Zen does. The maintainer
   prefers Arc's way, where it happens by itself when the user leaves, and a later version goes that
   way.
10. The pop-out shows the full chat, the same transcript and composer as the main window, opening at
    420 × 600. It was chosen over a 320 × 400 view with a plain reply box, after a prototype of both
    at actual size, on the condition that everything in it is responsive.
    - The maintainer made that firm: "The whole chat transcript, composer and any other component
      shown in the pop-out needs to be responsive, yes or yes. Think of it as mobile first size, so
      it needs to be looking perfect in a mobile phone size, find the way to display it on smaller
      screens, and make it responsive to bigger screens." The target is a phone. The smallest
      pop-out at 125% is a 336 × 320 page, and the layout check runs down to 320 × 568.
    - "In the future, the chat might need to be visible in a phone screen, so if we fix that now,
      then we have it already for future." No phone build is in scope. The chat's fitting rules key
      on its own size, nothing is reachable only by hover, and controls have touch-sized hit areas.
      Gestures, a mobile shell, safe areas and a virtual keyboard layout are not built.
    - Touch belongs to the input, not to the chat's size. Hit areas, spacing and actions without
      hover key on `(pointer: coarse)` and `(hover: none)`, and a small window used with a mouse
      keeps a mouse's density.
    - 420px is `CHAT_MIN_WIDTH` (`shell/ui-store.ts`). The Session Summary docks when the chat is at
      least that plus the Summary's footprint (`use-session-summary-space.ts`).
11. The pop-out's minimum is 420 × 400 at every scale, and the content adapts to the window, never
    the other way round. The height was set after trying an Authorization request docked to the
    composer. A minimum that grows with the interface scale was rejected, and so was a request
    arriving as one line with Review, after the maintainer saw it. A request arrives opened, at
    420 × 400 above about one line of transcript, and a long question above none. "Everything is
    responsive" is an acceptance check: no clipped control and no sideways scroll at any size. A
    narrower pop-out, about 320px, is later work. The pop-out reopens where the user last left it,
    as long as its top can be reached on a display.
12. The pop-out follows the user everywhere the system allows: above every app, on every desktop and
    over full-screen apps, as Arc's video and the Browser preview's picture-in-picture window do.
    Version 1 has no switch to turn it off, so it also shows over a presentation and in a screen
    share. Typing into it with another app in front was confirmed on macOS.
13. The pop-out ships on macOS, Windows and Linux. The pop-out itself is an ordinary second window,
    and what varies is how far it follows the user. From the API notes of the installed Electron
    (`node_modules/electron/electron.d.ts`, 45.4.1):

    | | macOS | Windows | Linux, X11 | Linux, Wayland |
    |---|---|---|---|---|
    | Pop out, reply, Return to app | Yes | Yes | Yes | Yes |
    | Stays above other apps (`alwaysOnTop`) | Yes | Yes | Yes | No: "Not supported on Wayland" |
    | On every desktop (`setVisibleOnAllWorkspaces`) | Yes | No: "does nothing on Windows" | Yes | Listed for Linux, not checked on Wayland |
    | Over full-screen apps (`visibleOnFullScreen`) | Yes | No such option, not tested | No such option, not tested | No |

    OpenWaggle runs on native Wayland (`application-cli-arguments.ts` forwards `--ozone-platform`).
    Only macOS can be run from the maintainer's machine.
14. On Linux under Wayland the pop-out is an ordinary window that goes behind other windows when
    they are clicked. Pop out is not hidden there, and the user docs say so.
15. The pop-out's header adapts to the window's width, as confirmed on a prototype at 420 and 800
    wide. The smallest shows the Session title and Return to app, wider windows add the branch and
    project, then the Session Summary toggle ("Renderer: the pop-out" has the widths). It keeps the
    main header's renamable title, renamed there from the keyboard because the whole header drags
    the window, and a Hive Session's second line, whose running Workers return the
    Session with the Hive panel open. It leaves out the terminal, commit, diff, files and feedback
    buttons. Accepted cost: at the smallest size nothing in the header names the project.
16. One Shortcut registry command pops out the open Session, or returns it from the pop-out. It has
    no default keys, as the panel commands do (`shortcut-defaults.ts`), and shows in the command
    palette and the shortcut settings. `Mod+Shift+P` was rejected as VS Code's command palette
    chord. It works while OpenWaggle is focused. The app registers no system-wide shortcut.
17. Quitting and relaunching does not reopen the pop-out, as the main window reopens on no Session
    (`draftSession` starts `null` in `chat-store.ts`). The unsent draft is lost at quit, as in the
    main window, since composer drafts live in memory.
18. Desktop notifications keep ADR 0062's focus rule (`desktop-notification-presentation.ts`). With
    OpenWaggle not focused, the popped-out Session notifies with banner and sound, since the pop-out
    is small and can be behind other windows. With the pop-out focused its Session does not notify.
    A banner click focuses the pop-out, and the Session stays popped out. Rejected: sound only for
    the popped-out Session.
19. After its Session pops out, the main window shows the home screen with no Session open and no
    draft (`clearActiveSession`, then the index route). A draft would add a "New session" row, which
    #241 removed from archive for that reason. The neighbouring Session was rejected, because
    opening it marks it visited and clears an unread marker the user did not choose to clear.
20. Archive and delete follow the main window. The user's archive or delete of the popped-out
    Session closes the pop-out. A delete elsewhere closes it too. An archive by something else, such
    as Hive cleanup or the CLI, leaves it open with `ArchivedSessionNotice` and its Restore button.
21. Any Session can pop out: project Sessions, Chats, Queens and Workers. A new session draft
    cannot, because no Session exists until its first send.
22. No menu bar entry. `application-menu.ts` has no Window menu, and `Mod+W` in the pop-out is a
    shortcut of its own map.
23. The work landed as a throwaway spike, then two pull requests. The first held the window registry
    and the single-window fixes that had a consumer then, since Fallow fails unused code. It also
    fixed bugs without a pop-out. Electron lists the newest window first, so a Browser preview
    picture-in-picture window or popup took notification sounds, focus and the update dialog. The
    second holds the pop-out and its user docs. Rejected: one pull request with everything.
24. This gets ADR 0082, merged with the pop-out. It records the second window with its own renderer
    and role, and a Session in one window at a time. Rejected: no ADR.

## Details filled in

The decisions leave these open. The build does the following, and the maintainer may change each.

1. A second pop-out turns the first Session into an ordinary row with its draft kept, and the main
   window does not open it.
2. The terminal, diff and panel shortcuts do nothing in the pop-out. It has no command palette or
   file picker, and `@` in the composer still finds files.
3. The first time, the pop-out opens at the bottom right of the display the main window is on.
4. The pop-out takes focus when it opens, with the caret in the composer.
5. Native full screen is off. Windows and Linux keep a taskbar entry for it.

## Known limits

Layout-check cells accepted for version 1, each with touch and a notice shown. Dismissing the
notice, or a taller window, gives the card its room ("What gives way" has the order).

- 420 × 400 at 110%, a request open: Details (26px) has 17px between the pinned heading and
  decisions. The decisions and Hide move 11px as the notice comes and goes.
- 420 × 400 at 125%, a request open: the pinned heading and decisions overlap by 12px, so the
  question and Details show only by scrolling. The decisions and Hide move 46px with the notice.
- 420 × 400 at 125%, the queue open: a queued message (50px) has 32px between the pinned rows.
- 420 × 400 at 125%, the queue folded below an open request: its line shows 21px of 50px.
- The 568 × 320 phone page at 110% and 125%: rows and folded lines do not fit between the pinned
  rows, and some decisions are out of view.
- The chat alone at 320 × 520 with the docked cards: the notice's Show more or Dismiss is cut.
- As on `main`: the docked Session Summary covers dock controls at 1200 × 800, and two menus reach
  past a 320 × 520 frame.
- Keys typed after the Pop out hand-over go to the home screen's New session draft.
- A returned draft is lost if the main window reloads or crashes after filing it.
- Unsent drafts are lost at quit (decision 17).
- On Windows and Linux with the main window closed, closing the pop-out quits and loses its draft.
- A pop-out crash during a first send loses that send's first-send recovery.
- A Settings change made by the CLI reaches a window only at its next read.
- With the main window closed, `preview_open` from the popped-out Session's Run fails.
- A Session deleted by something else during the user's delete loses its drafts.
- The page's own `window.close()` is not held. Only the draftless unreadable-role path calls it.
- A notice coming or going moves the rows pinned at the dock's top.
- The queue's folded line pins on the composer only where there is room, and otherwise scrolls.
- Under a card opened above the queue, Hide is off its line's toggle where the queue's line gives
  way (420 × 400 at 125% with a mouse, with touch at 420 × 400 and 568 × 320) or the queue is open.
  The queue opened under a card taller than the dock in a narrow chat has its line below the view.
- A click more than a second after a fold toggle's reaches whatever moved under the toggle.
- At the smallest header size nothing names the project (decision 15).
- No switch turns staying on top off (decision 12).
- On Wayland the pop-out is an ordinary window, and the code does not detect Wayland.
- On Windows the pop-out stays on the desktop where it opened.
- The pop-out receives every Session's events, as any window does.
- The pop-out's shared chunks add eight chat-ready requests.

## Not yet verified

Besides the systems under "Status":

- Memory and start time outside an unpackaged production build on one Mac.
- A banner click, covered by unit tests only (`desktop-notification-pop-out.unit.test.ts`).
- Whether Chromium counts a window-activating click in a click chain's `detail`.
- The empty Session's view at 420px.

## Later

- Pop out by itself when the user leaves the app during a run, and return when they come back
  (decision 9). It needs rules: which Session, only while a run works, and what a Session that needs
  an answer does.
- A system-wide shortcut (decision 16), reopening the pop-out at launch (decision 17), a narrower
  pop-out of about 320px (decision 11), a switch for staying on top (decision 12), and more than one
  pop-out (decision 4).
- Event delivery and Host refresh scoped to the pop-out's Session and its Workers.
- First-send recovery in the pop-out that reads and merges before it writes.
- A usage statistics feature flag, with `docs/specs/usage-statistics-fields.md`.

## Further out: the Session's whole workspace in a pop-out

A separate ADR that amends ADR 0030, 0031 and 0043: move Browser preview ownership and its native
views between windows, make every persisted shell store safe for two writers, and keep app-wide
monitors in the main window. Not before version 1 has real use.
