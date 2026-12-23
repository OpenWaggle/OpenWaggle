---
status: accepted
---

# Waggle settings live in one waggle.json per scope

Sequential **pairs** were kept in `waggle-presets.json` and Parallel Waggle's **Lineups** and defaults in a
second file, `parallel-waggle.json`, both under Pi's `.pi` folders. `waggle-presets.json` has shipped, and
`parallel-waggle.json` is on `main` and may ship in a beta (beta.58, release PR #674) before this decision does.
Parallel Waggle v1.1 adds a **default lineup**
(a user one and an optional project one) and callers that read Waggle settings without the window. We keep all
Waggle settings in one `waggle.json` per scope, and read and write it by ADR 0051's rule for MCP files, so
OpenWaggle stays the GUI for the Pi ecosystem without touching files that belong to Pi's side.

```json
{
  "sequential": { "presets": [], "hiddenBuiltInPresetIds": [] },
  "parallel": { "lineups": [], "defaults": {}, "defaultLineup": "<lineup id>" }
}
```

## Where it is read

The rule is the same on both sides: each side reads both folders of a scope and writes its own. For an id that both
folders of a scope hold, the entry with the greater `updatedAt` wins, whichever file it is in, and a tie goes to the
reading side's own file. A pair saved in the app shows in `pi`, and a pair saved in `pi` shows in the app, including an
edit of a pair that first lived in the other side's file (an app edit of a `.pi` or legacy pair, a `pi` edit of an app
pair): both sides stamp `updatedAt` when they save, so the edit is the newer entry. Before this decision the app and
`pi` shared `waggle-presets.json`, so this keeps that sharing without the `pi` CLI writing an `.openwaggle` file. An
"own file wins" rule would have made an edit reach the other side only when it was made in the file that side reads
last.

The app reads four files, lowest priority first: `~/.pi/agent/waggle.json`, `~/.openwaggle/waggle.json`,
`<project>/.pi/waggle.json`, `<project>/.openwaggle/waggle.json`. For the same pair or Lineup the project beats the
global file. Inside one scope the newer entry (greater `updatedAt`) beats the other, and a tie goes to `.openwaggle`.
Lineups follow the same rule. `parallel-waggle.json` (`~/.pi/agent/` and `<project>/.pi/`: Lineups and, in the user's file, the **Running and fusing**
defaults, as top-level keys) may already be on someone's disk, so it is still read, below every `waggle.json` of its
scope, for Lineups and for those defaults, and is never written. A project's file never sets defaults, and the file never
had a default lineup. Like a legacy presets file, a Lineup in it can be deleted: the record in the scope's
`.openwaggle/waggle.json` hides it (see below). There is no migration; the first Lineup or default the app saves goes to
`.openwaggle/waggle.json`, which wins unless the legacy file holds a newer entry of the id.

`@openwaggle/pi-waggle` inside the `pi` CLI reads the `sequential` section of the same files. A project pair still
beats a user pair. Inside a scope both sides take the entry with the greater `updatedAt`, and a tie goes to the
reading side's own file: `.pi` in `pi` and `.openwaggle` in the app. Both apply it through
`piWaggleScopeLayers` (with `own: 'pi' | 'openwaggle'`) and `piWaggleNewerWins`, which drop the losing entry from its
list, so the layers can be combined in either order. The removal records below are applied first.
The hidden built-in ids of the `sequential` section of every file hide in both. It never reads the `parallel` section.

