import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { sessionCommandFailureMessage } from '../../session-host/session-command-failure-message'
import { AcceptedProfileCredentialRecoveryError } from '../access-profile-credential-errors'

describe('a profile credential that did not install, as the window reads it', () => {
  it('keeps the operation reference and the recovery instruction within the Host error frame', () => {
    const directory = path.join(
      '/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/openwaggle/session-host/state',
      'profile-credentials',
      'a-profile-name-that-is-allowed-to-be-quite-long-in-settings',
    )
    const error = new AcceptedProfileCredentialRecoveryError(
      'rotate',
      'profile-1',
      'a-profile-name-that-is-allowed-to-be-quite-long-in-settings',
      'f3b7c0a2-0a5e-4f0c-9a34-6d0c1e0b9f11',
      path.join(directory, 'staged-f3b7c0a2-0a5e-4f0c-9a34-6d0c1e0b9f11.pending'),
      {
        additionalRecoveryLocations: [
          path.join(directory, 'pending-f3b7c0a2-0a5e-4f0c-9a34-6d0c1e0b9f11.credential'),
          path.join(directory, 'displaced-f3b7c0a2-0a5e-4f0c-9a34-6d0c1e0b9f11.credential'),
        ],
      },
    )
    expect(error.message.length).toBeGreaterThan(600)

    const message = sessionCommandFailureMessage(error)

    expect(message).toContain('Operation reference: f3b7c0a2-0a5e-4f0c-9a34-6d0c1e0b9f11.')
    expect(message).toContain('Recover the credential before removing it')
    expect(message).toContain('staged-f3b7c0a2-0a5e-4f0c-9a34-6d0c1e0b9f11.pending')
  })
})
