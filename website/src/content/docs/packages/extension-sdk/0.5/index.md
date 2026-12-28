---
title: "@openwaggle/extension-sdk"
description: "Types, validation helpers, themes, host syntax highlighting, and mount-context helpers for OpenWaggle extensions."
order: 2
section: "Packages"
kind: "guide"
---

`@openwaggle/extension-sdk` is the package you write OpenWaggle extension surfaces with.

Use it in extension modules that mount into containers OpenWaggle owns. It gives you the `mount(context)` types, the manifest and broker types, theme and syntax helpers, UI class names, and stylesheet helpers, without importing OpenWaggle renderer internals. The entries your extension loads at run time hold types and small plain functions only, so they add little to its bundle. Validation and test doubles live on two tooling entries.

<package-install packages="@openwaggle/extension-sdk"></package-install>

The package supports Node.js 22.19 and newer. Every export is browser-safe. You need Node.js for extension build tooling.

## Main imports

```ts
import type {
  OpenWaggleExtensionManifest,
  OpenWaggleExtensionMountContext,
  OpenWaggleFederatedModule,
} from '@openwaggle/extension-sdk'
import {
  createOpenWaggleExtensionUiStylesheet,
  defineExtensionManifest,
  OPENWAGGLE_EXTENSION_UI_CLASS_NAMES as ui,
} from '@openwaggle/extension-sdk'
```

The package has these subpaths:

| Subpath | Use it for |
|---------|------------|
| `@openwaggle/extension-sdk` | The main types and helpers, including `defineExtensionManifest` and `defineMemoryProvider`. |
| `@openwaggle/extension-sdk/context` | Mount context and shared-module helpers. |
| `@openwaggle/extension-sdk/types` | Contribution, broker call, storage, and validation result types. The manifest and broker SDK types are on the main entry. |
| `@openwaggle/extension-sdk/runtime` | Types for contributions you register while the extension runs. |
| `@openwaggle/extension-sdk/docs` | Docs discovery types. |
| `@openwaggle/extension-sdk/agent-loop` | Agent-loop and interaction types. |
| `@openwaggle/extension-sdk/json` | The `JsonValue` and `JsonPrimitive` types. |
| `@openwaggle/extension-sdk/theme` | Theme tokens and CSS-variable helpers. |
| `@openwaggle/extension-sdk/syntax` | Host syntax highlighting types and the plain-text fallback. |
| `@openwaggle/extension-sdk/ui` | UI class names and stylesheet helpers. |
| `@openwaggle/extension-sdk/constants` | Manifest and broker constants. |
| `@openwaggle/extension-sdk/validation` | Tooling. `validate*` helpers for manifests, capabilities, and themes. |
| `@openwaggle/extension-sdk/testing` | Tooling. Broker SDK factories and `runMemoryProviderContractTests` for tests and previews. |

`/validation` and `/testing` bundle the SDK's validator, about 58 KB gzipped. Import them from build scripts and tests, not from code that runs inside OpenWaggle.

## Federated module example

A visual contribution exports `mount(context)`. OpenWaggle owns the container and passes the mount context, and the extension owns the content it appends to `context.root`.

```ts
import type { OpenWaggleFederatedModule } from '@openwaggle/extension-sdk'
import {
  createOpenWaggleExtensionUiStylesheet,
  OPENWAGGLE_EXTENSION_UI_CLASS_NAMES as ui,
  openWaggleExtensionClassName,
} from '@openwaggle/extension-sdk'

const module: OpenWaggleFederatedModule = {
  async mount(context) {
    const style = document.createElement('style')
    style.textContent = createOpenWaggleExtensionUiStylesheet({
      theme: context.theme,
    })

    const panel = document.createElement('section')
    panel.className = openWaggleExtensionClassName(ui.root, ui.panel, ui.stack)

    const heading = document.createElement('h2')
    heading.className = ui.heading
    heading.textContent = context.contribution.title

    const body = document.createElement('p')
    body.className = ui.text
    body.textContent = `Mounted ${context.extension.name}`

    panel.append(heading, body)
    context.root.append(style, panel)

    return () => {
      style.remove()
      panel.remove()
    }
  },
}

export const mount = module.mount
```

