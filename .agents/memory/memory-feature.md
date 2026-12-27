# Memory (the feature)

The Memory feature of issue #622: Notes, the Memory provider port, Comb, the note tools, how a
Run's notes reach the agent, and the conversation rows, the Memory page and Session deletion.
Not the repository's own `MEMORY.md` and `.agents/memory/`, which are contributor documentation.
Load when touching `src/main/{domain,application,adapters}/memory/`, `memory-extension.ts`,
`save_note`, note rows in the chat, the Memory page, or the delete-Session dialogs.

## Where it lives (December 2026)

- Domain, no Pi: `domain/memory/` (Note model and IDs, the Run rules in `memory-run-access.ts`,
  `always-loaded-limit.ts` with the opening text and `notesInEffect`, `note-arguments.ts` for
  `until`, `replaces` and `restoredNote`, `note-changes.ts` for what a Session was shown). Ports:
  `ports/memory-provider.ts` (five operations), `ports/seen-notes-store.ts`,
  `ports/memory-activity-log.ts` (Settings' counts), `ports/replaced-notes-store.ts`,
  `ports/memory-store-folder.ts` (Comb's folder, not a provider operation) and
  `ports/agent-kernel-memory.ts` (what a harness gets: opening, tools, pending updates).
- `application/memory/run-memory.ts` builds a Run's Memory in the agent-run preflight (and in
  `prepareWaggleRun` through `waggleRunMemory`); `save-note-tool.ts`, `save-note-approval.ts`,
  `search-notes-tool.ts`, `note-corrections.ts` and `note-updates.ts` are harness-neutral. Nothing here fails a Run: an
  unreadable store gives an `unavailable` opening, a failed tool call an `isError` result.
- `adapters/memory/`: Comb (wrapped in `withSecretScrubbing`), the file `SeenNotesStore`, the
  activity log and replaced-notes record (small JSON files in the Session Host state folder over
  `json-state-file.ts`), and `memory-live.ts`. `MemoryServicesLive` is provided to the Run
  executor (captured as optional services in `session-control-run-continuation-services.ts`) and
  to `AppLayer` for the Host UI channels: the same layer object, so one instance.
  The Environment identity is a random UUID in `session-host/environment-identity.json`.

## Several Memory providers (ADR 0097, Phase 2B)

- Every caller of `MemoryProvider` gets the coordinator (`application/memory/memory-provider-coordinator.ts`,
  `-selection.ts`, `-writes.ts`): Comb first, then each extension provider that is on
  (`memoryProvidersEnabled`; Comb on unless listed off). Reads ask every provider at once; one that
  fails or times out is left out as `skipped` and logged, and the read fails only when all fail.
  Search results interleave per provider before the limit. One always-loaded limit covers all.
- IDs: Comb keeps `n_…`; an extension note is `<providerKey>:<rawId>` (`note-provider-ids.ts`), with
  `providerKey` set. Saves route by `providerKey`, else the qualified ID, else
  `memorySaveDestination`. Read-only providers and `readOnly` notes are refused by save, replace,
  delete, edit and move; pinning a note of a provider without `setLoad`, read-only or not, writes a host pin (`memoryProviderPins`) and never round-trips the capped note through `save`; a note OpenWaggle cut when reading it has `shortened: true`, so Edit, Move and Restore refuse to save the capped copy back and a copy lists it in `shortened`. `settingsHostPins` writes one at a time, and only a non-empty full (`expiry: 'all'`) list where every note decoded prunes pins missing across two consecutive full listings.
- `adapters/memory/extension-memory-provider.ts` wraps a registered provider: timeouts (list 3 s,
  search 5 s, write 10 s, status 2 s) with an abort signal, every answer's container decoded (the answer schemas in `extension-memory-calls.ts`: a result
  that does not decode is `unavailable`, never a defect), note validation and caps, then
  `withReturnedNoteScrubbing`. The only provider text a write failure may show is the reason of the SDK's
  `MemoryProviderRefusedError` (`callProviderWrite`; told by its `code`, as an extension bundles its
  own SDK), which becomes `MemoryProviderRefusal` (`invalid`), one line, scrubbed, 300 characters.
  `save_note` and Undo show every `invalid` message, so never put a path in one; any other thrown
  message stays in the log. A delete over several providers keeps what went and carries the first
  `failure`. `runtime-memory-services.ts` provides the extensions' registry
  (`InMemoryExtensionMemoryProviderRegistryLive`, the same layer object `ExtensionHostServicesLive`
  holds, so one instance) and `DeclaredMemoryProviderCatalogLive` (manifests'
  `contributions.memoryProviders`, global packages, no build) to `MemoryServicesLive`.
