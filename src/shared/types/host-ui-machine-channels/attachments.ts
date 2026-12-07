import { BYTES_PER_KIBIBYTE } from '../../constants/resource-limits'
import type { IpcInvokeChannel } from '../ipc'

/**
 * Attachment and resource attach channels the Session Host answers from revision 34 (ADR 0079,
 * package F). The window relays each with `hostHandle` (a pasted image with `relayingHandle`), and
 * `host-ui-attachments-dispatcher.ts` routes it. The Host writes every temporary attachment copy
 * and keeps the prepared-attachment registry; the window writes neither.
 */
export const HOST_UI_REVISION_34_ATTACHMENTS_CHANNELS = [
  'attachments:prepare',
  'attachments:prepare-for-chat',
  'attachments:prepare-from-text',
  'attachments:prepare-image-from-bytes',
  'attachments:upload-image-chunk',
  'attachments:discard',
  'sessions:resources:prepare-attachment',
  'inline-visualization:read-source',
] as const satisfies readonly IpcInvokeChannel[]

/** Those that only read: replayed after an ambiguous failure and answered while the Host drains. */
export const HOST_UI_REVISION_34_ATTACHMENTS_READ_ONLY_CHANNELS = [
  'inline-visualization:read-source',
] as const satisfies readonly (typeof HOST_UI_REVISION_34_ATTACHMENTS_CHANNELS)[number][]

/**
 * The most image bytes one Host UI call carries. A pasted image may be 100 MiB (ADR 0068), more
 * than one Local Session message holds, so the window sends a larger one in parts of this size
 * (`attachments:upload-image-chunk`). As base64 a part stays inside one 8 MiB frame, so no call
 * holds much of the Host's shared inbound budget.
 */
export const ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES = 4 * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE

/** Arguments existing channels gain in revision 34, as the argument count that needs it. */
export const HOST_UI_REVISION_34_ATTACHMENTS_ARGUMENT_COUNTS = {} as const satisfies Partial<
  Record<IpcInvokeChannel, number>
>

/**
 * Channels the window sends as `machine` frames on its persistent connection (`machineHandle`):
 * frames on one lane run in order, lanes run side by side, and a reply may open a machine stream.
 */
export const MACHINE_V1_ATTACHMENTS_CHANNELS = [] as const satisfies readonly IpcInvokeChannel[]

/** Machine channels a person drives by typing or watching; they never hold background work off. */
export const MACHINE_V1_ATTACHMENTS_INTERACTIVE_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_ATTACHMENTS_CHANNELS)[number][]

/**
 * Machine channels that only read. With the interactive ones, the Host still answers them while
 * it drains for an update, so an open terminal or file view keeps working until it stops.
 */
export const MACHINE_V1_ATTACHMENTS_READ_ONLY_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_ATTACHMENTS_CHANNELS)[number][]

/**
 * Channels that change state but start no work, such as answering or cancelling work already
 * running: a draining Host still answers them, so a person can end what holds the drain open.
 */
export const HOST_UI_REVISION_34_ATTACHMENTS_SETTLING_CHANNELS =
  [] as const satisfies readonly Exclude<
    (typeof HOST_UI_REVISION_34_ATTACHMENTS_CHANNELS)[number],
    (typeof HOST_UI_REVISION_34_ATTACHMENTS_READ_ONLY_CHANNELS)[number]
  >[]
