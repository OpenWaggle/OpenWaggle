import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProcessCredentials } from '../platform/platform-info'

const credentials = vi.hoisted(() => {
  const state: { current: ProcessCredentials | undefined } = { current: undefined }
  return state
})

vi.mock(import('../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  processCredentials: () => credentials.current,
}))

const { isExecutablePath } = await import('../platform-file-access')
const { runPlatformEffect } = await import('../../platform/platform-services')

let root = ''
let file = ''
let owner = { uid: 0, gid: 0 }

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-execute-'))
  file = path.join(root, 'tool')
  await fs.writeFile(file, '#!/bin/sh\n')
  const info = await fs.stat(file)
  owner = { uid: info.uid, gid: info.gid }
})

afterEach(async () => {
  credentials.current = undefined
  await fs.rm(root, { recursive: true, force: true })
})

/** Whether `file`, with `mode`, may be run by a process acting as `as`. */
async function executable(mode: number, as: ProcessCredentials | undefined) {
  await fs.chmod(file, mode)
  credentials.current = as
  return runPlatformEffect(isExecutablePath(file))
}

const OTHER_ID = 987_654

// POSIX only: Windows has no execute bits or POSIX ids, and answers true for any existing path.
describe.skipIf(process.platform === 'win32')('isExecutablePath, as access(X_OK)', () => {
  it("reads only the owner's bit for the file's owner", async () => {
    const asOwner = { uid: owner.uid, gid: owner.gid, groups: [owner.gid] }
    expect(await executable(0o700, asOwner)).toBe(true)
    expect(await executable(0o071, asOwner)).toBe(false)
  })

  it("reads the group's bit for a process in the file's group, effective or supplementary", async () => {
    const effective = { uid: OTHER_ID, gid: owner.gid, groups: [] }
    expect(await executable(0o010, effective)).toBe(true)
    expect(await executable(0o101, effective)).toBe(false)
    const supplementary = { uid: OTHER_ID, gid: OTHER_ID, groups: [OTHER_ID + 1, owner.gid] }
    expect(await executable(0o010, supplementary)).toBe(true)
  })

  it("reads the others' bit for anyone else", async () => {
    const stranger = { uid: OTHER_ID, gid: OTHER_ID, groups: [OTHER_ID] }
    expect(await executable(0o001, stranger)).toBe(true)
    expect(await executable(0o110, stranger)).toBe(false)
  })

  it('lets root run a file with any execute bit, and none without one', async () => {
    const superuser = { uid: 0, gid: 0, groups: [0] }
    expect(await executable(0o001, superuser)).toBe(true)
    expect(await executable(0o644, superuser)).toBe(false)
  })

  it('runs anything that is there on Windows, and nothing that is not', async () => {
    expect(await executable(0o644, undefined)).toBe(true)
    credentials.current = undefined
    await expect(runPlatformEffect(isExecutablePath(path.join(root, 'none')))).resolves.toBe(false)
  })
})