## Brokered capability calls

Call OpenWaggle through `context.sdk`, the broker SDK OpenWaggle passes in the mount context. Do not import stores, IPC helpers, Electron APIs, or Pi SDK internals, and do not build a broker SDK yourself.

```ts
import type { OpenWaggleExtensionMountContext } from '@openwaggle/extension-sdk'

export async function saveSettings(context: OpenWaggleExtensionMountContext) {
  const projectPath = context.projectPaths[0]
  if (!projectPath) return

  await context.sdk.storage.packageConfig.project.set(
    { kind: 'project', projectPath },
    'github-token-source',
    'keychain',
  )
}
```

Declare matching capabilities and methods in `openwaggle.extension.json`. A call to a capability the manifest does not declare fails.

## Host syntax highlighting

Every mounted surface receives `context.sdk.surface.syntax`. Use it for source the extension shows, so the host applies the user's syntax theme, language aliases, worker scheduling, size limits, caching, and a safe plain-text fallback.

```ts
const result = await context.sdk.surface.syntax.highlight({
  source: 'export const ready = true',
  language: 'typescript',
  priority: 'visible',
})
```

You can pass `path` instead of `language` when the file name is the better signal. The result holds token lines, not HTML, so the extension keeps control of rendering and never takes host markup. Do not start a second Shiki highlighter inside the extension frame. It would bypass the host's theme, worker, and performance limits.

## Manifest typing

`defineExtensionManifest` checks a manifest against the manifest type and returns it unchanged, typed exactly as you wrote it. It checks at compile time only.

```ts
import { defineExtensionManifest } from '@openwaggle/extension-sdk'

export default defineExtensionManifest({
  manifestVersion: 1,
  id: 'example-extension',
  name: 'Example Extension',
  version: '0.1.0',
  sdk: { openwaggle: '>=0.1.0 <0.2.0' },
  sourceFiles: ['package.json', 'src/settings.ts', 'src/results.ts'],
  builtArtifacts: ['dist/settings.js', 'dist/results.js'],
  install: { source: 'prebuilt' },
  capabilities: [
    {
      id: 'openwaggle.storage',
      methods: ['get', 'set'],
      scopes: ['project'],
    },
    {
      id: 'openwaggle.resources',
      methods: ['list-resources', 'publish-resource'],
      scopes: ['session'],
    },
  ],
  contributions: {
    commands: [
      {
        id: 'example.refresh',
        title: 'Refresh extension status',
        capability: 'openwaggle.storage',
        method: 'get',
      },
    ],
    settingsSections: [
      {
        id: 'example.settings',
        title: 'Example Settings',
        runtime: 'federated-module',
        execution: 'host-renderer',
        entry: 'dist/settings.js',
        capability: 'openwaggle.storage',
        methods: ['get', 'set'],
      },
    ],
    sidePanels: [
      {
        id: 'example.results',
        title: 'Example Results',
        runtime: 'federated-module',
        execution: 'host-renderer',
        entry: 'dist/results.js',
        icon: 'flask-conical',
        capability: 'openwaggle.resources',
        methods: ['list-resources', 'publish-resource'],
      },
    ],
    sessionSummarySections: [
      {
        id: 'example.session-summary',
        title: 'Example Session Status',
        placement: 'details',
        rows: [
          { id: 'status', label: 'Status', value: 'Ready' },
          {
            id: 'open-results',
            label: 'Open results',
            action: { family: 'sidePanels', contributionId: 'example.results' },
          },
        ],
      },
    ],
  },
})
```

For a manifest you write as JSON, add `"$schema": "https://openwaggle.ai/schemas/openwaggle-extension-manifest-v1.schema.json"`. Your editor then completes field names and flags wrong types as you type. OpenWaggle ignores the key.

