import { match } from '@diegogbrisa/ts-match'
import {
  HOST_UI_REVISION_35_ATTACHMENTS_CHANNELS,
  MACHINE_V1_ATTACHMENTS_CHANNELS,
} from '@shared/types/host-ui-machine-channels/attachments'
import * as Effect from 'effect/Effect'
import {
  prepareChatAttachmentsOperation,
  prepareProjectAttachmentsOperation,
  prepareTextAttachmentOperation,
} from './host-attachment-operations'
import {
  appendImageUploadChunkOperation,
  beginImageUploadOperation,
  discardAttachmentOperation,
  prepareImageAttachmentOperation,
} from './host-image-attachment-operations'
import { prepareSessionResourceAttachmentOperation } from './host-session-resource-attachment'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'
import { oneInput, requireHostUiArgCount, twoInputs } from './host-ui-operation-validation'
import { readInlineVisualizationSourceOperation } from './inline-visualization-source-read'

const TWO_ARGUMENTS = 2
const THREE_ARGUMENTS = 3
const FOUR_ARGUMENTS = 4

/** Attachments and resource attach in the Session Host (ADR 0079, package F). */
export const isHostUiAttachmentsChannel = areaChannelGuard(HOST_UI_REVISION_35_ATTACHMENTS_CHANNELS)
export const isAttachmentsMachineChannel = areaChannelGuard(MACHINE_V1_ATTACHMENTS_CHANNELS)

/** Runs `operation` with between `minimum` and `maximum` of the call's arguments, in order. */
function boundedInputs<A, E, R>(
  args: readonly unknown[],
  minimum: number,
  maximum: number,
  operation: (...inputs: unknown[]) => Effect.Effect<A, E, R>,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, minimum, maximum)
    return yield* operation(...args)
  })
}

export function dispatchHostUiAttachmentsOperation(
  channel: (typeof HOST_UI_REVISION_35_ATTACHMENTS_CHANNELS)[number],
  args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return match(channel)
    .with('attachments:prepare', () => twoInputs(args, prepareProjectAttachmentsOperation))
    .with('attachments:prepare-for-chat', () => oneInput(args, prepareChatAttachmentsOperation))
    .with('attachments:prepare-from-text', () =>
      boundedInputs(args, TWO_ARGUMENTS, THREE_ARGUMENTS, prepareTextAttachmentOperation),
    )
    .with('attachments:prepare-image-from-base64', () =>
      boundedInputs(args, THREE_ARGUMENTS, FOUR_ARGUMENTS, prepareImageAttachmentOperation),
    )
    .with('attachments:begin-image-upload', () => twoInputs(args, beginImageUploadOperation))
    .with('attachments:upload-image-chunk', () =>
      boundedInputs(args, THREE_ARGUMENTS, THREE_ARGUMENTS, appendImageUploadChunkOperation),
    )
    .with('attachments:discard', () => oneInput(args, discardAttachmentOperation))
    .with('sessions:resources:prepare-attachment', () =>
      boundedInputs(
        args,
        TWO_ARGUMENTS,
        THREE_ARGUMENTS,
        prepareSessionResourceAttachmentOperation,
      ),
    )
    .with('inline-visualization:read-source', () =>
      twoInputs(args, readInlineVisualizationSourceOperation),
    )
    .exhaustive()
}

export function dispatchAttachmentsMachineOperation(
  channel: (typeof MACHINE_V1_ATTACHMENTS_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
