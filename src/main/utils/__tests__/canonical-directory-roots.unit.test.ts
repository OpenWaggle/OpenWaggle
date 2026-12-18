import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertCanonicalDirectoryRoots,
  canonicalizeExistingDirectoryRoots,
} from '../canonical-directory-roots'
import { otherCaseOf, temporaryVolumeIgnoresCase } from './case-insensitive-volume-test-support'
import { installFileSystemOverrides } from '../../test-support/platform-file-system'

const ROOT_COUNT = 32
const EXPECTED_CONCURRENCY = 8

let restore: (() => void) | undefined

afterEach(() => {
  restore?.()
  restore = undefined
})

describe('canonical directory roots', () => {
  it('bounds concurrent filesystem canonicalization work', async () => {
    let active = 0
    let peak = 0
    let release: (() => void) | undefined
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    // The stored-case real path walks each root from `/` (real-path-as-stored.ts): every root's
    // last name is looked up with lstat, which holds here until all the bounded work has started.
    // On Windows it asks realPath once per root instead, which holds the same way.
    const directory = fromPartial<FileSystem.File.Info>({
      type: 'Directory',
      dev: 1n,
      ino: Option.some(1n),
      mode: 0o755,
      mtime: Option.none<Date>(),
      uid: Option.none<number>(),
      gid: Option.none<number>(),
    })
    const lookUpRoot = vi.fn()
    async function hold(target: string) {
      lookUpRoot(target)
      active += 1
      peak = Math.max(peak, active)
      await barrier
      active -= 1
    }
    restore = installFileSystemOverrides({
      stat: () => Effect.succeed(directory),
      lstat: (target) =>
        target.startsWith('/tmp/root-')
          ? Effect.promise(() => hold(target)).pipe(Effect.as(directory))
          : Effect.succeed(directory),
      realPath: (target) => Effect.promise(() => hold(target)).pipe(Effect.as(target)),
    }).restore
    const pending = canonicalizeExistingDirectoryRoots(
      Array.from({ length: ROOT_COUNT }, (_, index) => `/tmp/root-${String(index)}`),
      'Profile root',
    )

    await vi.waitFor(() => expect(lookUpRoot).toHaveBeenCalledTimes(EXPECTED_CONCURRENCY))
    release?.()
    await expect(pending).resolves.toHaveLength(ROOT_COUNT)
    expect(peak).toBe(EXPECTED_CONCURRENCY)
  })

  // Only a case-insensitive volume (macOS APFS by default) holds one folder under two spellings.
  it.skipIf(!temporaryVolumeIgnoresCase())(
    'answers the canonical spelling of a root and refuses a granted one spelled otherwise',
    async () => {
      const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-canonical-roots-'))
      try {
        const root = await fs.realpath(temporary)
        const project = path.join(root, 'project')
        await fs.mkdir(project)

        await expect(
          canonicalizeExistingDirectoryRoots([otherCaseOf(project), project], 'Profile root'),
        ).resolves.toEqual([project])
        await expect(
          assertCanonicalDirectoryRoots([otherCaseOf(project)], 'Profile root'),
        ).rejects.toThrow('Profile root changed after it was granted')
      } finally {
        await fs.rm(temporary, { recursive: true, force: true })
      }
    },
  )
})
