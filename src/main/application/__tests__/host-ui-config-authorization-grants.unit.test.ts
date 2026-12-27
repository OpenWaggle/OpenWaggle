/**
 * Saved approvals as the Session Host lists and revokes them for Settings, driven through
 * `dispatchHostUiRequest` against real files: the project's settings file and this machine's
 * approvals file in the Host's state folder.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
// The Session Host reads its own version from Electron's app for a feedback report.
vi.mock('electron', () => ({ app: { getVersion: () => '0.0.0-host' } }))

import { pullRequestScopeKey } from '@shared/types/pull-request-authorization'
import {
  createMachineAuthorizationGrantStore,
  MACHINE_AUTHORIZATION_GRANTS_FILE,
} from '../../adapters/machine-authorization-grant-store'
import { sessionHostStateRoot } from '../../boot/session-host-layout'
import {
  grantProjectAuthorization,
  listProjectAuthorizationGrants,
} from '../../config/project-config'
import { appPaths } from '../../host-shell/app-paths'
import {
  grantProjectAuthorizationOperation,
  revokeProjectAuthorizationOperation,
} from '../project-authorization-grant-operation'
import { dispatch, realProject } from './host-ui-config-dispatch.test-support'

const MCP_KEY = {
  requester: 'mcp',
  requesterId: 'server-a',
  capability: 'mcp.tool-call',
  resource: 'write',
}

/** This machine's approvals file, which `dispatch` has put in a bound Host state folder. */
function machineGrantsFile() {
  return path.join(sessionHostStateRoot(appPaths.userData()), MACHINE_AUTHORIZATION_GRANTS_FILE)
}

/** Writes this machine's file by hand, as a person editing it would, until the test ends. */
async function withHandWrittenMachineFile(text: string, test: () => Promise<void>) {
  await fs.mkdir(path.dirname(machineGrantsFile()), { recursive: true })
  await fs.writeFile(machineGrantsFile(), text)
  try {
    await test()
  } finally {
    await fs.rm(machineGrantsFile(), { force: true })
  }
}

describe('Authorization grants listed by the Session Host', () => {
  it('lists the grant the Host recorded in the project config', async () => {
    const projectPath = await realProject('host-config-grants-')
    await Effect.runPromise(grantProjectAuthorizationOperation(projectPath, MCP_KEY))

    await expect(dispatch('authorization-grants:list', [projectPath])).resolves.toEqual({
      grants: [expect.objectContaining({ requesterId: 'server-a', capability: 'mcp.tool-call' })],
    })
  })

  it("lists and revokes this machine's approvals alone with no project open", async () => {
    const projectPath = await realProject('host-config-machine-grants-')
    await Effect.runPromise(grantProjectAuthorizationOperation(projectPath, MCP_KEY))
    const machineKey = pullRequestScopeKey('comment', 'github.com/acme/app', 'github')
    await createMachineAuthorizationGrantStore(path.dirname(machineGrantsFile())).grant(machineKey)
    const listed = expect.objectContaining({ resource: machineKey.resource, place: 'machine' })
    await expect(dispatch('authorization-grants:list', [''])).resolves.toEqual({ grants: [listed] })

    await Effect.runPromise(revokeProjectAuthorizationOperation('', machineKey))
    await expect(dispatch('authorization-grants:list', [''])).resolves.toEqual({ grants: [] })
    await expect(dispatch('authorization-grants:list', [projectPath])).resolves.toEqual({
      grants: [expect.objectContaining({ place: 'project' })],
    })
  })

  // Regression: one list read both files, so a hand-edited machine file hid every project grant
  // from Settings, where they are revoked.
  it("lists the project's grants when this machine's file is not JSON, and leaves that file alone", async () => {
    const projectPath = await realProject('host-config-unreadable-machine-')
    await Effect.runPromise(grantProjectAuthorizationOperation(projectPath, MCP_KEY))
    const handWritten = '{ "grants": [ not json'

    await withHandWrittenMachineFile(handWritten, async () => {
      await expect(dispatch('authorization-grants:list', [projectPath])).resolves.toEqual({
        grants: [expect.objectContaining({ requesterId: 'server-a', place: 'project' })],
        machineUnreadable: true,
      })
      await expect(dispatch('authorization-grants:list', [''])).resolves.toEqual({
        grants: [],
        machineUnreadable: true,
      })
      expect(await fs.readFile(machineGrantsFile(), 'utf8')).toBe(handWritten)
    })
  })

  it("revokes an older build's pull request grant from the project file when this machine's file is not JSON", async () => {
    const projectPath = await realProject('host-config-older-pull-request-grant-')
    const olderGrant = pullRequestScopeKey('comment', 'github.com/acme/app', 'github')
    // Written as a build before the machine's approvals wrote it, past today's refusal.
    await grantProjectAuthorization(projectPath, olderGrant)
    const handWritten = 'not json at all'

    await withHandWrittenMachineFile(handWritten, async () => {
      await Effect.runPromise(revokeProjectAuthorizationOperation(projectPath, olderGrant))
      await expect(listProjectAuthorizationGrants(projectPath)).resolves.toEqual([])
      expect(await fs.readFile(machineGrantsFile(), 'utf8')).toBe(handWritten)
    })
  })

  it("fails a revoke that left this machine's approval in place, rather than report it gone", async () => {
    const projectPath = await realProject('host-config-unrevoked-machine-grant-')
    const machineKey = pullRequestScopeKey('comment', 'github.com/acme/app', 'github')

    await withHandWrittenMachineFile('not json at all', async () => {
      await expect(
        Effect.runPromise(revokeProjectAuthorizationOperation(projectPath, machineKey)),
      ).rejects.toThrow()
    })
  })
})
