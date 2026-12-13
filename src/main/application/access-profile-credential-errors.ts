/**
 * A profile created or rotated whose credential did not install: it names where the protected
 * secret stays, so the person can recover it before removing it.
 */
export class AcceptedProfileCredentialRecoveryError extends Error {
  readonly code = 'profile_credential_recovery_required'
  readonly additionalRecoveryLocations: readonly string[]

  readonly operation: 'create' | 'rotate'
  readonly profileId: string
  readonly profileName: string
  readonly idempotencyKey: string
  readonly recoveryLocation: string

  constructor(
    operation: 'create' | 'rotate',
    profileId: string,
    profileName: string,
    idempotencyKey: string,
    recoveryLocation: string,
    options: ErrorOptions & { readonly additionalRecoveryLocations?: readonly string[] },
  ) {
    const effect = operation === 'create' ? 'created' : 'rotated'
    const additionalRecoveryLocations = options.additionalRecoveryLocations ?? []
    // The Host error frame keeps only the first 600 characters, so the reference and the
    // instruction come before the paths, which can be long.
    super(
      `Profile "${profileName}" was ${effect}, but its credential installation did not finish. ` +
        `Operation reference: ${idempotencyKey}. ` +
        'Recover the credential before removing it; a new GUI or CLI request is not a replay. ' +
        `The protected secret remains recoverable at ${recoveryLocation}.` +
        (additionalRecoveryLocations.length > 0
          ? ` Additional protected installer artifacts may remain at ${additionalRecoveryLocations.join(' and ')}.`
          : ''),
      options,
    )
    this.operation = operation
    this.profileId = profileId
    this.profileName = profileName
    this.idempotencyKey = idempotencyKey
    this.recoveryLocation = recoveryLocation
    this.name = 'AcceptedProfileCredentialRecoveryError'
    this.additionalRecoveryLocations = additionalRecoveryLocations
  }
}
