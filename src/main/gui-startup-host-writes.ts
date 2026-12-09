import { createLogger } from './logger'
import { LocalSessionClientProtocolError } from './session-host/local-session-client-protocol-error'
import { onGuiMachineReconnected } from './session-host/gui-machine-client'

const logger = createLogger('gui-startup')

function refusedAsStopping(error: unknown) {
  return error instanceof LocalSessionClientProtocolError && error.code === 'host_draining'
}

/**
 * Makes a write the window owes its Session Host as it starts, such as the installer's Update
 * channel. A Host that is stopping, after `openwaggle host stop` or for an update while it waits
 * for a Run, refuses it; the window starts anyway, so it serves that Run's desktop tools, and makes
 * the write once it reaches a Host again. Any other failure still fails the start.
 */
export async function makeStartupHostWrite(name: string, write: () => Promise<void>) {
  try {
    await write()
  } catch (error) {
    if (!refusedAsStopping(error)) throw error
    logger.info('The Session Host is stopping; this write waits for the next one', { write: name })
    const stopWaiting = onGuiMachineReconnected(() => {
      stopWaiting()
      makeStartupHostWrite(name, write).catch((retryError: unknown) => {
        logger.warn('A startup write failed once the Session Host was back', {
          write: name,
          error: retryError instanceof Error ? retryError.message : String(retryError),
        })
      })
    })
  }
}
