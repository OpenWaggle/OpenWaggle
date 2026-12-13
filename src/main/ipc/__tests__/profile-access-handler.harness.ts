import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { type Mock, vi } from 'vitest'

interface ProfileAccessMocks {
  readonly commit: Mock
  readonly disconnect: Mock
  readonly dispatch: Mock
  readonly discard: Mock
  readonly refresh: Mock
  readonly remove: Mock
  readonly stage: Mock
  readonly hostHandle: Mock
  readonly ProfileCredentialCommitError: new (
    message: string,
    recoveryLocation: string,
  ) => Error & { readonly recoveryLocation: string }
}

const mocks: ProfileAccessMocks = vi.hoisted(() => ({
  commit: vi.fn(),
  disconnect: vi.fn(),
  dispatch: vi.fn(),
  discard: vi.fn(),
  refresh: vi.fn(),
  remove: vi.fn(),
  stage: vi.fn(),
  hostHandle: vi.fn(),
  ProfileCredentialCommitError: class ProfileCredentialCommitError extends Error {
    readonly recoveryLocation: string

    constructor(message: string, recoveryLocation: string) {
      super(message)
      this.recoveryLocation = recoveryLocation
    }
  },
}))

export { mocks }

// The Session Host runs `access-profiles:manage` (ADR 0079): its profile command runs in process.
vi.mock('../../application/local-access-command', () => ({
  dispatchLocalAccessCommand: mocks.dispatch,
}))
vi.mock('../typed-ipc', () => ({ hostHandle: mocks.hostHandle }))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp/openwaggle-user-data' } }))
vi.mock('../../session-host/local-session-paths', () => ({
  resolveLocalSessionHostPaths: () => ({ stateRoot: '/tmp/openwaggle-state' }),
}))
vi.mock('../../session-host/local-session-profile-invalidation', () => ({
  disconnectLocalSessionProfile: mocks.disconnect,
  refreshLocalSessionProfileAdmissions: mocks.refresh,
}))
vi.mock('../../session-host/profile-credential', () => ({
  generateProfileCredential: vi.fn(() => 'A'.repeat(43)),
}))
vi.mock('../../session-host/profile-credential-destination', () => ({
  ProfileCredentialCommitError: mocks.ProfileCredentialCommitError,
  removeStoredProfileCredential: mocks.remove,
  stageProfileCredential: mocks.stage,
}))

export function resetProfileAccessMocks() {
  mocks.commit.mockReset().mockResolvedValue(undefined)
  mocks.disconnect.mockReset()
  mocks.hostHandle.mockReset()
  mocks.discard.mockReset().mockResolvedValue(undefined)
  mocks.refresh.mockReset().mockResolvedValue(undefined)
  mocks.remove.mockReset().mockResolvedValue(undefined)
  mocks.stage.mockReset().mockResolvedValue({
    credential: 'A'.repeat(43),
    metadata: { kind: 'credential-store', location: '/tmp/profile.credential' },
    recoveryLocation: '/tmp/protected-create.pending',
    recoveredPending: false,
    commit: mocks.commit,
    discard: mocks.discard,
  })
  mocks.dispatch.mockReset().mockReturnValue(
    Effect.succeed({
      contract: 'local-access-v1',
      response: {
        contractVersion: 1,
        requestId: 'request-profile-list',
        idempotencyKey: 'idempotency-profile-list',
        replayed: false,
        outcome: { operation: 'list', effect: 'profiles-listed', profiles: [] },
      },
    }),
  )
}

const { manageAccessProfilesOperation } = await import('../../application/access-profile-operation')

/** The Session Host operation behind `access-profiles:manage`, called as the relay calls it. */
export function profileAccessOperation(_event: unknown, command: unknown) {
  const effect = manageAccessProfilesOperation(command)
  // The profile command is mocked above, so none of the Host services it names is reached.
  return fromAny<
    Effect.Effect<Effect.Success<typeof effect>, Effect.Error<typeof effect>>,
    typeof effect
  >(effect)
}
