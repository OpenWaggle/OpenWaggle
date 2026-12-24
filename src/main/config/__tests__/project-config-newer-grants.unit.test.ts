import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'

const warn = vi.hoisted(() => vi.fn())
vi.mock('../../logger', () => ({
  createLogger: () => ({ warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import {
  grantProjectAuthorization,
  listProjectAuthorizationGrants,
  loadProjectConfigStrict,
  revokeProjectAuthorization,
} from '../project-config'

const known = {
  requester: 'github',
  requesterId: 'mcp:github',
  capability: 'mcp.tool-call',
  resource: 'list_issues',
  grantedAt: 1,
} as const

/** A grant a newer build saved: a capability this one does not know, and a field it never wrote. */
const newer = {
  requester: 'Deploys',
  requesterId: 'openwaggle:deploys',
  capability: 'deploys.promote',
  resource: 'production',
  grantedAt: 2,
  expiresAt: 3,
}

async function projectWithNewerGrant() {
  const projectPath = await temporaryTestDirectory('newer-grants-')
  const settingsPath = path.join(projectPath, '.openwaggle', 'settings.json')
  await mkdir(path.dirname(settingsPath), { recursive: true })
  await writeFile(
    settingsPath,
    JSON.stringify({
      preferences: { authorizationMode: 'ask-for-approval' },
      authorizationGrants: [known, newer],
    }),
  )
  return { projectPath, settingsPath }
}

describe('a project settings file a newer build wrote', () => {
  it('loads every other setting and grant, and skips the grant it cannot read', async () => {
    const { projectPath } = await projectWithNewerGrant()

    const config = await loadProjectConfigStrict(projectPath)

    expect(config.preferences).toEqual({ authorizationMode: 'ask-for-approval' })
    expect(config.authorizationGrants).toEqual([known])
    await expect(listProjectAuthorizationGrants(projectPath)).resolves.toEqual([known])
  })

  it('keeps the grant it cannot read, as written, through a grant and a revoke', async () => {
    const { projectPath, settingsPath } = await projectWithNewerGrant()
    const added = { ...known, resource: 'create_issue' }

    await grantProjectAuthorization(projectPath, added, 4)
    await revokeProjectAuthorization(projectPath, known)

    const written: unknown = JSON.parse(await readFile(settingsPath, 'utf8'))
    expect(written).toEqual({
      preferences: { authorizationMode: 'ask-for-approval' },
      authorizationGrants: [newer, { ...added, grantedAt: 4 }],
    })
  })

  it('logs the grant it cannot read once for the file, not on every read', async () => {
    const { projectPath, settingsPath } = await projectWithNewerGrant()
    const skippedHere = () => warn.mock.calls.filter(([, data]) => data?.file === settingsPath)

    await listProjectAuthorizationGrants(projectPath)
    await listProjectAuthorizationGrants(projectPath)
    await loadProjectConfigStrict(projectPath)

    expect(skippedHere()).toEqual([[expect.any(String), { file: settingsPath, skipped: 1 }]])
  })
})
