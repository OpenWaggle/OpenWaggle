import { readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const warn = vi.hoisted(() => vi.fn())
vi.mock('../../logger', () => ({
  createLogger: () => ({ warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import {
  createMachineAuthorizationGrantStore,
  MACHINE_AUTHORIZATION_GRANTS_FILE,
} from '../machine-authorization-grant-store'

const comments = {
  requester: 'Pull requests',
  requesterId: 'openwaggle:pull-requests',
  capability: 'actions.execute',
  resource: 'comment:github.com/OpenWaggle/OpenWaggle',
} as const

const edits = { ...comments, resource: 'edit:github.com/OpenWaggle/OpenWaggle' } as const

describe("this machine's approvals", () => {
  it('grants, lists and revokes, and a new store over the same folder reads the same file', async () => {
    const directory = await temporaryTestDirectory('machine-grants-')
    const store = createMachineAuthorizationGrantStore(directory)

    await store.grant(comments, 10)
    await store.grant(edits, 11)
    // Granting the same key again replaces it.
    await store.grant(comments, 12)

    const reopened = createMachineAuthorizationGrantStore(directory)
    await expect(reopened.list()).resolves.toEqual([
      { ...edits, grantedAt: 11 },
      { ...comments, grantedAt: 12 },
    ])

    await expect(reopened.revoke(edits)).resolves.toBe(true)
    await expect(reopened.revoke(edits)).resolves.toBe(false)
    await expect(createMachineAuthorizationGrantStore(directory).list()).resolves.toEqual([
      { ...comments, grantedAt: 12 },
    ])
    const file = path.join(directory, MACHINE_AUTHORIZATION_GRANTS_FILE)
    // The person's alone, like the Host's other files.
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  it("skips a newer build's grant and its unknown keys, and writes them back as they were", async () => {
    const directory = await temporaryTestDirectory('machine-grants-')
    const file = path.join(directory, MACHINE_AUTHORIZATION_GRANTS_FILE)
    const newer = { ...comments, capability: 'pull-requests.merge', grantedAt: 1, until: 9 }
    await writeFile(file, JSON.stringify({ grants: [newer], owner: 'a newer build' }))
    const store = createMachineAuthorizationGrantStore(directory)

    await expect(store.list()).resolves.toEqual([])
    await store.grant(comments, 2)

    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      grants: [newer, { ...comments, grantedAt: 2 }],
      owner: 'a newer build',
    })
  })

  it("logs a newer build's grants once per file and count, not on every read", async () => {
    const directory = await temporaryTestDirectory('machine-grants-')
    const file = path.join(directory, MACHINE_AUTHORIZATION_GRANTS_FILE)
    const newer = { ...comments, capability: 'pull-requests.merge', grantedAt: 1 }
    await writeFile(file, JSON.stringify({ grants: [newer] }))
    const store = createMachineAuthorizationGrantStore(directory)
    const skippedHere = () => warn.mock.calls.filter(([, data]) => data?.file === file)

    await store.list()
    await store.list()
    expect(skippedHere()).toEqual([[expect.any(String), { file, skipped: 1 }]])

    await writeFile(file, JSON.stringify({ grants: [newer, { ...newer, resource: 'edit:x' }] }))
    await store.list()
    expect(skippedHere()).toHaveLength(2)
  })

  it('refuses a file that is not a JSON object, and leaves it as it is', async () => {
    const directory = await temporaryTestDirectory('machine-grants-')
    const file = path.join(directory, MACHINE_AUTHORIZATION_GRANTS_FILE)
    await writeFile(file, '[]')
    const store = createMachineAuthorizationGrantStore(directory)

    await expect(store.list()).rejects.toThrow('does not hold a JSON object')
    await expect(store.grant(comments)).rejects.toThrow('does not hold a JSON object')
    expect(await readFile(file, 'utf8')).toBe('[]')
  })
})
