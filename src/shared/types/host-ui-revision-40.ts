import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 40 (ADR 0097): Memory providers run together. Settings > Memory lists Comb and the
 * extension Memory providers with which are on and where new notes go
 * (`memory:list-providers`), turns one on or off or moves the write destination
 * (`memory:update-providers`), counts and copies Personal notes between two providers
 * (`memory:provider-notes-count`, `memory:copy-notes`), and imports notes from Hermes, OpenClaw or a
 * chosen Markdown file (`memory:import-sources`, `memory:import-preview`, `memory:import-notes`).
 * `memory:list-notes` answers with each note's provider (`providerKey`, `readOnly`, `folder`,
 * `openUrl`, `importedFrom`) and the providers it left out (`skippedProviders`), and
 * `memory:resolve-note-link` decides whether a note's link opens (Q53): the window asks it, then
 * opens the link itself. `memory:revoke-note-link-scheme` takes back one Allow; only these two
 * write the Allows. The Host also publishes the sessionless `memory-providers-changed` event
 * when an extension registers or removes a provider or calls `sdk.memory.notifyChanged`, and
 * Settings > Memory reads again. A revision-39 Host does not know the channels or the event.
 * Revision 40 also carries the Usage & Cost page's Usage layouts, added before 40 shipped
 * (`usage-cost:get-layout`, docs/specs/usage-cost-layouts.md): one layout's data for a range.
 */
export const HOST_UI_REVISION_40_MEMORY_PROVIDER_CHANNELS = [
  'memory:list-providers',
  'memory:update-providers',
  'memory:provider-notes-count',
  'memory:copy-notes',
  'memory:import-sources',
  'memory:import-preview',
  'memory:import-notes',
  'memory:resolve-note-link',
  'memory:revoke-note-link-scheme',
  'usage-cost:get-layout',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Revision 40 also carries tokens saved per Source control host (ADR 0098), added before 40
 * shipped: Settings > Connections > Source control saves, replaces and removes a host's token in
 * the Session Host, which is the one process that reads it. A revision-39 Host does not know them.
 */
export const HOST_UI_REVISION_40_SOURCE_CONTROL_TOKEN_CHANNELS = [
  'source-control:save-host-token',
  'source-control:remove-host-token',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Revision 40 also carries Linked change requests (issue #702), added before 40 shipped: a
 * Session's links (`linked-change-requests:list`), the links of many Sessions in one read for the
 * sidebar (`linked-change-requests:summaries`), and the person's link and unlink. The Host also
 * publishes the Session event `session-change-requests-changed` when a Session's links or a link's
 * snapshot change. A revision-39 Host knows neither.
 */
export const HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS = [
  'linked-change-requests:list',
  'linked-change-requests:summaries',
  'linked-change-requests:link',
  'linked-change-requests:unlink',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Revision 40 also carries the person's Change request watches (issue #702), added before 40
 * shipped: start a watch of a request, which links it first, or change its end condition, and stop
 * it. A watch change reaches windows through `session-change-requests-changed`, since each link
 * carries its watch. A revision-39 Host knows neither.
 */
export const HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS = [
  'change-request-watch:start',
  'change-request-watch:stop',
] as const satisfies readonly IpcInvokeChannel[]

export type HostUiLinkedChangeRequestChannel =
  | (typeof HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS)[number]

export const HOST_UI_REVISION_40_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_40_MEMORY_PROVIDER_CHANNELS,
  ...HOST_UI_REVISION_40_SOURCE_CONTROL_TOKEN_CHANNELS,
  ...HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS,
  ...HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
