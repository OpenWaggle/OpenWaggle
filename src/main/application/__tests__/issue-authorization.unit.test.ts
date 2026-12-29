import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  type AgentAuthorizationScopeKey,
  ISSUE_REQUESTER_ID,
} from '@shared/types/agent-authorization-grants'
import { authorizationCapabilityLabel } from '@shared/types/agent-authorization-labels'
import {
  pullRequestApprovalChoices,
  pullRequestResourceLabel,
} from '@shared/types/pull-request-authorization'
import { afterEach, describe, expect, it } from 'vitest'
import { pullRequestGrants } from '../../adapters/pi/pull-request-tools/pull-request-tool-grants'
import { grantForProject } from '../agent-authorization-grants'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('openwaggle:issues authorization labels and machine-only standing grants', () => {
  const editKey: AgentAuthorizationScopeKey = {
    requester: 'Issues',
    requesterId: ISSUE_REQUESTER_ID,
    capability: 'actions.execute',
    resource: 'edit:github.com/acme/widgets#42',
  }

  it('labels issue capabilities and resources cleanly without falling back to project actions', () => {
    expect(authorizationCapabilityLabel(editKey)).toBe('Change an issue')
    expect(pullRequestResourceLabel(editKey)).toBe('Edit acme/widgets #42')
    const choices = pullRequestApprovalChoices(editKey)
    expect(choices?.session).toBe(true)
    expect(choices?.standing?.key.resource).toBe('edit:github.com/acme/widgets')
    expect(choices?.standing?.label).toBe(
      'Always allow issue edits in acme/widgets on this machine',
    )
    expect(choices?.standing && pullRequestResourceLabel(choices.standing.key, true)).toBe(
      'Issue edits in acme/widgets',
    )
  })

  it('refuses project-file grants and stores standing issue grants on the machine store only', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-issue-grants-'))
    tempDirs.push(dir)

    await expect(grantForProject(dir, editKey)).rejects.toThrow(/this machine/u)

    const grants = pullRequestGrants(dir)
    const closeKey: AgentAuthorizationScopeKey = {
      requester: 'Issues',
      requesterId: ISSUE_REQUESTER_ID,
      capability: 'actions.execute',
      resource: 'close:github.com/acme/widgets#42',
    }
    await grants.keep('project', 'session-1', closeKey, () => undefined)

    const reopenKey: AgentAuthorizationScopeKey = {
      ...closeKey,
      resource: 'reopen:github.com/acme/widgets#99',
    }
    await expect(grants.find(reopenKey, [])).resolves.toMatchObject({
      source: 'machine',
      grant: {
        requesterId: ISSUE_REQUESTER_ID,
        resource: 'close-or-reopen:github.com/acme/widgets',
      },
    })
    // A close/reopen standing grant must never cover an edit write.
    await expect(grants.find(editKey, [])).resolves.toBeUndefined()
  })
})
