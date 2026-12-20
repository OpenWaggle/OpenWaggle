# Memory (the feature)

The Memory feature of issue #622: Notes, the Memory provider port, Comb, the note tools, how a
Run's notes reach the agent, and the conversation rows, Settings > Memory and Session deletion.
Not the repository's own `MEMORY.md` and `.agents/memory/`, which are contributor documentation.
Load when touching `src/main/{domain,application,adapters}/memory/`, `memory-extension.ts`,
`save_note`, note rows in the chat, Settings > Memory, or the delete-Session dialogs.

## Where it lives (December 2026)

- Domain, no Pi: `domain/memory/` (Note model and IDs, the Run rules in `memory-run-access.ts`,
  the opening text, `always-loaded-limit.ts`, `notes-in-effect.ts`, `note-arguments.ts` for
  `until` and `replaces`, `note-changes.ts` for what a Session was shown). Ports:
  `ports/memory-provider.ts` (five operations), `ports/seen-notes-store.ts`,
  `ports/memory-activity-log.ts` (Settings' counts), `ports/replaced-notes-store.ts`,
  `ports/memory-store-folder.ts` (Comb's folder, not a provider operation) and
  `ports/agent-kernel-memory.ts` (what a harness gets: opening, tools, pending updates).
- `application/memory/run-memory.ts` builds a Run's Memory in the agent-run preflight (and in
  `prepareWaggleRun` through `waggleRunMemory`); `save-note-tool.ts`, `save-note-approval.ts`,
  `search-notes-tool.ts`, `note-corrections.ts` and `note-updates.ts` are harness-neutral. Nothing here fails a Run: an
  unreadable store gives an `unavailable` opening, a failed tool call an `isError` result.
- `adapters/memory/`: Comb and the Vault provider (each wrapped in `withSecretScrubbing`, chosen by
  `memoryProvider`), the file `SeenNotesStore`, the
  activity log and replaced-notes record (small JSON files in the Session Host state folder over
  `json-state-file.ts`), and `memory-live.ts`. `MemoryServicesLive` is provided to the Run
  executor (captured as optional services in `session-control-run-continuation-services.ts`) and
  to `AppLayer` for the Host UI channels: the same layer object, so one instance.
  The Environment identity is a random UUID in `session-host/environment-identity.json`.

## Rules per Run and Settings

- `runMemoryAccess` maps Settings and the Run to `memoryAccessForRun` (domain): a
  `MemoryRunLocation` (Chat, project with its Personal and Project switches, elsewhere) plus
  Worker, Scheduled task (Heartbeat included), Waggle and the Agent definition's `memory`. It
  returns `{reads, savesTo}` or `{reads, savesTo: null, readOnly: reason}`; the reason picks the
  read-only guidance appended to `search_notes`' description. A Worker works where its parent
  does. `run-memory.ts` passes `projectNotes: false` until stage 7, so only Personal notes load.
- Settings: `memoryInChats` (on by default since slice 12) and `memoryAskBeforeSaving` (off, its
  switch on Settings > Memory) in `chat-instructions-settings.ts`; `memoryFirstSaveExplanation` in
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
  Settings > Memory shows), both left out when the log is missing or unreadable. Saves use the
  notes buckets (`0`, `1-5`, `6-20`, `21-100`, `>100`), undone `0`, `1`, `2-5`, `>5`; the pair gives
  decision 18's share of saves undone across installs. Every `MemoryProviderShape` wrapper
  (`withSecretScrubbing` spreads the provider) and test fake must carry `kind`.

## Which notes count, and the always-loaded limit

`notesInEffect(notes, now)` is the one filter for the opening, `search_notes` and the limit check:
it drops notes whose `x-openwaggle-expires` has passed. `selectAlwaysLoaded` then keeps each set's
pinned notes in order up to the limit, and the opening reports `sets: [{scope, loaded,
overLimit}]`. Tokens are OpenWaggle's own estimate of 3 characters per token over each note's
opening line plus its line break. It is not what compaction or Pi count, and Memory may not import
Pi's estimators. `save_note` checks the limit before `provider.save`, without the notes it
`replaces`; an over-limit save fails and changes nothing.

