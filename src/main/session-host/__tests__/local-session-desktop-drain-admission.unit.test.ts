import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { NON_BLOCKING_DRAIN_KINDS } from '../../application/session-host-liveness-kinds'
import {
  commandLivenessKind,
  isDesktopServiceAdmittedWhileDraining,
} from '../local-session-desktop-drain-admission'
import { isAdmittedWhileDraining } from '../local-session-drain-admission'
import { DESKTOP_SERVICE_DRAIN_DECISIONS } from './drain-decisions/desktop-service'

const DESKTOP_APP = { callerId: 'gui:local-user' }
const DECISIONS = Object.entries(DESKTOP_SERVICE_DRAIN_DECISIONS)
const OPERATIONS = DECISIONS.map(([operation]) => operation)

/** A `desktop-service-v1` command as the desktop app puts it on the wire. */
function desktopService(operation: string) {
  return { contract: 'desktop-service-v1', request: { operation, leaseId: 'lease-one' } }
}

describe('desktop-service-v1 while the Session Host drains', () => {
  it('decides every operation as its area lists it', () => {
    for (const [operation, decision] of DECISIONS) {
      const admitted = isDesktopServiceAdmittedWhileDraining(desktopService(operation), DESKTOP_APP)
      expect({ operation, admitted }).toEqual({ operation, admitted: decision === 'admitted' })
    }
  })

  it('admits nothing new for a caller other than the desktop app', () => {
    const callers: LocalSessionCallerIdentity[] = [
      { callerId: 'local-user:cli' },
      { callerId: 'gui:local-user', profileAuthority: fromPartial({ profileId: 'reviewer' }) },
    ]
    for (const caller of callers) {
      for (const operation of OPERATIONS) {
        expect(isDesktopServiceAdmittedWhileDraining(desktopService(operation), caller)).toBe(false)
      }
    }
    expect(
      isDesktopServiceAdmittedWhileDraining({ contract: 'desktop-service-v1' }, DESKTOP_APP),
    ).toBe(false)
    expect(isDesktopServiceAdmittedWhileDraining(desktopService('unknown'), DESKTOP_APP)).toBe(
      false,
    )
    expect(isDesktopServiceAdmittedWhileDraining({ contract: 'host-ui-v1' }, DESKTOP_APP)).toBe(
      false,
    )
    // The contract-level table still refuses it: only the desktop app's own operations pass.
    expect(isAdmittedWhileDraining(desktopService('poll'))).toBe(false)
  })

  it('holds a drain with no long poll or heartbeat, only with the short operations', () => {
    const kinds = Object.fromEntries(
      OPERATIONS.map((operation) => [operation, commandLivenessKind(desktopService(operation))]),
    )

    expect(kinds).toEqual({
      register: 'operation',
      recoverOwner: 'operation',
      ready: 'operation',
      poll: 'desktop-lease',
      heartbeat: 'desktop-lease',
      complete: 'operation',
      acknowledgeReleased: 'operation',
      prepareDisconnect: 'operation',
      resumeDesktop: 'operation',
      disconnect: 'operation',
      markClosed: 'operation',
    })
    expect(NON_BLOCKING_DRAIN_KINDS.has('desktop-lease')).toBe(true)
    expect(commandLivenessKind({ contract: 'host-ui-v1', request: { operation: 'poll' } })).toBe(
      'operation',
    )
  })
})
