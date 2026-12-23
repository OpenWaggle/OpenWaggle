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
    `openUrl` and has no `setLoad`, so pinning one of its notes uses OpenWaggle's host pins. Two
    links are `https:` pages; the Team note's is an `obsidian://open?vault=Handbook&file=…` link,
    which the manifest declares in `openUrlSchemes`, so opening it asks once whether Memory
    Notebook may open `obsidian:` links (Q53).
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
automation refuses. Install through the preload API from the DevTools endpoint instead (see
below).

## Hidden QA with the live providers

`bun run dev:debug` always sets `OPENWAGGLE_AUTOMATION=1`, and under it OpenWaggle runs no
`trusted.main` module (`activateTrustedMainExtension` in
`src/main/extensions/trusted-main-activation.ts` throws `TrustedMainAutomationDisabledError`
before it loads the module). The one exception is `OPENWAGGLE_AUTOMATION_TRUSTED_MAIN` (ADR 0102):
a folder install from a folder it lists runs, in a development build only.

1. Build the fixture into a folder:

   ```bash
   bun run extension:qa:install openwaggle-memory-notebook --out "$TMPDIR/memory-notebook"
   ```

2. Start the hidden app with the folder listed. `OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1`
   keeps OpenWaggle's own Pi extension tools, which automation otherwise hides from the model:

   ```bash
   OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1 \
   OPENWAGGLE_AUTOMATION_TRUSTED_MAIN="$TMPDIR/memory-notebook" \
     nohup bun run dev:debug > "$TMPDIR/qa-app.log" 2>&1 &
   ```

3. Install it from the DevTools endpoint the launcher printed:

   ```js
   await window.api.installExtension({
     source: '/absolute/path/to/memory-notebook',
     scope: { kind: 'global' },
   })
   ```

The app's log then has a warning, `Hidden QA runs a trusted main extension from a listed folder`,
naming `openwaggle-memory-notebook` and the folder, and the main module registers Notebook and
Handbook, as in a headed app.

Limits:

- Only a folder install from a listed folder runs. The listed folder, the folder the install
  record names and the folder the package runs from are compared by real path, so a symlink to the
  folder works. A relative path or a folder that does not exist is ignored with a warning.
- A packaged app ignores the variable.
- Without the variable, hidden QA can check the install, the package card, the manifest's two
  providers (shown as not running) and the settings section, which opens the database through
  `sdk.sqlite` from the window (`0 notes in the notebook.`, and Reset notebook works). Saving to and
  searching the notebook or the handbook need the variable.

The live providers are also covered by the integration tests
(`src/main/adapters/extensions/__tests__/memory-notebook-fixture.integration.test.ts`, which runs
`runMemoryProviderContractTests` against both, and
`src/main/adapters/pi/__tests__/memory-notebook-fixture.integration.test.ts`, which runs
`save_note` and `search_notes` in a Pi Chat Run).
