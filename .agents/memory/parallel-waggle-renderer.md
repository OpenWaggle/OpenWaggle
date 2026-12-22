# Parallel Waggle in the renderer

Renderer notes for ADR 0100, the Parallel Waggle surfaces (slice 7): the cached group list, the
Overview route, the sidebar rows and the member strip. Load when touching `features/parallel-waggle`
or the sidebar's group rows. The composer's Waggle band is in `composer.md`; the Host group service
is in `parallel-waggle-host.md`.

## Parallel Waggle surfaces (ADR 0100, slice 7)

`features/parallel-waggle` shows the Host-owned group and sends it commands; it owns no group state. One cached list (`queryKeys.parallelWaggleGroups`, `queries/parallel-waggle-groups.ts`) is read by the sidebar, the Overview and the member strip, and `useParallelWaggleGroupSync` (mounted once in `WorkspaceShell`) applies the sessionless `parallel-waggle-group-changed` event to it and rereads on a resync. A command answer's `group` goes into the same list; a `refused` outcome (`not-implemented` included) is thrown as an `Error` with the Host's sentence (`appliedOrThrow`), so every caller shows it as any failed command.

- The Overview is the route `/parallel-waggle/$groupId` (`?keep=<memberId>` opens the Keep confirmation for that member; the member strip's "Keep this" and a card's Keep navigate there). It counts as a full page like `/pages/*`: `FULL_PAGE_PATH` in `WorkspaceShell` and `activeViewFromPathname` (`'page'`), so no chat header shows and no Session row is the open one. The composer navigates there after it creates a group.
- Members are left out of the sidebar's project and Chat rows by `buildSidebarProjectGroups({ parallelWaggleGroups })`, which puts each group in its project (or `chatParallelWaggleGroups`) as one row sorted with the Sessions. The members stay in `parallelWaggleMemberSessions`, which the project roll-up counts, and in `allSessions`, which the project-wide archive acts on. A pinned member still shows in Pinned: a pin is the person's own choice.
- The group's rolled-up status reuses the Session status roles (`needs-you` as awaiting-input, `running` as working, `done` as completed, `failed` as error) through `resolveSessionStatusPill`, so the colours and glyphs match the rows around it.
- The member strip is `ActiveParallelWaggleStrip`, rendered by `WorkspaceShell` under `Header` for the route's Session; the Session pop-out has none.
- Opening a Session from the Overview (Start fusion, Keep, a card's Open) goes through `useParallelWaggleNavigation`, which calls `setActiveSession` before `navigate`. `useStoreFollowsRoute` sends any Session URL back to `/` while the chat store holds a `draftSession`, so a bare `navigate` from the Overview landed on the new-session draft whenever one was open (found in the QA of this feature). Any new place that opens a Session by route must select it first, as the sidebar, palette and link opener do. The project count in the sidebar header counts a group as one row (`sessions.length + parallelWaggleGroups.length`).
