---
status: accepted
---

# Memory providers register through the Extension SDK and run together

Date: 2026-12-21

ADR 0083 established that OpenWaggle owns Memory behaviour while a Memory provider is only storage, and initially assumed one active provider at a time: installing an external provider would replace Comb. That model breaks down for the most common real setup: a person wants OpenWaggle's built-in Comb store for short, agent-saved facts while also reading and searching an existing knowledge base such as an Obsidian vault, a Notion workspace, or a team handbook. Replacing Comb with a read-only vault would leave the agent with nowhere to save new notes; forcing every vault extension to become writable would risk corrupting hand-edited Markdown files.

At the same time, writing a local Memory provider such as an Obsidian vault indexer requires durable local caching (for example SQLite FTS5) and optionally local semantic vectors. Asking each extension package to compile native SQLite bindings against Electron's ABI or download its own hundreds-of-megabytes embedding model makes third-party Memory providers fragile to install and expensive on disk.

This ADR records decisions Q37, Q38, and Q47–Q51 from issue #622 and supersedes ADR 0083's "one provider is active at a time" rule for reading and searching.

## Decision

- **Multiple providers run together, with one write destination (Q37).** Comb stays available alongside any number of enabled extension Memory providers. OpenWaggle reads always-loaded notes and runs `search_notes` across every active provider for the Session's scope, merging and attributing results in OpenWaggle's own layer. New agent saves through `save_note` go to a single chosen write destination — Comb by default, or any active read-write provider the user selects in Settings > Memory. Read-only providers never become the write destination.
- **Provider-owned note IDs and read-only notes (Q38).** Every active provider is identified by its built-in ID (`comb`) or `(extensionId, providerId)`. A provider chooses arbitrary non-empty string IDs (`id: string`) for its notes (for example a vault-relative file path or database primary key) rather than having to adopt Comb's `n_...` format. A provider may declare `readOnly: true` at the provider level, and a read-write provider may still mark individual notes `readOnly: true` (for example synced or external entries).
- **Dynamic runtime registration in `trusted.main` (Q47).** Memory providers register at run time from an extension's `trusted.main` module through `context.sdk.memory.registerProvider(definition)`, which returns an unsubscribe function `() => void` and is automatically cleaned up when the extension stops or reloads. An extension calls `context.sdk.memory.notifyChanged(providerId?)` when external changes (such as a file watcher event) alter its notes so active UI views and open Sessions can refresh.
- **Optional static manifest metadata (Q48).** An extension may optionally declare static provider entries under `contributions.memoryProviders` in `openwaggle.extension.json` (`id`, `name`, `description?`, `storageKind: 'local' | 'cloud'`, `scopes: readonly ('personal' | 'project')[]`, `readOnly?`, `settingsSectionId?`). Static declarations let OpenWaggle display provider cards, scope badges, and setup links in Settings > Memory and Browse before the extension finishes activating, while the runtime registration supplies the live implementation.
- **Progressive, plain-async TypeScript contract with host fallbacks (Q49).** Public SDK types expose plain `Promise`-returning methods and never surface Effect types. `@openwaggle/extension-sdk` exports `defineMemoryProvider`, `ExtensionMainRuntimeContext`, and `ExtensionMainActivate` so extension authors get end-to-end type safety importing only from `@openwaggle/extension-sdk`:
  - Read-only providers (`readOnly: true`) implement only `list` and `search`.
  - Read-write providers (`readOnly?: false`) add `save` (full replace on an existing ID plus atomic removal of `replaces`) and `delete`.
  - Read notes (`MemoryProviderReadNote`) require only `id` and `text`; `details`, `load`, `expiresAt`, `sourceSessionId`, `importedFrom`, `createdAt`, `updatedAt`, `generatedBy`, `confirmedByUserAt`, `readOnly`, `folder`, and `openUrl` are all optional. Search results (`MemoryProviderSearchResult`) carry `{ note, score?, passage? }` so long documents can return a focused excerpt.
  - `listBySourceSession`, `setLoad`, and `getStatus` are optional with host fallbacks:
    - When `listBySourceSession` is omitted, OpenWaggle scans `list` across active scopes and filters by `sourceSessionId`.
    - When `setLoad` is omitted on a read-only provider, OpenWaggle stores pins host-side keyed by provider, scope, and note ID, so users can pin a read-only note to always-loaded without mutating the underlying file or external service.
    - When `getStatus` is omitted, OpenWaggle treats the provider as `{ state: 'ready' }` until an operation fails.