- Notes from an extension provider are outside content (ADR 0088, ADR 0097): `prepareRunMemory`'s
  `onProviderNotesRead` (the Run's `toolRecord.providerNotesRead`) fires when the opening holds one or a
  `search_notes` result does, so the Run's saves ask (`OutsideContentKind` `memory-provider`).
- A provider a project-scoped extension registered (`CoordinatedMemoryProvider.projectPath`) is offered
  only to Sessions of that project: `prepareRunMemory` wraps the Run's provider in
  `withSessionProject`, which provides `MemorySessionProject` to each call, and the coordinator
  filters its providers by it (`offeredToProject`). A caller with no Session (Settings, copy) sees all.
- `save_note` and `search_notes` get a `provider` enum only when more than one provider is on
  (writable ones for save); with Comb alone their schemas are unchanged. Search lines end
  `; in <name>` and quote a provider's `passage`.
- Host UI revision 40 (`host-ui-revision-40.ts`): `memory:list-providers`, `memory:update-providers`
  (`application/memory/memory-providers-page.ts` refuses a destination that is off, read-only or not
  running), `memory:provider-notes-count`, `memory:copy-notes`, `memory:import-sources|preview|notes`;
  the window's own `memory:choose-import-file`. `memory:list-notes` carries each note's provider
  fields and `skippedProviders`.
- `notifyChanged` and a provider registering or leaving reach the window as the desktop-only
  sessionless Host event `memory-providers-changed` (`publishMemoryProviderChanges` in `adapters/memory/memory-providers-live.ts`,
  subscribed in `memoryProvidersLayer`, coalesced 250 ms); `useRefreshOnMemoryProviderChanges`
  (MemorySection) invalidates the providers, notes and count queries with a 2 s trailing throttle. Open Sessions are not pushed to.
- Renderer (`settings/components/sections/memory/`): `MemoryProvidersCard` holds a row per provider
  (switch labelled with the extension's name, badges (`Extension by <extensionName>`), Comb's folder or the extension's `settingsSectionId` through
  `SettingsContributionSlot`), "Save new notes to", and links that open the Extensions page through
  `extensions-page-request-store` (Browse on Memory, or one extension's details). Rows name the
  provider only while two or more are on; a read-only note only pins. `CopyNotesDialog` and
  `MemoryImportDialog` are imported statically and take their state as `controls` from the hooks
  (`useNotesCopy`, `useMemoryImport`) that `CopyDialogHost` and `ImportDialogHost` call: as lazy
  chunks they cost the renderer two asset files and saved nothing at startup (PR #693).

## Rules per Run and Settings

- `runMemoryAccess` maps Settings and the Run to `memoryAccessForRun` (domain): a
  `MemoryRunLocation` (Chat, project with its Personal and Project switches, elsewhere) plus
  Worker, Scheduled task (Heartbeat included), Waggle and the Agent definition's `memory`. It
  returns `{reads, savesTo}` or `{reads, savesTo: null, readOnly: reason}`; the reason picks the
  read-only guidance appended to `search_notes`' description. A Worker works where its parent
  does. `run-memory.ts` passes `projectNotes: false` until stage 7, so only Personal notes load.
- Settings: `memoryInChats` (on by default since slice 12) and `memoryAskBeforeSaving` (off, its
  switch on the Memory page) in `chat-instructions-settings.ts`; `memoryFirstSaveExplanation` in
  `memory-first-save-settings.ts`; `memoryPersonalNotesInProjects` (on by default since slice 12),
  `memoryAlwaysLoadedLimit` (400/800/1600/3000, 800), `memoryByProject` (`usePersonalNotes` on,
  `keepProjectNotes` off; `projectMemorySettings` in `shared/domain`) in
  `store/settings/memory-settings.ts`, `memoryCombFolders` in `memory-comb-folder-settings.ts`, and
  `memoryExistingUserSetup` (`not-needed`/`pending`/`answered`).
- `memory: false` travels from the stored Agent-definition snapshot as `agentMemoryOff` through
  `resolvedRunSpecialization` into `AgentRunInput` and `WaggleExecutionContext` /
  `RequestedWaggleAuthority`. `toWaggleKernelExecutionContext` copies only kernel keys, so the
  explicit Waggle runner passes it on by hand.
- An Agent definition's `tools` never hides note tools: `agentRunContextAllowlists` adds the Run's
  `memory.tools` names to the allowlist. Semantic validation returns a `suggestions` entry for a
  listed note tool instead of an unknown-tool diagnostic.

## First-time choice and usage statistics (slice 12, decisions 17 and 18)

- New vs existing user is decided once per profile, on the first settings read of a build with
  Memory, while `memoryExistingUserSetup` is unsaved (`store/settings/initial-defaults-read.ts`,
  `withInitialMemorySetup` in `initial-default-writes.ts`): any row in `sessions` (archived and
  Workers included) means existing, so both switches are saved off and the setup is `pending`;
  none means new, both on, `not-needed`. A profile that had saved either switch (pre-release
  builds) keeps it, `not-needed`. The three keys join the first-start write (`ON CONFLICT DO
  NOTHING` retries), and the Sessions answer is cached per process, so a reload before that write
  lands cannot flip a new user to existing. No database migration: a settings key keeps the ledger.
- `pending` mounts `MemorySetupDialog` (`features/onboarding`, lazy in `WorkspaceShell`, main
  window only). Turn on saves the two switches and `answered`; Not now, Escape or a click outside
  saves only `answered`. The window closes at once; a failed save asks again next launch.
- Usage statistics: the agent-run preflight forks `recordMemoryForUsageStatistics`, which goes
  through the recorder port's `recordWhenEnabled`, so the store is listed only while statistics
  are on, and only for the first Run of each UTC day per process (`memoryUsageStatisticsDailyGate`,
  claimed before the read); a switch changed later that day shows the next day. The day keeps the
  latest `memory` state; `install.active` gets `memory_chats`,
  `memory_projects`, `memory_provider` (the port's `MemoryProviderShape.kind`), `memory_notes`
  (Personal notes, expired included, bucketed), and `memory_saves` / `memory_saves_undone`: the
  activity log's 30-day `saved` and `undone` counts (`readMemoryActivityCounts`, the same numbers
  the Memory page shows), both left out when the log is missing or unreadable. Saves use the
  notes buckets (`0`, `1-5`, `6-20`, `21-100`, `>100`), undone `0`, `1`, `2-5`, `>5`; the pair gives
  decision 18's share of saves undone across installs. Every `MemoryProviderShape` wrapper
  (`withSecretScrubbing` spreads the provider) and test fake must carry `kind`.

## Which notes count, and the always-loaded limit

`notesInEffect(notes, now)` is the one filter for the opening, `search_notes` and the limit check:
it drops notes whose `x-openwaggle-expires` has passed. `selectAlwaysLoaded` then takes each set's
pinned notes in order, skipping one that no longer fits, so a long page keeps out no note after it.
A read-only extension note (`openingDetails`: a page the person wrote, its `text` only a title)
opens with its `details` quoted under its line, counts them, and a change to them is a note change
(`SeenNote.details`); every other note opens as its line alone. The opening reports `sets: [{scope, loaded,
overLimit}]`. Tokens are OpenWaggle's own estimate of 3 characters per token over each note's
opening line plus its line break. It is not what compaction or Pi count, and Memory may not import
Pi's estimators. `save_note` checks the limit before `provider.save`, without the notes it
`replaces`; an over-limit save fails and changes nothing.

## save_note and search_notes

- Order of a save: decode, resolve where it goes (`checkSaveTarget`: the named provider or the
  destination, and the providers of the notes it replaces, must be running, writable and keep the
  scope, else the tool answers with that reason and asks nobody), scrub secrets, check the limit, ask for approval (with the scrubbed
  text), write, `onWritten`. An edited approval's text is scrubbed and checked against the limit
  again. A removal is asked as `{kind: 'remove', texts}`; a correction's card names the notes it
  replaces ("Update this note?"). Removals and declines live in `save-note-approval.ts`. After an
  `approved` answer (a go-ahead never waited) `recheckAnsweredSave` / `removeNotesAfterApproval`
  take a fresh `now` (stamps, `until`, the limit) and read the named notes again: one gone or with
  other text or details than the card showed changes nothing ("changed while it waited"), and the
  result's `replaced` / `notes` are the fresh records.
- Saved details (`shared/types/memory.ts`, decoded by `saveNoteToolDetailsSchema`): `kind:
  'saved'` (with `confirmedByUser`, `editedByUser`, `expiresAt`, `replaced`, `removedSecrets`
  kinds, `note`) or `'declined'` (with `change` and the `noteIds` it would have changed); a
  removal is `kind: 'removed'` with `confirmedByUser`.
- `save_note` with text saves; with `replaces` it corrects or merges (the provider removes the
  named notes in the same write); without text it removes them through `removeNotes`. It reads
  the named notes first (`expiry: 'all'`), so the result details carry their full fields for
  Undo. Undo restores only OpenWaggle's fields: keys another tool added are not in the transcript.
- `until` (`parseNoteUntil`): a date lasts through the end of that day in the Host's local time;
  a date and time ends at that instant; a past one is refused.
- Every write path calls `onWritten({saved?, removed})` before the agent reads the result: a
  save, a correction (`removed` = `receipt.replaced`) and a removal (`removed` = what
  `provider.delete` reported). It records the Session's own change, so it never comes back to it
  as an update. A new write path must call it too.
- `search_notes` searches the sets the Run reads, on-demand notes included. Comb's `search` lists
  current notes (expired ones left out) before it applies the limit. It scrubs its query itself,
  so its result can name the kinds removed (`removedSecrets`, never the value).

## Comb's folders

- Each store folder is an OKF 0.3 bundle: `n_<id>.md` notes, `index.md` (Always loaded, On
  demand, Expired) rebuilt from the files at every write, `log.md` naming notes only by ID, so a
  correction or removal leaves none of the old text. Comb writes `index.md` and `log.md` only in
  a folder it owns (its index carries `x-openwaggle-store`, or the folder had neither file); a
  vault's own index or log stays byte for byte, and a folder whose index names another store is
  `unavailable`.
- Rewrites splice only changed values into the YAML text (`comb-frontmatter-edit.ts`), so keys
  other tools wrote, comments and quoting survive; it falls back to the `yaml` document for a
  flow mapping. `status: deprecated` (or an unknown status) retires a note: never listed.
- Folders: `userData/memory/personal` and `userData/memory/projects/<name>-<sha256 16>`, or the
  `memoryCombFolders` Setting, read at each operation. A chosen folder is never created or
  moved into; missing means `unavailable`. Writes hold `withProcessFileLock` on `.comb-write`
  in the folder (proper-lockfile, best effort across synced machines).
- `list` takes `expiry` (`current` by default, `expired`, `all`).
- `confirmedByUserAt` is OKF `verified: {by: human:user, at}`. A rewrite edits it in place, appends
  the block when missing, drops only a `human:` one from an unconfirmed note, and keeps another
  actor's.

## The opening notes stay as the Session began

`memory-extension.ts` sets the `openwaggle_memory` prompt section (a note's own
`<openwaggle_memory>`/`</openwaggle_memory>` becomes `&lt;…`, so it cannot end it) in `before_agent_start` and
freezes it per Session: the first Run with Memory appends a plain `openwaggle-memory-opening`
entry (`{text, notes, sets}`), and later Runs reuse the latest one on the branch, so a note saved
since then does not change the opening. An opening that loaded nothing and left nothing out is
hidden from the Session tree (`isSilentMemoryOpeningNode`); any other shows as the loaded line. A section first set on a
later Run of an existing Session reaches the model as a mid-conversation system message (Pi
diffs sections), which a provider without them folds into a new opening; the integration test
reads the collapsed prompt for that reason. A Run whose notes failed to load stores no entry.
Never add notes through a `context` handler that changes messages: Pi then folds every system
message into a fresh opening.

## Notes changed elsewhere reach an open Session

`note-updates.ts` compares the notes a Session was shown (a per-Session record in
`SeenNotesStore`, a JSON file under the Session Host state folder) with the notes it would open
with now: the loaded ones, in effect and within the limit, so an expired or over-limit note is
never reported as added. Every Run that reads notes gets updates, read-only ones (Worker,
Scheduled task, Waggle) included. A Run gets at most one pending update; its ID hashes Session,
record revision and change, so a retry reuses it. `memory-extension.ts` delivers it with
`installDurableContextDelivery` at `session_start`, as a `display: true` custom message
(`openwaggle-memory-update`, details `NotesChangedMessageDetails`) before the user's message. A
Run with a new opening (none stored, or a compaction after the stored one) reports the update
delivered unsent. The harness reports delivery; the application then records the change. A
compaction before the Run's first request (pre-turn threshold, idle handoff) rebuilds the opening
at once by changing the `before_agent_start` sections object, which Pi reuses for that request; a
later one is rebuilt at the next Run's start, because Pi copies the Run's sections every turn and
gives extensions no way to change them mid-Run. The rebuilt opening is the Run's own opening
text, so it applies the limit too.

## Outside content and the approval before a save (ADR 0088)

- `domain/memory/outside-content.ts` classifies one tool call (local, or an `OutsideContentKind`;
  unknown tools are outside) and builds the card's reason line; `domain/memory/network-commands.ts`
  holds the shell rule and its program list as data. Get tool names from the code: the web fork's
  are `web_search`, `fetch_content`, `get_search_content`, `source_check`; Browser preview is
  `preview_*`; MCP is `mcp__*` plus `list_mcp_resources`, `list_mcp_resource_templates`,
  `read_mcp_resource`; a codemode script's `models.*` calls show as nested calls and count as
  local, as do `project_actions`, `waggle_invoke` and the goal tools.
- The hive actions counted as outside are `read`/`turns`/`items`/`export` of another Session,
  `exports_read`, `delegations_read`, and a `search` whose result (seen at `tool_execution_end`) has
  a match with `discoveryEvidence.snippet` and `transcriptMatch` from another Session; no matches
  or title-only matches stay local. `chat-hive-search-note-approval.integration.test.ts` proves it
  on a real Pi session with the real Hive tool and search.
- The per-Run record (`application/memory/run-tool-record.ts`) is fed in `executeAgentRun`
  through `agent-run/run-observers.ts`, which wraps the Run's `onEvent` and the
  `onOrchestrationUpdatesDelivered` / `onPeerAgentReportsDelivered` callbacks (a delivered Worker
  result or report counts as outside; so does a `hiveWake` Run from its start, and a Run a Change
  request watch woke, as `source-control`). The Pi adapter
  changes nothing. `loadAgentRunPreflight` therefore takes the Run's `AgentRunMemoryContext`;
  tests pass `quietRunMemoryContext()` (`agent-run/__tests__/preflight-test-support.ts`). A Waggle
  saves nothing and gets `UNASKABLE_NOTE_APPROVAL`.
- The approval (`application/memory/note-mutation-approval.ts`) is a `confirm` interaction with
  purpose `user-input` and a `note: { change, text, reason, replaces?, details? }` field
  (`details`: the scrubbed details a save keeps, folded under **Details** on the card and in the
  message, so the confirmation covers them), raised through `requestAgentLoopInteraction` on the Run's wrapped `onEvent` so the transcript records it. The
  confirm response may carry `noteText` (the user's edit); the broker refuses it on anything but
  an approved save (`agent-loop-note-approval-response.ts`). A stopped Run settles the card with
  its fallback, so `signal.aborted` after the answer means unanswered, not declined. The renderer
  routes a confirm with `note` to `NoteApprovalRibbon` before the authorization check. An
  approved note gets `confirmedByUserAt`; an edited one is `generatedBy: 'user'`, and its settled
  row shows the saved text with "Saved · edited by you".
- Only a person answers it (ADR 0088/0030, amended 2026-12-16): the interaction carries
  `respondents: 'person'`; `submitAgentLoopInteractionResponse` takes `{respondent, channel}` and
  refuses `automation` (every caller but the unscoped `gui:local-user`, `isDesktopUserCaller`) with
  `interaction-requires-person` plus a `message`; full access passes `automation`. Session agents
  never hold `sessions:respond` anyway; the CLI/`mcp serve --owner` owner authority and profiles
  could. `requests-list` shows person-only requests to any reader (`sessions:read`).
  Real guarantee: "person" is the `gui:local-user` caller ID, which the authenticator gives any
  hello with `clientKind: 'gui'` and the local-user credential. A same-user process holding that
  credential, an agent's bash in a full-access Session included, can claim it. So the approval
  guards against agent tools, the CLI and MCP, not arbitrary programs; binding it to a real
  person surface is the ADR 0080 pairing question. Do not describe it as stronger.
- Hidden QA: Memory's tools come from an inline first-party extension, which automation hides
  ("Tool save_note not found") unless the app starts with
  `OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1`.

## Secrets never reach a provider

`domain/memory/note-secrets.ts` scrubs with the shared `@shared/utils/redact` rules (each with a
`kind`, through `redactSecrets`) plus Memory's own: more token prefixes, JWTs, a password in a URL,
a private key cut short, and long unlabelled random tokens (upper, lower and digits, class changes
on at least 0.4 of characters; lower-case hex is not caught). The kinds are `NoteSecretKind` in
`shared/types/memory.ts`. Markers such as `[REDACTED_API_KEY]` replace values, so a second pass
changes nothing. `save_note` scrubs first, tells the agent the kinds removed, and refuses a note
whose text was only a secret; `search_notes` scrubs its query the same way; and
`withSecretScrubbing` (`application/memory/`) wraps the provider in `memory-live.ts`, so every
caller's save and search is scrubbed for every provider. Notes are scrubbed on the way to a
provider, not on reads. The wrapper scrubs only text and details the save changes: when a save
holds something to scrub it reads the stored note (in the request's `movedFrom` scope for a move
to Personal notes) and passes through the fields that match, so a pin, unpin or move never
rewrites a hand-edited note. Logs name kinds only.
## Memory in the conversation (decision 20)

- Markers: `memory-marker-hydration.ts` turns the opening, `openwaggle-memory-unavailable` (a plain
  entry `{reason, openingKept}` a Run that could not reach Memory appends) and the
  `openwaggle-memory-update` custom message into structural assistant messages whose
  `metadata.memory` holds a `MemoryTranscriptMarker`; the renderer shows each as a
  `memory-marker` row. Openings are stored before the prompt, so `hydrateSessionMessages` moves
  an unavailable warning below its prompt (above the reply). A row with buttons must not sit
  inside `role="separator"`: its children leave the accessibility tree.
- Note tool rows come from the result details (`note-tool-view.ts`), never the arguments; a
  failed call is a plain tool row. A `save_note` still running is `NotePendingRow`: "Saving a
  note…", or "… · waiting for you" while the Session has a note approval of the same change
  (`useNoteApprovalWaiting`; an approval names no tool call, but asking is decided per Run). A folded turn keeps its `save_note` rows in sight
  (`turnPresentation: 'notes-only'`, ADR 0034 amendment), so Undo and the first-save explanation
  never hide. `saved` details carry `note` (the whole record, for Restore); a `declined` one
  (`change: 'save' | 'remove'`) is a "Not saved" / "Not removed" row with no Undo. A saved row adds
  quiet tags: "approved by you" or "edited by you", and "N secrets removed" (kinds counted, never
  a value). With an approval the save row (the note, its state and Undo) comes first and the
  settled card under it (never folded) keeps the question, why it asked and the answer.
- The Memory page reads its notes and counts again each time it opens (`refetchOnMount:
  'always'`): saves, Undo and Session deletion change them while it is closed.
- Undo and Restore (`note-change-revert.ts`, channels `sessions:note-change-state` and
  `sessions:revert-note-change`) run outside any Run, on `NoteChange` (saved or removed, never
  declined). The state is computed from the notes now, by ID and text
  (`note-change-reversal.ts`): `applied`, `undone`, `replaced`, `changed` or `unavailable`; a revert
  re-reads it and changes nothing when the row is behind. `replaced`: every note the change wrote
  is gone and in `ReplacedNotesStore`, which the Run's `onWritten` fills with a correction's
  `removed` IDs and a revert's saves empty again (Undo of the correction brings the note back).
  Writes are recorded as the Session's own, so other Sessions get them as updates. Undo records
  activity `undone`; Restore forgets it. The window sends the change, so every record goes through
  `restoredNote` (`domain/memory/note-arguments.ts`, shared with Settings' Undo of a delete) and a
  Restore's pinned note must fit the always-loaded limit; Undo is never limited. A write that
  fails partway (an Undo bringing back two or more notes) reports the notes that came back with
  the state read again, and records the notes it left in `StoppedUndosStore`
  (`memory-stopped-undos.json` in the Host state folder, keyed by Session and the row's
  `toolCallId`, which `NoteChangeReference` carries; forgotten with the Session). Only with that
  record, while the left notes are still gone and the others are back as they were
  (`partlyUndone`), does `noteChangeState` read `applied`; Undo again writes only the left notes
  and clears the record. A Restore that arrives then (stale window, double press) writes nothing
  and keeps the record; an Undo or Restore that finds `changed` or `replaced` forgets it as
  stale, while a state read only reads. Never infer a partial Undo from the notes alone: a full
  Undo followed by a delete or a correction elsewhere leaves the same shape, and must read
  `changed`, or Undo again would bring back a deleted note. Activity counts only the notes each
  call wrote.
- The first-save explanation is claimed in the `memoryFirstSaveExplanation` Setting by the first
  plain save row to render, so it stays with that row; Turn off Memory flips `memoryInChats`.
  An existing user who chose Turn on gets it too (the setup never claims it); Not now leaves
  `memoryInChats` off, so the Run has no note tools and no rows.
- Icons (maintainer's pick, December 2026): lucide `Brain` is Memory (Settings nav, the `memory`
  tool kind, the changed divider, a "Changed since" row). `MemoryIcon` (`features/chat`) adds a
  sign in the corner: check (loaded), plus (saved), pencil (updated; a replaced row fades it),
  clock (pending save), search (searched), warning (unavailable, warning colour). Removed and
  declined are `BrainOff`, undone is `Undo2`. The brain is cut round the sign with a CSS mask
  (`.memory-icon-*` in `globals.css`), not drawn on a disc, so it reads on any background.
  OpenWaggle ships only the dark Appearance (ADR 0015); light QA injects light tokens.

## The Memory page (slice 10)

- Host UI channels (revision 37): `memory:list-notes` and `memory:activity-counts` (read-only,
  admitted while draining) and `memory:manage-notes` (`host-ui-memory-dispatcher.ts`);
  `memory:select-folder` is the window's own dialog (`ipc/memory-handler.ts`), not a Host channel.
- `notes-page.ts` groups one set (`notes-page-groups.ts`: always loaded with the meter, on
  demand, expired) with each note's source from `noteSourcesOf` (`{kind: 'none'}` for a note
  written in Settings). `notes-management.ts` edits (keeps unknown fields, `generatedBy: user`),
  pins within the limit, deletes with Undo (`restore` re-saves the records, confirmation
  included, skips notes already held as they were, and on a failure partway returns `refused`
  naming the notes that came back, so the page keeps Undo), deletes the expired, and moves a
  Project note to Personal notes.
- Until stage 7 the page lists Personal notes only. A project in the picker shows just "Use my
  Personal notes here"; "Keep notes for this project", the project folder card and list, and
  "Move to Personal notes" are hidden. `keepProjectNotes`, per-project Comb folders and the
  `move-to-personal` command stay in the settings format and the Host, unused by the UI.
- Counts (`MemoryActivityLog`, 30 days, ID and kind only): `saved` from `onWritten` (approved and
  edited saves included), `undone` from conversation Undo, `deleted` from the page and from
  deleting a Session's notes, `edited` from the page. "Confirmed by you" reads
  `confirmedByUserAt`, which `NoteRecord` carries so Undo and Restore keep it.

## Note links that open in other apps (Q53, Q66, ADR 0097)

- A manifest declares extra schemes in `openUrlSchemes` (`["obsidian"]`, at most 8). Only names
  are validated; the policy is the SDK's allow list plus hard refusals (`OPEN_URL_SCHEME`,
  `openUrlSchemeProblem`, `partitionOpenUrlSchemes` in `internal/open-url-scheme.ts`). A scheme
  off the list or refused is dropped with a warning (`validateExtensionManifest().warnings`, the
  loader's `open-url-scheme-ignored` diagnostic, `ignored` in the requirements view), never an
  invalid manifest. `trusted-main-activation.ts` passes only the listed schemes to the registry.
- `domain/memory/note-link.ts` reads every link through `new URL` and hands on its `href`; it
  refuses `hasUnsafeNoteUrlCharacter` (C0, space, DEL; `shared/domain/note-link.ts`),
  credentials and >4,096 characters before or after normalising; an over-long link's scheme is
  read from its first characters (`noteLinkScheme`), never parsed whole. `noteLinkVerdict` (Host, with the declaration) and
  `openableNoteLinkHref` (window: form, refusals, list only).
- The renderer never sends a URL. **Open where it is kept** calls the window's
  `memory:open-note-link` (`ipc/memory-note-link.ts`), which asks the Host's
  `memory:resolve-note-link` (`application/memory/note-links.ts`, not read-only). `needs-approval`
  carries `extensionId` and a one-time `approvalToken` (`note-link-approvals.ts`: per note,
  package and scheme, 5 minutes, at most 32 open with the oldest dropped, expired ones pruned on
  mint, in memory, spent on any use). Allow resends the token; the Host
  saves only when the note's current link still has that scheme and package, else asks again with
  a new token; a relink to the same scheme and package opens (the Allow covers the scheme).
- Only the Host writes `extensionOpenUrlSchemesAllowed`: it is in `settingsSchema` but not
  `settingsWireFields`, so `settings:update` drops it. Keys are packages, `noteLinkAllowKey`
  (`global:<id>`, `project:<projectPath>:<id>`): a project package may share a global one's ID.
  Take back is `memory:revoke-note-link-scheme` with ID and scope, called from
  `ExtensionAllowedLinks` (not the store, to keep it out of the first screen);
  `uninstallExtension` and the workflow's `removeExtensionPackage` call
  `forgetExtensionNoteLinkAllows(id, scope)` (via `serviceOption`, failure logged). Every write
  goes through one module semaphore (`updateAllowed`), which re-reads the map inside the permit.
- Trust boundary: the token proves the Host asked and the note's link still has that scheme and
  package; it does not prove a person clicked. Only the app's own renderer document has `window.api` (preload in the main frame
  only; extension frames are opaque-origin, visualizations and MCP Apps are on their own
  custom-protocol origins and navigation-locked). Review round 2 kept this, with no native
  confirmation.
- When the Host says it saved an Allow, the window calls `announceSettingsChanged` before it opens
  (the open can fail, always under hidden QA), and `use-note-link.ts` re-reads Settings after any
  Allow. Before this, Links you allowed stayed empty until a reload after a blocked open.

## Deleting a Session and its notes (slice 11)

- `sessions:list-saved-notes` (Host UI revision 37, read-only, admitted while draining) returns
  `SessionSavedNote[]` from `listBySourceSession` across every scope; no provider or an unreadable
  store gives `[]`, so the dialog offers nothing. `sessions:delete` and
  `sessions:delete-archived-sessions` take `{deleteSavedNotes: true}`; the Host lists the notes
  again after the Sessions are gone (`deleteSessionSavedNotes` in
  `application/memory/session-saved-notes.ts`), deletes them per scope through `provider.delete`
  and returns `savedNotes: {deleted, failure?}`, recording activity `deleted`. Only selected
  Sessions that were deleted lose notes; a kept or failed one keeps them. The deletion is no Session's own write, so open Sessions
  get it as an ordinary update (removed entries carry `origin: unknown`, as every removal does).
- Every deletion path forgets the Session's seen-notes record: `commitVisualizationDeletion`
  (`session-visualization-deletion.ts`) calls `forgetSeenNotes`, which uses the optional
  `SeenNotesStore.remove`.
- `noteSourcesOf(sessionIds)` (`application/memory/notes-page.ts`) maps each source Session ID to
  `NoteSource`: `{kind: 'session', title, chat}` or `{kind: 'deleted-session'}`; the notes page
  reads it for "From a deleted Chat".
- Renderer: `SessionDeleteDialog` (sidebar and Hive rows) and the Archived items page show
  `SavedNotesDeleteOption` (`features/sessions/components`) only when the Sessions saved notes;
  Archived items then swaps its native confirm for `ArchivedDeleteDialog`, one checkbox for the
  whole selection. Every single and archived delete confirmation adds
  `searchForgetsSentence` ("The agent won't find this chat/session in searches anymore.", "these
  sessions" for several, which Remove project's confirmation also says; it has no notes option, as
  a project's notes are stage 7's question). Copy is lowercase, as the dialog's own text.

## Testing note saves

- A test that saves through `save_note` pays 5 fsyncs per save (note, `index.md`, `log.md`, `activity.json`, the Session's seen notes). Pass the always-loaded limit with the longest notes (three 300-character notes fit the 400-token minimum), not dozens of saves: 20 saves timed out at 60 s on a slow CI disk, and the loop then recreated its temp folder after teardown.
