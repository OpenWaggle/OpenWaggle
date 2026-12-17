import { decodeUnknownOrThrow } from '@shared/schema'
import {
  type DesktopRelayAnswer,
  type DesktopRelayAttachment,
  desktopRelayAttachmentSchema,
} from '@shared/schemas/desktop-relay'
import * as desktopUi from '../desktop-ui'
import { createLogger } from '../logger'
import { describeError } from '../utils/describe-error'
import { makeDesktopRelayHandler } from './desktop-relay-handler'
import {
  onGuiMachineReconnected,
  onGuiMachineStream,
  requestGuiMachine,
} from './gui-machine-client'

const logger = createLogger('session-host/desktop-relay')

/** Its own lane: an answer waits for no other machine work. */
const DESKTOP_RELAY_LANE = 'desktop-relay'

let started = false
let attachment: Promise<DesktopRelayAttachment | null> = Promise.resolve(null)

function attach() {
  attachment = requestGuiMachine('desktop-relay:attach', DESKTOP_RELAY_LANE, []).then(
    (result) => decodeUnknownOrThrow(desktopRelayAttachmentSchema, result),
    (error: unknown) => {
      // An older Host has no relay: it opens and posts nothing through this app.
      logger.warn('Could not attach the desktop relay', { error: describeError(error) })
      return null
    },
  )
  return attachment
}

async function answer(value: DesktopRelayAnswer) {
  try {
    await requestGuiMachine('desktop-relay:answer', DESKTOP_RELAY_LANE, [value])
  } catch (error) {
    logger.warn('Could not answer a desktop request', { error: describeError(error) })
  }
}

/**
 * Lets the attached Session Host ask this app to post notifications, open pages, reveal items,
 * open files in external editors and come up on a Session (ADR 0090), attaching again after every
 * reconnect, since the Host drops a connection's streams with it.
 */
export function startDesktopRelay() {
  if (!started) {
    started = true
    const handle = makeDesktopRelayHandler({ ui: desktopUi, attachment: () => attachment, answer })
    onGuiMachineStream('desktop-relay-request', (streamId, request) => {
      void handle(streamId, request)
    })
    onGuiMachineReconnected(() => void attach())
  }
  return attach()
}
