import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { isPlatformError } from 'effect/PlatformError'
import { sha256 } from '../adapters/platform/hashing'
import { runPlatformEffect } from '../platform/platform-services'

export interface CredentialDestinationIdentity {
  readonly device: number
  readonly inode: number
  readonly contentHash: string
}

function readIdentity(targetPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.lstat(targetPath)
    if (info.type !== 'File') {
      return yield* Effect.fail(new Error('Credential destination is not a regular file.'))
    }
    // The numbers Node's own stat reports, which receipts already hold.
    const identity: CredentialDestinationIdentity | undefined = {
      device: Number(info.dev),
      inode: Number(Option.getOrElse(info.ino, () => 0n)),
      contentHash: sha256(yield* fs.readFile(targetPath), 'base64url'),
    }
    return identity
  }).pipe(
    Effect.catchIf(
      (error) => isPlatformError(error) && error.reason._tag === 'NotFound',
      () => Effect.succeed(undefined),
    ),
  )
}

export function credentialDestinationIdentity(targetPath: string) {
  return runPlatformEffect(readIdentity(targetPath))
}
