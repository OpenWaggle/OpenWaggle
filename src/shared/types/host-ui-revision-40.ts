import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 40 (ADR 0097): Memory providers run together. Settings > Memory lists Comb and the
 * extension Memory providers with which are on and where new notes go
 * (`memory:list-providers`), turns one on or off or moves the write destination
 * (`memory:update-providers`), counts and copies Personal notes between two providers
 * (`memory:provider-notes-count`, `memory:copy-notes`), and imports notes from Hermes, OpenClaw or a
 * chosen Markdown file (`memory:import-sources`, `memory:import-preview`, `memory:import-notes`).
 * `memory:list-notes` answers with each note's provider (`providerKey`, `readOnly`, `folder`,
 * `openUrl`, `importedFrom`) and the providers it left out (`skippedProviders`). The Host also
 * publishes the sessionless `memory-providers-changed` event when an extension registers or removes
 * a provider or calls `sdk.memory.notifyChanged`, and Settings > Memory reads again. A revision-39
 * Host does not know the channels or the event.
 * Revision 40 also carries the Usage & Cost page's Usage layouts, added before 40 shipped
 * (`usage-cost:get-layout`, docs/specs/usage-cost-layouts.md): one layout's data for a range.
 */
export const HOST_UI_REVISION_40_REQUIRED_CHANNELS = [
  'memory:list-providers',
  'memory:update-providers',
  'memory:provider-notes-count',
  'memory:copy-notes',
  'memory:import-sources',
  'memory:import-preview',
  'memory:import-notes',
  'usage-cost:get-layout',
] as const satisfies readonly IpcInvokeChannel[]
