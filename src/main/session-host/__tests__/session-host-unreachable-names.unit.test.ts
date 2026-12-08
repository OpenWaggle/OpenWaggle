import { SESSION_HOST_UNREACHABLE_ERROR_NAMES } from '@shared/domain/session-host-unreachable'
import { describe, expect, it } from 'vitest'
import { GuiSessionHostNotAttachedError } from '../../ipc/typed-ipc'
import {
  GuiMachineConnectionLostError,
  GuiMachineConnectionUnavailableError,
} from '../gui-machine-request'
import {
  LocalSessionClientTimeoutError,
  LocalSessionHostUnavailableError,
  LocalSessionHostUpgradePendingError,
} from '../local-session-client-protocol-error'
import { LocalSessionHostConnectionClosedError } from '../local-session-client-connection'

/*
 * The renderer tells a Host it cannot reach yet from any other refusal by the error's name in
 * Electron's text, so renaming one of these classes must change the shared list too.
 */
describe('SESSION_HOST_UNREACHABLE_ERROR_NAMES', () => {
  it('names every error the window raises when it cannot reach the Session Host yet', () => {
    const names = [
      new LocalSessionHostUnavailableError('down').name,
      new LocalSessionClientTimeoutError('slow').name,
      new LocalSessionHostConnectionClosedError().name,
      new LocalSessionHostUpgradePendingError('host-1', [], []).name,
      new GuiMachineConnectionLostError('terminal:open').name,
      new GuiMachineConnectionUnavailableError('terminal:open').name,
      new GuiSessionHostNotAttachedError('git:status').name,
    ]

    expect(names).toEqual([...SESSION_HOST_UNREACHABLE_ERROR_NAMES])
  })
})
