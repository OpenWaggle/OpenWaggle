import type { IpcInvokeChannel } from '@shared/types/ipc'

/** What a Session Host refusal says while it stops for an update or restart. */
export const HOST_STOPPING_SENTENCE =
  'The Session Host is stopping and is no longer accepting new work; try again once it has stopped.'

/**
 * The error a renderer call receives when its channel rejects: Electron puts the channel and the
 * main-process error's name in front of the Host's sentence, as `ipcRenderer.invoke` does.
 */
export function electronInvokeError(
  channel: IpcInvokeChannel,
  sentence: string = HOST_STOPPING_SENTENCE,
  errorName = 'LocalSessionClientProtocolError',
) {
  return new Error(`Error invoking remote method '${channel}': ${errorName}: ${sentence}`)
}