## save_note and search_notes

- Order of a save: decode, scrub secrets, check the limit, ask for approval (with the scrubbed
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

## The Vault provider (ADR 0093, slice 14)

- `memoryProvider` (`comb` default, `vault`) and `memoryVault` (`folder`, `agentFolder`,
  `excludedFolders`, `projects`) in `store/settings/memory-vault-settings.ts`; folders inside the
  vault are relative, and a value with `..` or a full path is dropped. The agent and project
  folders (`vaultWritableFolder`, and the renderer's `vaultFolderInput`) also refuse a hidden
  segment (`.obsidian`: the walk never reads it, so the agent could not read back its pages); a
  left-out folder may be hidden (`.private`, `..notes`) and stays in the Left out list. `memory-live.ts` provides
  `selectedMemoryProvider` (application), which reads the setting at each operation; its `kind` is
  a getter for the provider the latest operation used, so never spread it. No settings read while
  the layer is built: the settings store reads through the same runtime and deadlocks.
- `adapters/memory/vault-*.ts`: `vault-layout.ts` (pure path rules: hidden folders, `.obsidian`,
  `.trash`, left-out folders; Personal notes = vault minus every project folder; a project = its
  folder, default `<agent>/Projects/<basename>`), `vault-files.ts` (no symlink followed, writes
  through real folders inside the vault), `vault-refresh.ts` (walk + size/mtime at every
  operation, no watcher), `vault-index.ts` (better-sqlite3 file per vault under
  `session-host/memory-vault-index/`, page stamps and agent notes in memory, page text only in the
  file, read by `noteWithPage` for the notes an operation returns, passages in FTS5; several Hosts
  opening a new file got "database is locked" from `journal_mode = WAL`, which ignores the busy
  timeout, so it is retried, and the schema check and rebuild are one IMMEDIATE transaction), `vault-search.ts` (BM25,
  AND then OR), `vault-meaning.ts` (e5 vectors embedded in the background after each operation,
  RRF fusion), `vault-notes.ts` (page → Note), `vault-store.ts` (writes under a lock,
  `<hash>.write`, beside the index: nothing is written in the vault outside the agent folder). An mtime/size pair that does not change is not re-read: tests that rewrite a page must
  change its size or set its mtime. `readPageFile` drops a leading BOM (so a header is found);
  `rewritePageFile` puts it back. A pin splices with the page's own fences and line break
  (`editFrontmatter` inserts lines ended as the YAML's first line), so pin then unpin gives back
  the bytes, except that an empty or blank header (`---` then `---`, only whitespace between) is removed on unpin (a page never pinned keeps it); a header that is not a mapping fails `invalid` naming why, never quoting it. A pin of a user page is rewritten in place
  (`rewritePageFile`), never temp + rename: its birthtime orders pinned pages. In place truncates
  first, so its path and bytes go to a `<hash>.page-backup` beside the index (never the vault;
  `vault-page-backup.ts`), written to `.tmp`, synced and renamed into place, never over one
  already there; its first line holds the path, the bytes' length and SHA-256, and a backup that
  does not match them is `unreadable` (cut short: the page is left alone, the backup removed). It
  is written back on a failed write and removed after; a write that failed without touching the
  page (read-only) finds the page intact, removes the backup and rethrows its own error. One left by a crash or a failed put-back is settled under the lock before the next write
  (`locked` in `vault-store.ts`): put back when its page differs and was last modified within
  60 s of the backup's mtime (the failed write), then removed. A page changed later is the
  person's edit: left alone, and the backup renamed `<hash>.page-backup-<UTC time>` so it no
  longer blocks writes. Logged by page path and kept file name only. The rule reads only mtimes:
  a user edit that keeps an older mtime (`rsync -t`, a restore tool) and lands within the window
  is taken for the failed write, and the backup is put back over it. A header that does not parse is logged with YAML's error codes only, since
  its messages quote the header's lines.
- A user page is a `Note` with `readOnly: true`, a `p_` page ID hashed from its path,
  `generatedBy: 'user'`, `environmentId: ''`, the file name as text and the page as details.
  Settings gets a 300-character preview of each (`notes-page.ts`, tokens counted on the whole
  page) and renders 200 rows per group at a time (Show N more): on a 5,000-page vault the page
  went from 12.2 M to 2.8 M characters and the index's heap from 12.5 to 2.1 MB.
  `normalizeReplacedNoteIds` accepts page IDs (`isNoteReference`) so `findReplacedNotes` can refuse
  them with an actionable message; the provider also fails `invalid` on any change but a pin.
  `memoryOpeningLine` loads a read-only page whole and the limit counts it; an agent page loads
  as one line. `NoteSearchResult.passage` and `FoundNote.passage`/`readOnly` carry the match;
  `withSearchResultScrubbing` scrubs vault results (Comb's are not wrapped), and
  `vault-refresh.ts` cuts passages from the scrubbed page, since a rule cannot see a key split
  across two passages, and `run-memory.ts`
  scrubs read-only pages at the opening (`scrubbedUserPage`, after the limit is applied to the
  page as stored); the page on disk is untouched.
- Agent pages (`vault-agent-page.ts`, maintainer decision 2026-12-18, ADR 0093 amendment): text
  is the first body line, details after a blank line; flat `memory-*` keys (`id`, `saved`,
  `created` only when another minute, `author: user` only when the person wrote it, `confirmed`,
  `expires`, `source`, `environment`) plus `openwaggle: always`. Times are local
  `YYYY-MM-DDTHH:mm`: Obsidian 1.15 infers `datetime` only from exactly that form (`cE` in
  app.js), and seconds or a `Z` make it text, so vault times are kept to the minute
  (vault test fixtures use whole minutes). Properties labels show ~12 characters (9em), so an
  `openwaggle-` prefix would truncate saved/source and created/confirmed to one label. Pages with
  `x-openwaggle-id` (earlier layout) read through `readNoteFields`; any rewrite converts them.
  `vault-agent-page.ts` is in the lazy module, so it uses `scalarText` and hand guards, not yaml
  or Schema directly.
- The vault code is a main-build lazy module (`memory-vault-module.js`): `vault-memory-provider.ts`
  (Effect façade, main bundle) reads the settings and calls `vault-operations.ts` (Promise code, in
  the file) through `lazyVaultOperations` in `memory-vault.ts`, which loads the code and opens the
  indexes on the first vault operation. Nothing in the file may import Effect, yaml or Schema
  directly: what it needs of them goes through modules the main bundle hands over
  (`MEMORY_VAULT_PEER_FILES`, `vault-rows.ts` for the SQLite row decoders), or the build fails.
  Handing `effect/Effect` and `effect/Option` themselves cost 31 KB of startup bytes (measured).
- ADR 0093's timings come from a throwaway script (5,000 seeded pages in 25 × 7 folders, run with
  `bun` over `createVaultOperations`). Take walk and word-search figures from runs without the
  model: while passages embed in the background every operation runs two to three times slower.
  Re-measure when the index or refresh path changes.
- `listBySourceSession` covers Personal notes and only the project folders chosen in
  `memoryVault.projects`; a default project folder cannot be mapped back to its project path.

## Where notes are kept and copy on switch (slice 13)

- `ports/memory-providers.ts` (`MemoryProviders.byChoice`) holds every provider instance, each
  already scrubbing-wrapped; `memory-live.ts` builds `MemoryProvider` (`selectedMemoryProvider`)
  over the same instances with `Layer.provideMerge`, so a copy writes where the switched provider
  reads. Only the copy uses `MemoryProviders`; everything else stays on `MemoryProvider`.
- `application/memory/provider-switch-copy.ts`: `copyNotesBetween` (pure over two
  `MemoryProviderShape`s, no Pi) lists every scope with `expiry: 'all'`, drops `readOnly` pages,
  skips IDs the target holds, saves the rest as they are, and copies a pinned note that would pass
  `checkAlwaysLoadedSave` as `on-demand` (`unpinned` in the report). Failures per note and
  unreadable scopes are collected, never thrown. Scopes come from Settings (`copyScopes`:
  Personal + projects with `keepProjectNotes`, a Comb folder or a vault folder), since no provider
  operation lists sets and Comb's default project folder is a path hash.
- Host UI channels (revision 37, added before it shipped): `memory:provider-notes-count`
  (read-only, admitted while draining) and `memory:copy-notes`. `memory:select-folder` takes an
  optional `MemoryFolderPurpose` (`comb`, `vault`, `in-vault` which returns the folder relative to
  the vault and refuses one outside it).
- Renderer: `MemoryProviderPicker` (options from `memory-provider-options.ts`, a list so installed
  providers can join), `VaultSetup` (vault folder, agent folder text field, left-out list with
  `.obsidian/` and `.trash/` fixed), `ProviderSwitchDialog` + `use-provider-switch.ts`. Choosing
  the vault only shows its setup; **Keep notes in this vault** asks. No notes to copy switches at
  once; a copy that saved and skipped nothing keeps the old provider, and one whose switch then failed
  to save reports `CopyOutcome` `not-saved` with the reason (not "Nothing could be copied"). Comb's folder card is hidden
  while the vault is in use. Read-only rows (`MemoryNoteView.readOnly`) have no Edit/Delete and
  name their folder from `Note.pageFolder` (set by `vault-notes.ts` for a user page below the
  vault's top). The picker is a roving-tabindex radio group (`radioTargetIndex` from
  `SegmentedRadioGroup`), but arrows, Home and End only move focus; Space, Enter or a click
  chooses (maintainer's decision: choosing opens the switch dialog). `SegmentedRadioGroup` itself
  still chooses on arrows.
- React Doctor's `async-await-in-loop`: the vault's background embedding and `settled` recurse
  one batch at a time instead of looping; page removals under the write lock run through
  `mapWithConcurrency` (8 at once).

## Import from other tools (slice 16, maintainer Q20/Q21/Q22)

- Domain, no I/O: `note-import-entries.ts` splits Hermes files on lines holding only `§` (its
  `ENTRY_DELIMITER` is `\n§\n`, so an inline `§` stays; a pasted `═` rule/`MEMORY (your personal
  notes) [..]` header is dropped) and any other Markdown into top-level bullets (indented lines and
  nested bullets stay in them) and paragraphs, with the nearest heading as `section`; frontmatter,
  HTML comments, rules and empty entries dropped, a fenced block one entry. `note-import-drafts.ts`:
  text = first line, cut to its first sentence or a word + `…` over 300; details = whole entry when
  shortened, then `Section: <heading>` when there is one; otherwise no details. `importedNoteKey`
  (NFKC, case, spacing, curly quotes, closing punctuation) is the duplicate compare.
- Provenance (Q22): `Note.importedFrom` (and `NoteRecord.importedFrom`, so Undo of a delete and the
  vault index's cached JSON keep it) holds the preview's `origin` ("Hermes USER.md", "Hermes
  MEMORY.md (profile work)", "OpenClaw MEMORY.md", a chosen file's name); the renderer sends it back
  as `MemoryNotesImportRequest.origin`, and the Host scrubs it to one line. Comb writes
  `x-openwaggle-imported-from`, vault agent pages `memory-imported-from`, both absent when unset;
  edits, pins, restores and provider copies keep it through spreads. `sourceSessionId` stays absent
  and `generatedBy` stays `'user'`. The notes row shows `Imported from <file> · added by you <when>`
  and `· edited by you <when>` only once `updatedAt > createdAt`. Never in the opening, search
  results or tool content; an agent correction (`save_note` with `replaces`) is a new agent note and
  does not carry it.
- `application/memory/note-import-sources.ts` finds Hermes (`HERMES_HOME` if absolute, a
  `<root>/profiles/<name>` value names its root; else `~/.hermes`, `%LOCALAPPDATA%\hermes` on
  Windows; plus `profiles/<name>/memories`, skipping `.deleted`) and `~/.openclaw/workspace`
  `MEMORY.md`/`USER.md`; files over 1 MB are refused. `note-import.ts`: preview scrubs each entry
  *before* shortening (a cut cannot split a secret), marks `alreadyThere` against every Personal
  note (`expiry: 'all'`), drops in-file repeats, and sets `refused` from `onlySecretsRefusal`
  (`note-secrets.ts`). Import saves each note on its own (`on-demand`, `generatedBy: 'user'`: the
  person ticked and could edit it, and the model has only agent/user), createdAt `now + index` to
  keep file order, skipping keys already held or imported earlier in the batch. Nothing records
  activity: imports are not agent saves.
- Channels (revision 37): `memory:import-sources` and `memory:import-preview` (read-only, admitted
  while draining) and `memory:import-notes`. A found file is previewed by path only if discovery
  finds it again, so the Host never reads a path the renderer names. **Choose a file…** is the
  window's `memory:choose-import-file`: the window reads the file and sends `{name, text}`.
- Renderer: `MemoryImportButton` → `MemoryImportDialog` (`use-memory-import.ts`), `MemoryImportReview`.
  Hidden automation rejects native dialogs, so QA covers found files, not **Choose a file…**.
  `dev:debug` sets `HOME` to `<profile>/qa-home` and drops `HERMES_HOME`, so QA copies fixture
  `.hermes`/`.openclaw` folders there; a caller's `HOME`/`HERMES_HOME` never reaches the app.
- The Memory guide names the per-repository memory it does not import, so it is in
  `foreignAgentImportFiles` (`scripts/check-repository-standards.ts`); code and memory avoid the name.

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
  result or report counts as outside; so does a `hiveWake` Run from its start). The Pi adapter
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
- Settings > Memory reads its notes and counts again each time it opens (`refetchOnMount:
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
  `restoredNote` (`domain/memory/restored-note.ts`, shared with Settings' Undo of a delete) and a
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

## Settings > Memory (slice 10)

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
- `noteSourcesOf(sessionIds)` (`application/memory/note-sources.ts`) maps each source Session ID to
  `NoteSource`: `{kind: 'session', title, chat}` or `{kind: 'deleted-session'}`; the notes page
  reads it for "From a deleted Chat".
- Renderer: `SessionDeleteDialog` (sidebar and Hive rows) and Settings > Archived items show
  `SavedNotesDeleteOption` (`features/sessions/components`) only when the Sessions saved notes;
  Archived items then swaps its native confirm for `ArchivedDeleteDialog`, one checkbox for the
  whole selection. Every single and archived delete confirmation adds
  `searchForgetsSentence` ("The agent won't find this chat/session in searches anymore.", "these
  sessions" for several, which Remove project's confirmation also says; it has no notes option, as
  a project's notes are stage 7's question). Copy is lowercase, as the dialog's own text.

## Testing note saves

- A test that saves through `save_note` pays 5 fsyncs per save (note, `index.md`, `log.md`, `activity.json`, the Session's seen notes). Pass the always-loaded limit with the longest notes (three 300-character notes fit the 400-token minimum), not dozens of saves: 20 saves timed out at 60 s on a slow CI disk, and the loop then recreated its temp folder after teardown.