A side panel's optional `icon` is its Panel rail icon. Use a bundled [Lucide](https://lucide.dev/icons/) icon name in kebab-case, such as `'ticket'`, or `{ svg: 'assets/panel-icon.svg' }` for a single-colour SVG file inside the package. The path must be relative to the package root (no leading `/` or `\` and no drive letter), must not contain empty, `.` or `..` segments, must not have leading or trailing whitespace or NUL bytes, must be at most 260 characters, and must end in `.svg`. OpenWaggle uses only the icon's shape and paints it in the rail's colours. A missing or unusable icon falls back to a letter tile and an extension diagnostic. Only side panels accept `icon`, and the `ExtensionSidePanelIcon` type describes the values it takes. A side panel you register at run time follows the same rules, and its SVG file must be one a manifest side panel declares.

The optional `category` field puts a listed extension under one of the category chips in the app's **Browse** and on [openwaggle.ai/extensions](https://openwaggle.ai/extensions/): `memory`, `workflow`, `usage`, `providers`, `devops`, `preview-and-files`, `agent-setup` or `themes`. A missing or unknown value is shown as Other. [List your extension](/docs/extending/list-your-extension) says how an extension gets listed.

The npm package version and the manifest's `sdk.openwaggle` range are separate contracts. The range above targets OpenWaggle's current `0.1` host SDK, which extension discovery accepts.

## Validate a manifest

`validateExtensionManifest` runs the checks OpenWaggle runs on a manifest's contents when it loads a package. Call it from a build script or a test.

```ts
import { validateExtensionManifest } from '@openwaggle/extension-sdk/validation'

const result = validateExtensionManifest(manifest)
if (!result.success) {
  for (const issue of result.issues) console.error(`${issue.path}: ${issue.message}`)
  process.exitCode = 1
}
```

Every `validate*` helper takes an `unknown` value, never throws, and returns an `ExtensionValidationResult`:

- `{ success: true, value }`, with the value typed, when it is valid.
- `{ success: false, issues }` when it is not, with every problem found.

Each issue has a `path` and a `message`. The path is the field's dotted path, with list items by index, such as `contributions.sidePanels.0.icon`, and `(root)` for a problem with the value as a whole. OpenWaggle's extension diagnostics use the same paths. The path is empty when reading the value threw, for example from a getter or a `Proxy`.

The `/validation` entry has three helpers:

| Helper | What it checks |
|--------|----------------|
| `validateExtensionManifest` | An `openwaggle.extension.json` manifest. |
| `validateBrokerCapabilityDeclaration` | One entry of `capabilities`, and that a built-in capability lists only methods the broker supports. |
| `validateOpenWaggleExtensionTheme` | A theme object, including the exact token groups and keys. Its `value` leaves out top-level fields the theme contract doesn't declare. |

## Test with a broker SDK double

OpenWaggle builds `context.sdk` for you. To test code that takes a broker SDK, build one over a transport you control with `createExtensionBrokerSdk` from `/testing`.

```ts
import type { ExtensionBrokerTransport } from '@openwaggle/extension-sdk/testing'
import { createExtensionBrokerSdk } from '@openwaggle/extension-sdk/testing'

const calls: string[] = []
const transport: ExtensionBrokerTransport = async (input) => {
  calls.push(`${input.capability}.${input.method}`)
  return { ok: false, error: { code: 'transport-failed', message: 'Offline in tests.' } }
}

const sdk = createExtensionBrokerSdk(transport, {
  extensionId: 'example-extension',
  contributionId: 'example.settings',
})
```

The transport receives each call with the identity you passed, and its result goes back to the caller. A success result needs an `audit` entry, as the broker's does. The double checks a success value the way `context.sdk` does, so a fake value of the wrong shape comes back as an `invalid-payload` failure. `createExtensionBrokerSdkFromInvoke` takes an invoke function instead of a transport, `createExtensionMainBrokerSdkFromInvoke` builds the `trusted.main` flavour of the SDK (the one with `memory.registerProvider`), and `createNoopExtensionSurfaceSdk` from the main entry gives you a surface SDK for tests.