The shipped `waggle-presets.json` (user and project) is still read, so no one's pairs disappear, under one rule that
the app and `@openwaggle/pi-waggle` apply the same way (`piWaggleScopeData` in `pi-waggle`'s `preset-storage.ts`): a
folder's legacy file is read only while that folder's `waggle.json` has no `sequential` section. With a section, the
section alone holds that folder's pairs and hidden built-in ids, and the legacy file is no longer read. The legacy file
is never written or deleted. Without this rule `pi`'s Delete and Restore would silently do nothing for what only the
legacy file holds: the legacy file would still be read below the section, so the entry would come back, and `pi` no
longer writes that file.
A legacy file whose top level is not a JSON object (a list, a string) holds no pairs and a warning names it, as it did
before this decision; it does not fail the read or the migrating write. A file that is not JSON still fails the write.

The page-wide Parallel defaults come from the user-level files only (`.openwaggle`, then `.pi`, then the legacy `parallel-waggle.json`); a project file never sets them. The default
lineup is read from all four: a project's (either folder) beats the user's inside that project, and an id that
names no visible Lineup resolves to none, with no fall-back to the user's.

## Where it is written

- The app writes only `.openwaggle/waggle.json` (user or project). It never writes a `.pi` file or a legacy file.
- `@openwaggle/pi-waggle` inside the `pi` CLI writes `.pi/waggle.json`, the `sequential` section only. It never writes
  an `.openwaggle` file (it reads them, see above). It
  keeps every other key as it found it and never touches `parallel`. Its first write to a `.pi/waggle.json` with no
  `sequential` section (save, delete, hide or restore) starts from the legacy file beside it: it copies the legacy
  presets and hidden built-in ids into the new section, applies the change, and writes. From then on Delete and Restore
  act on the section. A legacy file that cannot be read fails that write, so nothing is left behind unread. The scope's
  user file and project file migrate separately, each on its own first write.
- A write goes through a temporary file and a rename. When a `waggle.json` is a symbolic link (a dotfiles repository,
  say), the rename replaces its real file and leaves the link, and the file keeps its mode. A link that points at nothing yet is
  followed to the path it names (resolved from the link's folder), so the write creates that file and the link stays; a
  chain of links that loops is refused. A `waggle.json` a write creates has mode 0600, as the Lineups
  file had; an existing file keeps its mode. A write queues by the real file it lands on, so two links to one file
  never interleave, and when the system refuses the rename (EXDEV, EPERM or EBUSY: another volume, a file held open)
  the file is written in place instead and the temporary file is removed.
- A write is refused, and the file left as it is, when the file is not a JSON object or when `sequential` or `parallel`
  is present and not an object (`pi-waggle` for `sequential`, the app for `parallel`, and for the section a removal
  record goes in).
- The published JSON Schema (`waggle.schema.json`) accepts keys it does not name, at the top level and in both
  sections, because every writer keeps them: a newer release's keys and a hand-added `$comment` stay valid.
- Each writer keeps keys it does not know, so a newer or older release does not lose the other's data.

Because each file has one writer, no lock is needed between Pi and OpenWaggle.

## Removing what only a Pi or legacy file holds

The app never writes those files, so Delete cannot remove a pair or Lineup they hold. Before this decision Delete
worked on every pair the app showed, and we keep that. The `.openwaggle/waggle.json` of the same scope records the
removal in `sequential.removed` (pairs) or `parallel.removedLineups` (Lineups). A record is `{ "id", "fingerprint" }`,
where the fingerprint is the `updatedAt` the removed entry had (both a pair and a Lineup carry one, so no hash is
needed). A record hides the entry of that id in the lower files of that scope (the legacy file or the `sequential`
section of `.pi/waggle.json` for pairs, `parallel-waggle.json` and `.pi/waggle.json` for Lineups, where Pi's file
replaces the legacy one of the same id before the record is looked at) only while that entry still has the recorded
`updatedAt`. Pi ids are name slugs, so a pair created later in `pi` under the same name has the same id: it has a new
`updatedAt` and shows, and an unchanged entry, including one `pi-waggle` only copied from the legacy file, stays
hidden. Delete acts in the scope where the entry lives. The page and the composer always send the selected project and
list the user's entries with the project's, so with a project selected a delete first looks at the project's files: if
they list the id, the delete is there (the removal, or the record, is in the project's `.openwaggle/waggle.json`); if
only the user's files hold it, the delete acts in the user scope and records in `~/.openwaggle/waggle.json`. A project
delete hides only inside that project, and a user delete hides the user's entry everywhere the user's files apply.
When both scopes hold the id, the project's copy is the one shown and the one deleted, and the user's shows through.
Saving is unchanged from before this decision: a new or edited pair or Lineup goes to the selected project's
`.openwaggle/waggle.json`, or the user's when no project is selected, so editing a user entry with a project selected
saves a project copy of it. A file never hides its own entries, so saving the id again shows it, and the app records a
removal
only when a lower file holds the id, so deleting its own pair leaves no trace. A record whose entry is gone stays until
that id is deleted again, which replaces it.

`pi` reads the `sequential.removed` list the same way (it never reads `parallel.removedLineups`: Lineups are the
app's alone). In `pi` the lower files are its own: the `sequential` section of `.pi/waggle.json`, or the legacy file
while that has no section. A record in the `.openwaggle/waggle.json` of the scope hides an entry of those files that still
has the recorded `updatedAt`, so a pair deleted in the app disappears in `/waggle`, unless `pi` saved a newer version of
that id since: its own newer entry shows, in `pi` and in the app. `pi` never writes the app's file, so it cannot undo a
removal or delete what only the app's file holds: Delete and Restore in `/waggle` reach the `.pi` file only, and `pi` says
so when the pair or built-in preset still shows because the app's file holds it. The alternative, writing the `.pi` file
from the app, was rejected for the reasons above.

## Bundle impact

- The main bundle's budgets change against origin/main (efa5a68a8), each by whole quanta: `main.startup.host-node.bytes` from 9,633,792 to 9,699,328 (+1 × 65,536) for the settings layer on the Host's startup graph: the legacy, Pi and OpenWaggle files per scope, the removal records and the shared write queue. It measures 9,639,083 bytes (`OPENWAGGLE_DEV_SLUG=perf-budgets bun run build`, `out/main/host-main.js`), 5,291 over the old budget and 60,245 under the new one. It was 9,634,505, 713 over, before the first review fixes added the legacy migration rule, the removal fingerprints and the delete scope (9,636,269 after them), and the second round added the legacy `parallel-waggle.json` read, the removal records shared with `pi-waggle`, the dangling-link and mode handling of the write and the legacy-shape warning: 1,860 bytes more, and the third round added the newer-entry-wins rule, the once-per-file warning and the in-place write fallback: 954 bytes more. Each was re-measured and not trimmed. The helpers the two repositories shared are already one (`readOrFallback`, `withRemoved`, `waggleFilesOf`), and loading the layer lazily saves nothing in a one-file bundle, so the raise is the cost of the feature. Trimming names, messages, the write queue's cleanup or the default Lineup check to fit the old figure was tried and rejected: it traded correctness and readability for 713 bytes. No other budget changes (`scripts/__tests__/adr-0089-facts.unit.test.ts`, `ADRS_AFTER_CHANGES_AFTER_FINAL`).

## Version skew

Sharing both ways needs the `@openwaggle/pi-waggle` release that ships this change (0.3). The `pi-waggle` 0.2.x
releases do not read `.openwaggle/waggle.json`, so they never show an app pair, and they save to the legacy
`waggle-presets.json`. After 0.3 has migrated a folder (its first save there copies the legacy file into the
`sequential` section of `.pi/waggle.json`), the app and 0.3 read the section alone, so a later 0.2.x save to the legacy
file is ignored. The user docs, the configuration and data-location references and the package docs say so.

## Considered Options

- Keep two files, `waggle-presets.json` and `parallel-waggle.json`. Rejected: the default lineup would be a third
  concept, and Pi users would see two Waggle files for one feature.
- Name the file `waggle-modes.json`. Rejected: "mode" already means access modes, Plan mode and the two Waggle
  modes.
- Write wherever the entry came from, as MCP edits do. Rejected: a Parallel Waggle setting is OpenWaggle's, and a
  `.pi` file is read by the `pi` CLI that does not know the `parallel` section.