- **Per-provider timeouts with cancellation.** OpenWaggle passes an `AbortSignal` on provider calls and enforces default timeouts of **5 seconds for `search`** and **3 seconds for `list`**. A slow, unavailable, or throwing provider is skipped for that operation and surfaced as a diagnostic/status notice; it never blocks a Run or delays other active providers past the timeout.
- **Opt-in Host-managed `openwaggle.sqlite` and `openwaggle.embeddings` capabilities (Q50).** Extensions that want local persistence, FTS5 indexing, or local semantic vector search declare `openwaggle.sqlite` (`open`, `query`, `get`, `run`, `transaction`, `migrate`, `close`) and/or `openwaggle.embeddings` (`info`, `embed`) in `capabilities` and call the typed `context.sdk.sqlite` and `context.sdk.embeddings` helpers:
  - `sdk.sqlite.open(name)` opens an isolated, Host-managed SQLite database scoped to that extension without requiring the extension to ship native bindings.
  - `sdk.embeddings.info()` and `sdk.embeddings.embed({ texts, purpose: 'query' | 'passage' })` share OpenWaggle's local embedding model and return an explicit discriminated union (`{ available: true, modelId, dimensions, ... } | { available: false, state: 'missing' | 'downloading' | 'offline' | 'failed', message? }`) so providers degrade cleanly to lexical search when embeddings are unavailable.
- **Framework-agnostic contract test harness and standalone reference provider (Q51).** `@openwaggle/extension-sdk/testing` exports `runMemoryProviderContractTests(options)`, taking only `{ describe, test }` or `{ describe, it }` hooks so it runs identically in Vitest, `bun:test`, and `node:test`. It verifies save/list/full-replace/`replaces`, delete removal from both `list` and `search`, `sourceSessionId` persistence and lookup, Personal/Project scope isolation, non-ASCII/multilingual round-trip and search, and read-only metadata/`list`/`search`/optional `setLoad`/`getStatus`. The first-party Obsidian vault provider (`@openwaggle/memory-obsidian`) lives in a separate repository and is built strictly against `@openwaggle/extension-sdk`, keeping the public contract honest for every third-party author.

## Considered Options

- **Keep ADR 0083's single-active-provider model.** Rejected. Users with an Obsidian vault or external notes source still want agent-saved notes in Comb; forcing a single provider makes read-only knowledge sources unusable without losing `save_note`.
- **Declare Memory providers only through static manifest entrypoints without `sdk.memory.registerProvider`.** Rejected. Extensions that discover vaults, profiles, or workspaces dynamically at run time (for example registering one provider per configured Obsidian vault) need runtime registration and unregistration.
- **Require extensions to bundle their own SQLite native addon and embedding model.** Rejected. Native addons break across Electron and standalone Node ABI upgrades (ADR 0090), and bundling separate ONNX/embedding weights per extension wastes gigabytes of disk and RAM.
- **Keep `@openwaggle/memory-obsidian` inside the OpenWaggle monorepo.** Rejected. A provider inside the monorepo is tempted to import internal main-process services or bypass SDK limits. A separate repository depending only on `@openwaggle/extension-sdk` proves the public contract is complete (ADR 0096).
- **Expose Effect services or `Effect.Effect` return types in the public Memory provider contract.** Rejected. Extension packages should stay plain TypeScript with zero Effect runtime coupling (ADR 0066).
- **Require every provider to implement `setLoad` and `listBySourceSession`.** Rejected. Read-only sources such as Markdown vaults or HTTP APIs should not have to invent write-side pin storage or session-ID indexes just to participate in Memory.

## Consequences

- ADR 0083 remains accepted for Memory ownership, secret scrubbing, note tools, and harness independence, with its "one provider is active at a time" bullet superseded by this ADR's multi-provider read/search and single write-destination model.
- OpenWaggle's Memory layer must attribute every note to its provider, respect per-provider timeouts (3 s `list`, 5 s `search`), merge results across providers, and persist host-side pins for read-only providers that omit `setLoad`.
- The Host capability broker takes ownership of enforcing `openwaggle.sqlite` database isolation per extension and serving `openwaggle.embeddings` through OpenWaggle's local embedding runtime without exposing raw filesystem paths or native handles.
- `@openwaggle/memory-obsidian` ships on its own release cadence from its own repository and installs through Settings > Extensions like any other extension package (ADR 0096).
