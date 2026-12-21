# Memory Notebook Extension

Development-only fixture that proves the Memory provider contract of ADR 0097 end to end, using
only the public `@openwaggle/extension-sdk`.

- `main/activate.ts` is the `trusted.main` module (`ExtensionMainActivate`). It registers two
  providers with `defineMemoryProvider`:
  - `notebook`, read-write, Personal and Project notes. It keeps them in a Host-managed SQLite
    database (`sdk.sqlite.open('notes')` and `migrate`: a notes table with an FTS5 index), and
    implements save, list, search, delete, `listBySourceSession`, `setLoad` and `getStatus`.
    Search is FTS5. When `sdk.embeddings.info()` reports the local model ready, the matches are
    re-ranked by embedding similarity; otherwise the lexical order stands.
  - `handbook`, read-only, Personal notes only. It serves three seeded notes with `folder` and
    `openUrl` and has no `setLoad`, so pinning one of its notes uses OpenWaggle's host pins.
- `settings/notebook-settings.ts` is the notebook's settings section (`notebook.settings`, the
  provider's `settingsSectionId`). It shows the note count and has a **Reset notebook** button.
- `shared/notebook-database.ts` holds the schema both of them open, and the provider ID Reset notebook notifies.

The settings section runs in the window. Its `sdk.memory` has `notifyChanged` and no
`registerProvider`, so Reset notebook deletes the notes through `sdk.sqlite` and then calls
`sdk.memory.notifyChanged('notebook')` itself. The call is brokered to OpenWaggle, which allows it
because the manifest declares `contributions.memoryProviders` (no `capabilities` entry needed). A
file watcher in the main module would call the same method for edits made outside OpenWaggle.

Both modules open the `notes` database by name. Each `open` returns its own handle, so the settings
section closes its handle when it unmounts and the main module's provider keeps working.

## Build

The sources are TypeScript and import values from the SDK, so the install bundles each entry into
one self-contained module, as an author's build would: `dist/main.mjs` and `dist/settings.js`
(`scripts/extension-qa-fixtures.ts`). OpenWaggle runs a `trusted.main` module from a staged copy of
the package that has no `node_modules`. The repository keeps no built JavaScript.

Build it into a folder of its own:

```bash
bun run extension:qa:install openwaggle-memory-notebook --out "$TMPDIR/memory-notebook"
```

## Install it as a folder

In a normal (headed) app, use either:

- **Settings > Extensions > Install > Folder…**, and pick the folder.
- `openwaggle extensions install "$TMPDIR/memory-notebook"`.

Install it for every project, as both do by default: Settings > Memory lists the providers a
manifest declares only for global extensions.

A folder install runs from the folder, so build again and click **Refresh** after an edit. Then
open **Settings > Memory**, turn on Notebook and Handbook, and choose Notebook as where new notes
are saved.

In a hidden QA app (`bun run dev:debug`), the Folder… button opens a native dialog, which
automation refuses. Install through the preload API from the DevTools endpoint instead:

```js
await window.api.installExtension({
  source: '/absolute/path/to/memory-notebook',
  scope: { kind: 'global' },
})
```

## What hidden QA can and cannot check

`bun run dev:debug` always sets `OPENWAGGLE_AUTOMATION=1`, and under it OpenWaggle never runs a
`trusted.main` module (`activateTrustedMainExtension` in
`src/main/extensions/trusted-main-activation.ts` throws `TrustedMainAutomationDisabledError`
before it loads the module). No setting or variable turns that off:
`OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1` only keeps OpenWaggle's own Pi extension
factories (the `hive` tool and the like), and it does not apply to extension packages. So in a
hidden app:

- The install, the package card and the manifest's two providers (as Settings > Memory lists them
  from `contributions.memoryProviders`) can be checked. The providers show as not running.
- The settings section can be checked: it opens the database through `sdk.sqlite` from the window,
  so it shows `0 notes in the notebook.` and Reset notebook works.
- Saving to and searching the notebook or the handbook cannot be checked, because neither provider
  registers.

The live providers are covered by the integration tests
(`src/main/adapters/extensions/__tests__/memory-notebook-fixture.integration.test.ts`, which runs
`runMemoryProviderContractTests` against both, and
`src/main/adapters/pi/__tests__/memory-notebook-fixture.integration.test.ts`, which runs
`save_note` and `search_notes` in a Pi Chat Run).

To check them in the real app, use the visible debug app, `bun run dev:debug:headed`. It does not
set `OPENWAGGLE_AUTOMATION`, so the main module runs, and DevTools answers on port 9222. Agents
must not start it unless the maintainer approves that exact run. Point `OPENWAGGLE_USER_DATA_DIR`,
`HOME` and `PI_CODING_AGENT_DIR` at scratch folders first, as the `electron-qa` skill says, so the
run stays off the real profile. Then install the built folder as above.