## Memory providers

A `trusted.main` extension can register one or more Memory providers at run time through `context.sdk.memory.registerProvider(...)` and notify OpenWaggle of external edits through `context.sdk.memory.notifyChanged(providerId?)`. All provider methods are plain async TypeScript functions; no Effect types appear in the public contract.

Use `ExtensionMainActivate` and `defineMemoryProvider` so your extension stays end-to-end typed importing only from `@openwaggle/extension-sdk`:

```ts
import {
  defineMemoryProvider,
  type ExtensionMainActivate,
} from '@openwaggle/extension-sdk'

export const activate: ExtensionMainActivate = ({ sdk }) => {
  if (!sdk.memory) return

  const unregister = sdk.memory.registerProvider(
    defineMemoryProvider({
      id: 'obsidian.vault',
      name: 'Obsidian Vault',
      storageKind: 'local',
      scopes: ['personal'],
      readOnly: true,
      async list({ scope, load, signal }) {
        // Return { notes: MemoryProviderReadNote[] }
        return { notes: [] }
      },
      async search({ scope, query, limit, signal }) {
        // Return { results: [{ note, score?, passage? }] }
        return { results: [] }
      },
      async getStatus() {
        return { state: 'ready' }
      },
    }),
  )

  return () => {
    unregister()
  }
}
```

- **Requests carry a signal.** Every request OpenWaggle makes (`list`, `search`, `save`, `delete`, `listBySourceSession`, `setLoad`) has a required `signal: AbortSignal`. It aborts when the call times out or is cancelled, so pass it to the `fetch` or file read you start and stop work early.
- **Time limits.** OpenWaggle gives `list` 3 seconds, `search` 5 seconds, `save`, `delete` and `setLoad` 10 seconds, and `getStatus` 2 seconds. A call past its limit aborts its `signal` and counts as the provider being unavailable for that operation, and the provider is skipped, with a notice in Settings > Memory, so a slow one never holds up a run. A limit does not undo a write: a `save` or `delete` that passes 10 seconds may still complete in your store, so make each write safe to repeat and check your own store before you retry.
- **Cloud providers.** `storageKind: 'cloud'` labels the provider **Cloud** in Settings, and it is used once the person turns it on. A consent step before notes or search words leave the computer (ADR 0083) is not in this release; it comes with slice 20 of the Memory work, so do not rely on OpenWaggle to ask.
- **Read-only vs read-write.** Read-only providers (`readOnly: true`) implement only `list` and `search`. Read-write providers (`readOnly?: false`) add `save` (full replace on an existing ID and removes the notes listed in `replaces` in the same write) and `delete`.
- **Optional methods with host fallbacks.** `listBySourceSession` falls back to scanning `list`; `setLoad` on a read-only provider falls back to host-side pinning so users can pin notes without modifying external files; `getStatus` defaults to `{ state: 'ready' }` until an operation fails.
- **Pinned notes.** A pinned note opens every session with its `text`. OpenWaggle takes a read-only note for a page the person wrote, whose `text` is the title, so its `details` load too, up to 4,000 characters. The details of any other pinned note load only through `search_notes`. All of it counts toward the **Always-loaded limit**.
- **Links.** A note's optional `openUrl` opens the note where you keep it. An `https:` link always works. A link of another kind, such as `obsidian://`, works when your manifest lists its scheme in [`openUrlSchemes`](/docs/extending/extension-manifest). OpenWaggle drops any other link, logs it, and shows no link on the note.
- **Static manifest metadata (optional).** Declare `contributions.memoryProviders` in `openwaggle.extension.json` (`id`, `name`, `description?`, `storageKind`, `scopes`, `readOnly?`, `settingsSectionId?`) so Settings > Memory and Browse can display provider metadata before the extension activates.

