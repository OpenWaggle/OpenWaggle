# Archiving, deleting and replacing under the Session locks

How a removal or a replacement waits for a Session's Runs without deadlocking on the attachment
transition, how the sidebar shows an archive or delete before the Host answers, and the desktop
fence wake-up they depend on. Load when touching `session-desktop-removal`,
`session-attachment-cleanup`, `sidebar-session-removal`, the desktop-service poll or any change the
renderer shows before the Host answers.

## A replace must not wait on its Run while holding the attachment transition

The Session Control dispatcher holds a Session's attachment transition for a whole non-interrupt
command. `replace` waits there for the interrupted Run to settle, and that Run's teardown
(`withRunAttachmentCleanup`) releases its attachments under the same transition before it
settles. Every replace of a live classic Run deadlocked: the Worker stayed `active`, the replacing
Queen's Hive tool call never returned (the dispatch is uninterruptible), and GUI Stop on the
Queen waited on a Run that could not settle, so the renderer showed "Timed out waiting for the
Local Session Host" while the Host kept serving other Sessions. Host restart then recovered both
Runs as `interrupted-by-host-loss` and paused the Worker queue with `host-lost`.

The replacement now lends its transition to exactly the awaited Run
(`lendSessionAttachmentTransitionToSettlingRun`, borrower named by `settlingRunId`); every other
operation stays excluded. An explicit Waggle that was still pending (waiting for the previous Run's
writer) hung the same way; a running one did not, as its writer is released before the cleanup. Its
teardown runs `cleanupUnreferenced`, which under the replacement's loan would delete the attachments
the replacement has bound and not yet referenced. So it borrows the loan to settle but leaves that
pass until after the replacement (`unreferencedAttachmentCleanupForRun`).

GUI/CLI `interrupt` now waits at most `RUN_INTERRUPTION_SETTLEMENT_WAIT_MS`
for settlement and then answers `interruption-requested`. The wait must be marked
`Effect.interruptible`, or the dispatcher's uninterruptible region makes the timeout wait too.

Archive had the same deadlock: `withSessionDesktopRemoval` waited its whole 30 s for Runs whose
teardown needed the transition the archive command held, then failed. It now lends the transition to
every teardown of the Session's own work (`lendSessionAttachmentTransitionToRemovedSessionRuns`),
explicit Waggle included, which runs its pass at once: a removal binds no attachments for
`cleanupUnreferenced` to delete. Do not step aside from the transition instead: archive also holds
the command serialization, so a Follow-up queued meanwhile would take the transition and deadlock.

## Archive and delete leave the sidebar at the click

`removeSession` (`sidebar-session-removal.ts`) hides the row and opens the neighbour before the Host
answers. Rows are hidden where they are drawn (`useSessionRemovalStore`, `withoutRemovedSessions`),
never taken out of the catalog, so a catalog read that lands before the Host commits cannot bring
one back. The Workers under the Session that the catalog holds are hidden with it, and a reader on
one of them leaves for the Session's own neighbour. Hiding ends only after the lists were read
again, on success and on refusal: a failed Hive removal can have archived the Session anyway. The
chat store forgets a deleted Session only once the Host deleted it; forgetting it at the click sent
the chat route home before the neighbour's navigation landed, and restoring a snapshot on failure
undid whatever changed meanwhile.

About one archive in three also took 5 s: a desktop fence release has no command, only a queue wake,
and a wake between two desktop polls was lost, so the next poll slept its whole `pollTimeoutMs`. A
poll now waits from the revision of the last fences it was sent (`DesktopLease.seenRevision`).

With no neighbour left, the store is emptied while the route still names the Session, and
`useStoreFollowsRoute` reopened it: it now skips a Session in `useSessionRemovalStore`. A read by id
started by the Host's own event can supersede the removal's (`forgetRemovedSessions` drops the row
itself for that reason). Both showed only in the real app.

## The same pattern for every other optimistic change

A pending change is drawn over what the Host has, never written into a catalog or a query cache. It
ends only after the lists were read again following the Host's answer, a refusal is a toast that
brings back only that change, and changes to one item go to the Host one at a time, in click order:
switches that no longer grey out would otherwise have two calls in flight that can land out of order.

- `createPendingChanges` (`shared/lib/pending-changes.ts`) is the helper for a switch or a deleted row
  (Scheduled tasks, skills, Agent definitions, MCP). TanStack Query tells its observers on a later
  task than the read resolves in, so it waits one task before it stops showing the change; ending at
  the `await` flashed the old value. The Follow-up queue ends at the queue revision it read instead.
- `useSessionRemovalStore` also says whether a removal archives or deletes, and holds restores.
  `pendingSessionChanges` turns it into what a list that keeps archived rows shows (the Hive panel).
- Conversation branches use `useSessionBranchChangesStore`, pins the pending list in
  `pinned-sessions-store`, Archived items `useArchivedItemsLeavingStore`, and Parallel Waggle groups
  `useArchivingGroupsStore`.
- An accepted change whose next read fails must not end at the old data: `invalidateQueries` and
  `refetch` resolve with it. `createPendingChanges` needs a `reread` that rejects (`throwOnError`),
  unless `send` wrote the Host's answer to the cache as the MCP switches do. It tries the read twice
  more (after 1 s and 5 s), then shows what the cache has. The Follow-up queue keeps the change until
  a newer revision is drawn, a minute at most.
- Merged Sessions archived together or automatically go through `archiveMergedSessionsWithUndo`.
- A row that leaves takes keyboard focus with it: `useLeavingRowFocus` moves it to the next row.
- Undo in an archive's or a restore's toast still waits for the Host: the catalog dropped the row, so
  the window has no summary left to draw it from.
- Emptying the Archived page switches it to its empty state at the click, so its errors and selection
  live above the list. There is one toast slot: a partly failed restore says both in one toast, so
  Undo survives.
- Never show what the Host has not said: a resumed Scheduled task says "Resuming" and no next run (a
  paused one has `nextRunAt: null`, which reads as "Schedule ended"), and a server being turned on
  says "Not checked yet". A deleted task keeps its open editor until the Host confirms.
