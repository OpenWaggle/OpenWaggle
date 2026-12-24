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

/**
 * Revision 40 also carries Ask other models and the default Lineup of the Waggle Mode page
 * (Parallel Waggle v1.1, ADR 0100 amendment), added before 40 shipped: the person asks other
 * models about a message of an existing Session (`parallel-waggle:ask-other-models`), and the page
 * reads and chooses the default Lineup of a scope, the person's or the project's
 * (`parallel-waggle:get-default-lineups`, `parallel-waggle:set-default-lineup`). The message action
 * also asks which Sessions a member row holds, whatever its group's state
 * (`parallel-waggle:list-held-sessions`), since the Host refuses those. They are Host UI
 * channels for the desktop app alone, the person acting; other callers use `parallel-waggle-v1`. A
 * revision-39 Host does not know them.
 */
export const HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS = [
  'parallel-waggle:ask-other-models',
  'parallel-waggle:get-default-lineups',
  'parallel-waggle:set-default-lineup',
  'parallel-waggle:list-held-sessions',
] as const satisfies readonly IpcInvokeChannel[]

/** The two that only read: replayed after an ambiguous failure, answered while the Host drains. */
export const HOST_UI_REVISION_40_PARALLEL_WAGGLE_READ_ONLY_CHANNELS = [
  'parallel-waggle:get-default-lineups',
  'parallel-waggle:list-held-sessions',
] as const satisfies readonly (typeof HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS)[number][]

/** Choosing a default is one short file write that starts no work, so a draining Host answers it. */
export const HOST_UI_REVISION_40_PARALLEL_WAGGLE_SETTLING_CHANNELS = [
  'parallel-waggle:set-default-lineup',
] as const satisfies readonly (typeof HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS)[number][]

/**
 * Revision 40 also carries a window's reads of one change request by its URL (issue #702), added
 * before 40 shipped: one section of it (its checks, its conversation, or a section of the Pull
 * requests page) through the Host's change-request service, and the page's sessionless list across
 * hosts and the Sidebar's figure of requests waiting on the person's review (ADR 0108). The Host
 * also publishes the sessionless, desktop-only `change-requests-changed` event naming a request
 * whose state the service saw change. A revision-39 Host knows none of them.
 */
export const HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS = [
  'change-request:read',
  'change-requests:list',
  'change-requests:figure',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Revision 40 also carries the Pull requests page's writes, review drafts, "Work on this" and the
 * Sessions linked to its rows (ADR 0108), added before 40 shipped. The desktop app's
 * `change-requests:write` asks `write-candidate`, confirms a merge, a close or a branch deletion
 * with the person, then calls `write-confirmed`. `review-draft` keeps a review's body and line
 * comments in the Host until it is submitted, `work-on` starts a Session on a request's branch,
 * and `linked-sessions` names the Sessions linking each listed request. A revision-39 Host knows
 * none of them.
 */
export const HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS = [
  'change-requests:write-candidate',
  'change-requests:write-confirmed',
  'change-requests:review-draft',
  'change-requests:work-on',
  'change-requests:linked-sessions',
] as const satisfies readonly IpcInvokeChannel[]

/** A fresh read of the request a write names, and a read of the Host's link records. */
export const HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_READ_ONLY_CHANNELS = [
  'change-requests:write-candidate',
  'change-requests:linked-sessions',
] as const satisfies readonly (typeof HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS)[number][]

/** Revision 40's read-only channels a draining Host still answers, besides the reads listed alone. */
export const HOST_UI_REVISION_40_READ_ONLY_CHANNELS = [
  ...HOST_UI_REVISION_40_PARALLEL_WAGGLE_READ_ONLY_CHANNELS,
  ...HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_READ_ONLY_CHANNELS,
] as const

export type HostUiChangeRequestPageChannel =
  (typeof HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS)[number]

export type HostUiLinkedChangeRequestChannel =
  | (typeof HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS)[number]

export const HOST_UI_REVISION_40_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_40_MEMORY_PROVIDER_CHANNELS,
  ...HOST_UI_REVISION_40_SOURCE_CONTROL_TOKEN_CHANNELS,
  ...HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS,
  ...HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS,
  ...HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS,
  ...HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS,
  ...HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