### Refuse a write with a reason

Throw `MemoryProviderRefusedError` from `save`, `delete` or `setLoad` when your provider understands the request and will not do it, such as a note the user changed a moment ago:

```ts
import { MemoryProviderRefusedError } from '@openwaggle/extension-sdk'

export async function deleteNotes(ids: readonly string[]) {
  if (await isLocked(ids)) {
    throw new MemoryProviderRefusedError('The note is locked. Unlock it in Notebook, and try again.')
  }
  // ... delete the notes
}
```

The user reads "Nothing changed: Notebook refused: The note is locked. Unlock it in Notebook, and try again." When the agent's own save or removal is refused, the agent gets the same reason, so it can tell the user or do something else. No agent tool pins a note, so a reason from `setLoad` reaches only the user. Write the reason for both of them:

- One or two plain sentences that say what is wrong and what to do about it.
- At most 300 characters. OpenWaggle cuts a longer reason, puts it on one line, removes control and invisible characters, and shows it as plain text.
- No full file paths, internals or secrets. The reason is also sent to the model. OpenWaggle removes text that looks like a key or a password, but not a path.

Refuse before you change anything, because OpenWaggle tells the user that nothing changed. When one delete names notes of several providers and only yours refuses, OpenWaggle says which notes stayed and why.

Every other error you throw counts as your provider being unavailable. The user reads a general message, such as "Notebook could not delete the notes", the agent reads that Memory is unavailable, and your error's own message goes only to OpenWaggle's log. The same happens when `list` or `search` throws a `MemoryProviderRefusedError`. An OpenWaggle version from before this error existed also treats it that way, so throwing it is safe there.

### Notify from a frame

A settings section, side panel or any other contribution that runs in the window gets `context.sdk.memory` too, with `notifyChanged` only. `registerProvider` stays in the `trusted.main` module, and the frame's type has no such method. Call it after the frame changes notes, so Settings > Memory reads its providers and notes again:

```ts
export async function mount(context: OpenWaggleExtensionMountContext) {
  // ... delete or edit notes through context.sdk.sqlite, then:
  await context.sdk.memory.notifyChanged('notebook')
}
```

The call goes through OpenWaggle's broker and resolves once the Host accepts it. It needs no `capabilities` entry: an extension whose manifest declares `contributions.memoryProviders` may call it, and any other extension gets an `ExtensionCapabilityError` with the code `undeclared-capability`. It reaches only your own providers, so there is no way to name another extension's. Without `providerId` it notifies all of them, and a provider that is not running yet is skipped. In the `trusted.main` module, `notifyChanged` is the plain synchronous call it was. A burst of calls reaches Settings > Memory as one refresh. A session that is already open does not follow: it sees the new notes at its next run or its next `search_notes`, and the notes loaded at its start stay as they were.

### Test a Memory provider against the contract

`@openwaggle/extension-sdk/testing` exports `runMemoryProviderContractTests`, which works with Vitest (`{ describe, it }`), `bun:test` (`{ describe, test }`), and `node:test` (`{ describe, it }`) with no test-framework coupling:

```ts
import { describe, it } from 'vitest'
import { runMemoryProviderContractTests } from '@openwaggle/extension-sdk/testing'
import { createMyMemoryProvider } from './provider'

runMemoryProviderContractTests({
  name: 'MyMemoryProvider',
  runner: { describe, it },
  createProvider: () => createMyMemoryProvider(),
})
```

The suite checks save, list, full replace by ID, `replaces` in the same write, delete removal from both `list` and `search`, `sourceSessionId` persistence and lookup, Personal/Project scope isolation, non-ASCII/multilingual round-trip and search, and read-only metadata/`list`/`search`/optional `setLoad`/`getStatus`.

If your provider refuses writes, add each refusal to `refusedWrites`. The suite then checks that the write rejects with `MemoryProviderRefusedError`, that the reason, without control and invisible characters, is not empty and at most 300 characters, and that no note changed:

```ts
runMemoryProviderContractTests({
  name: 'MyMemoryProvider',
  runner: { describe, it },
  createProvider: () => createMyMemoryProvider({ lockedIds: ['locked-note'] }),
  refusedWrites: [
    {
      name: 'to delete a locked note',
      attempt: async (provider, { scope, signal }) => {
        if (provider.readOnly) throw new Error('This provider takes writes')
        return provider.delete({ scope, ids: ['locked-note'], signal })
      },
    },
  ],
})
```

An optional `arrange` puts your store in the state the write is refused in.

## Host-managed SQLite and local embeddings

Extensions that need local indexes that survive a restart or semantic search can opt into Host-managed capabilities instead of shipping native SQLite addons or duplicate embedding models.

### `openwaggle.sqlite`

`context.sdk.sqlite`, `context.sdk.embeddings` and, in a `trusted.main` module, `context.sdk.memory` are typed optional because your extension can run on an OpenWaggle older than the SDK you built against, which lacks them. Check for them, or declare the capability and handle the `ExtensionCapabilityError` an older Host answers with.

Declare `openwaggle.sqlite` with the methods you call (`open`, `query`, `get`, `run`, `transaction`, `migrate`, `close`) in `capabilities`, then open an extension-scoped database through `context.sdk.sqlite`:

```ts
interface IndexedNoteRow {
  readonly id: string
  readonly text: string
}

const db = await context.sdk.sqlite?.open('vault-index')
if (db) {
  await db.migrate([
    { version: 1, name: 'init', sql: 'CREATE TABLE notes (id TEXT PRIMARY KEY, text TEXT NOT NULL)' },
  ])
  await db.run('INSERT OR REPLACE INTO notes (id, text) VALUES (?, ?)', ['n1', 'Hello'])
  const rows = await db.query<IndexedNoteRow>('SELECT id, text FROM notes')
  const first = await db.get<IndexedNoteRow>('SELECT id, text FROM notes WHERE id = ?', ['n1'])
  await db.close()
}
```

Each database is one file the Host places under `extension-data/<extension id>/<name>.sqlite` in OpenWaggle's user data folder. A project-scoped package gets its own folder inside it, so a global and a project install of the same id never share a file. The files and folders are owner-only (`0600` and `0700`). Names are lowercased for the file, so `Index` and `index` are one database. A name is at most 64 characters of letters, digits, dots, underscores and dashes, starting with a letter or digit, and its part before the first dot is not a name Windows reserves for a device (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9`, in any case): `open` rejects `con` and `aux.v2` with an `invalid-payload` error, whichever system you run on, so a package opens everywhere.

- **Opening.** The database runs in WAL mode with foreign keys on and a 5 second busy timeout. Every `open` returns a handle of its own, even for a name you already hold, and all handles of one name share one connection. An extension may keep 16 databases open at once, counted by name, not by handle.
- **Statements.** `query`, `get` and `run` take one statement with positional or named parameters. `boolean` binds as `1` or `0`, a `Uint8Array` binds as a blob and comes back as a `Uint8Array`, and an integer past 2^53 comes back as a decimal string. `ATTACH`, `DETACH`, `VACUUM INTO` and the `temp_store_directory` pragma are refused, because a database is never given a path. A `BEGIN` left open by a call is rolled back when the call ends, so use `transaction`.
- **`transaction`.** Every statement runs or none does.
- **`migrate`.** OpenWaggle applies the migrations above the database's `PRAGMA user_version` in ascending order, each in its own transaction together with the version bump. A migration that fails stops the run and keeps the versions before it. Versions must be unique.
- **Closing.** `close()` ends only the handle you call it on. Any call on that handle afterwards fails with a clear `ExtensionCapabilityError`, while your other handles on the same database keep working. So a settings section can open the database, use it and close it when it unmounts, with no effect on the `trusted.main` module. Declare `close` in the capability and in the contribution's `methods` to call it. The connection itself closes when its last handle does.
- **Audit log.** OpenWaggle logs every capability call. A successful `query` or `get`, and a successful `embed`, log at debug level, since an index runs them in thousands; every other call, and any refused one, logs at info.
- **Lifetime.** OpenWaggle closes all of an extension's databases when the extension is disabled, removed or updated, or when a project turns it off, whatever handles are still open. Open them again from `activate`.
- **Switching projects.** A project switch reactivates the global extensions, and the databases a settings section, side panel or other frame holds close with the old project. The next call on such a handle fails with an `ExtensionCapabilityError` whose message says the handle is unknown or closed: `open` the database again by name and retry the call, which did not run. A frame that keeps a handle across projects should do this once per failure. The SDK does not reopen for you, because it cannot tell that failure apart from another without a code of its own; this may change in a later release.

### `openwaggle.embeddings`

Declare `openwaggle.embeddings` with `info` and/or `embed` in `capabilities`, then call `context.sdk.embeddings`. Both methods return a discriminated union so extensions fall back cleanly to lexical search when the local embedding model is not ready:

```ts
const info = await context.sdk.embeddings?.info()
if (info?.available) {
  const embedded = await context.sdk.embeddings?.embed({
    texts: ['search query'],
    purpose: 'query',
  })
  if (embedded?.available) {
    // embedded.vectors: readonly (readonly number[])[]
  }
}
```

The model is the one OpenWaggle uses for session search (multilingual-e5-small, 384 dimensions), so there is one download and one model process for both. It is fetched on first use. While it is not on disk, both calls answer at once with `{ available: false, state: 'missing' | 'downloading' | 'offline' | 'failed', message?: string }` and never wait for the download. Reading the state can start that download, as session search does.

One `embed` call takes at most 64 texts of at most 8,192 characters each. A longer list or text is rejected with an `invalid-payload` error, so split documents into passages and batch them. An empty `texts` list answers with `vectors: []` at once and does not run the model. Use `purpose: 'query'` for the text a person searches with and `'passage'` for the text you index. Broker rejections (such as an undeclared capability or invalid payload) throw `ExtensionCapabilityError`.

## Session resources

Extensions can publish session Sources and Outputs through the broker SDK. The calling contribution and the package manifest must declare `openwaggle.resources`, `list-resources` or `publish-resource` or both, and `session` scope.

```ts
import type { OpenWaggleExtensionMountContext } from '@openwaggle/extension-sdk'

export async function publishPreview(context: OpenWaggleExtensionMountContext) {
  const projectPath = context.projectPaths[0]
  if (!context.sessionId || !projectPath) return
  const scope = { kind: 'session' as const, projectPath, sessionId: context.sessionId }

  const published = await context.sdk.openWaggle.resources.publish(scope, {
    key: 'preview-site',
    title: 'Preview site',
    kind: 'link',
    role: 'output',
    locator: 'https://preview.example.com',
  })
  if (!published.ok) return published

  return context.sdk.openWaggle.resources.list(scope)
}
```

`publish` accepts only credential-free HTTPS `image` or `link` locators with a `source` or `output` role. Reuse a stable `key`. Publishing the same key, kind, role, and normalized locator again from one contribution changes nothing. Build the scope from the mounted `context.sessionId` and project path, not from input the extension controls. The broker checks both values, so a caller cannot reach another open or archived session by changing the scope.

`list` returns an operation result. On success, `value.resources` holds display-safe metadata: the host resource id, title, kind, MIME type, availability, and Source and Output flags. Original locators, managed paths, occurrence history, and canonical keys stay private to the host. A Session Summary row may use a returned resource id to open the same resource browser or image gallery as first-party resources.

## Theme contract

`context.theme` carries the host's Appearance across the SDK boundary. Every role in the contract resolves to a real host CSS variable when the extension runs inside OpenWaggle, so extension UI matches the host without a second token system.

The contract covers:

- **Colour.** 23 semantic roles under `color`, including `dangerText` and `infoText` for small text plus `review`, `plan`, `progress`, and `neutral`.
- **Typography.** `sansFamily`, `monoFamily`, and `typeScale` entries `xs`, `sm`, `base`, `lg`, `xl`, and `twoXl`. Each type-scale entry has `fontSize` and `lineHeight`.
- **Spacing.** The Tailwind spacing unit at `spacing.unit`. Use it through `calc(var(--ow-spacing) * N)`.
- **Radius.** `xs`, `sm`, `md`, `lg`, `xl`, `twoXl`, `threeXl`, and `fourXl`.
- **Shadow.** `twoXs`, `xs`, `sm`, `md`, `lg`, `xl`, and `twoXl`.
- **Focus.** `ring` and `shadow`, with `transparent` and `none` fallbacks.

The type, spacing, radius, and shadow fallbacks match Tailwind 4.3.3. The contract has no `controlSize` or `elevation` group. Express control sizes as spacing multiples and use the standard shadow scale.

Hosted extensions receive the resolved Appearance in their mount context. Read that object rather than resolving the host's private `--color-*` variables from inside the isolated frame:

```ts
export function mount(context: OpenWaggleExtensionMountContext) {
  const { theme } = context
  // Use theme.color, theme.typography, theme.spacing, theme.radius, and theme.shadow.
}
```

Outside OpenWaggle, `createOpenWaggleExtensionTheme()` gives you the published fallback tokens for tooling and standalone previews.

## Boundary rules

Extension modules that use `@openwaggle/extension-sdk` must stay inside its public surface:

- Do not import OpenWaggle renderer feature files, Zustand stores, Electron IPC helpers, main-process services, or Pi SDK internals.
- Do not deep-import from `@openwaggle/extension-sdk/src`, `dist`, or `dist-cjs`. The schemas behind the types are private.
- Use `context.theme` and the SDK UI helpers instead of importing OpenWaggle app CSS or Tailwind internals.
- Use `context.sdk.surface.syntax` instead of bundling a separate syntax highlighter or shipping pre-highlighted HTML.
- Keep `/validation` and `/testing` out of the modules OpenWaggle loads.

For the full extension package lifecycle and manifest model, see [OpenWaggle Extensions](/docs/extending/openwaggle-extensions).

## Reference and support

- [Complete API reference](./api-reference)
- [Manifest JSON Schema](https://openwaggle.ai/schemas/openwaggle-extension-manifest-v1.schema.json)
- [npm package](https://www.npmjs.com/package/@openwaggle/extension-sdk)
- [Package changelog](https://github.com/OpenWaggle/OpenWaggle/blob/main/packages/extension-sdk/CHANGELOG.md)
- [Report an issue](https://github.com/OpenWaggle/OpenWaggle/issues/new)

## Troubleshooting

**A capability call fails with an undeclared error.** Check that `openwaggle.extension.json` declares the capability, method, and scope. The broker rejects any privilege the manifest does not declare.

**An import from `src` or `dist` fails.** Import only the subpaths listed under main imports. Build folders and source paths are private.

**Styles do not match the host.** Use `context.theme`, `createOpenWaggleExtensionUiStylesheet`, and the exported UI class names instead of copying OpenWaggle renderer CSS.

**The extension bundle includes Effect.** A module OpenWaggle loads imports `/validation` or `/testing`. Move that import to a build script or a test.

## Upgrading from 0.4

Version 0.5 adds:

- `MemoryProviderRefusedError`, which a Memory provider throws to refuse a write with a reason the user and the agent read. See [Refuse a write with a reason](#refuse-a-write-with-a-reason).
- `refusedWrites` in the options of `runMemoryProviderContractTests`, and its type `MemoryProviderRefusedWriteCase`, to test those refusals.

Code and manifests written for 0.4 keep working without changes. A provider that throws any other error still gets the general message.
