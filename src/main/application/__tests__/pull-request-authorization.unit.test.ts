import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import type { AgentAuthorizationScopeKey } from '@shared/types/agent-authorization-grants'
import { SessionId } from '@shared/types/brand'
import { pullRequestScopeKey } from '@shared/types/pull-request-authorization'
import type { AgentTransportEvent } from '@shared/types/stream'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createMachineAuthorizationGrantStore,
  MACHINE_AUTHORIZATION_GRANTS_FILE,
} from '../../adapters/machine-authorization-grant-store'
import {
  atHead,
  requestWrite,
} from '../../adapters/pi/pull-request-tools/pull-request-tool-authorize'
import type { ResolvedPullRequest } from '../../adapters/pi/pull-request-tools/pull-request-tool-context'
import { sessionHostStateRoot } from '../../boot/session-host-layout'
import { grantProjectAuthorization } from '../../config/project-config'
import { appPaths } from '../../host-shell/app-paths'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { listGrantsForMachine, revokeForProject } from '../agent-authorization-grants'
import { clearSessionGrants } from '../agent-session-authorization-grants'
import { requestAuthorization } from '../agent-authorization-request'
import {
  clearAgentLoopInteractionBrokerForTests,
  submitAgentLoopInteractionResponse,
} from '../agent-loop-interaction-broker'

const sessionId = SessionId('pull-request-session')
const runId = 'pull-request-run'
const REPOSITORY = 'github.com/OpenWaggle/OpenWaggle'
const HEAD = 'a'.repeat(40)
const NEXT_HEAD = 'b'.repeat(40)
const POLL_MS = 5

let interactions = 0

function raise(key: AgentAuthorizationScopeKey, projectPath: string) {
  const emitted: AgentTransportEvent[] = []
  interactions += 1
  const interactionId = `interaction-${String(interactions)}`
  const pending = requestAuthorization({
    sessionId,
    runId,
    projectPath,
    title: 'Allow a pull request change?',
    message: 'The agent wants to change a pull request.',
    scopeKey: key,
    resolveAuthorizationMode: async () => 'ask-for-approval',
    onEvent: (event) => emitted.push(event),
    runSignal: new AbortController().signal,
    newInteractionId: () => interactionId,
  })
  return { emitted, pending, interactionId }
}

function respond(interactionId: string, accepted: boolean, scope?: 'session' | 'project') {
  submitAgentLoopInteractionResponse(
    {
      sessionId,
      runId,
      interactionId,
      kind: 'confirm',
      response: { kind: 'confirm', accepted, ...(scope ? { scope } : {}) },
    },
    { respondent: 'person' },
  )
}

/** True when a kept approval let the write through; false when the person was asked. */
async function covered(key: AgentAuthorizationScopeKey, projectPath: string) {
  const { emitted, pending, interactionId } = raise(key, projectPath)
  let settled = false
  void pending.then(() => {
    settled = true
  })
  while (!settled && emitted.length === 0) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  if (emitted.length === 0) return pending
  respond(interactionId, false)
  await pending
  return false
}

/** Asks, and answers with an approval of `scope`. */
async function approve(
  key: AgentAuthorizationScopeKey,
  projectPath: string,
  scope: 'session' | 'project',
) {
  const { emitted, pending, interactionId } = raise(key, projectPath)
  while (emitted.length === 0) await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  respond(interactionId, true, scope)
  await expect(pending).resolves.toBe(true)
}

/** This machine's file as another process (a CLI call, the next Host) opens it. */
function anotherProcessStore() {
  return createMachineAuthorizationGrantStore(sessionHostStateRoot(appPaths.userData()))
}

function onRequest(write: Parameters<typeof pullRequestScopeKey>[0], target: string) {
  return pullRequestScopeKey(write, target, 'github')
}

describe('approving the pull request tools', () => {
  beforeEach(() => {
    clearAgentLoopInteractionBrokerForTests()
    clearSessionGrants()
  })

  afterEach(async () => {
    await rm(
      path.join(sessionHostStateRoot(appPaths.userData()), MACHINE_AUTHORIZATION_GRANTS_FILE),
      {
        force: true,
      },
    )
  })

  it('keeps "Always allow" for a comment on this machine, for that action in that repository', async () => {
    const projectPath = await temporaryTestDirectory('pull-request-project-')

    await approve(onRequest('comment', `${REPOSITORY}#12`), projectPath, 'project')

    // Never in the project's settings file, which teammates pull.
    expect(await readdir(projectPath)).toEqual([])
    await expect(covered(onRequest('comment', `${REPOSITORY}#13`), projectPath)).resolves.toBe(true)
    await expect(covered(onRequest('edit', `${REPOSITORY}#12`), projectPath)).resolves.toBe(false)
    await expect(
      covered(onRequest('comment', 'github.com/OpenWaggle/homebrew-tap#12'), projectPath),
    ).resolves.toBe(false)
    await expect(
      covered(onRequest('merge', `${REPOSITORY}#12@${HEAD}`), projectPath),
    ).resolves.toBe(false)
    await expect(listGrantsForMachine()).resolves.toEqual([
      expect.objectContaining({ resource: `comment:${REPOSITORY}` }),
    ])
  })

  it('does not apply a pull request approval kept in the project file', async () => {
    const projectPath = await temporaryTestDirectory('pull-request-project-')
    const comment = onRequest('comment', `${REPOSITORY}#12`)
    await grantProjectAuthorization(projectPath, comment)

    await expect(covered(comment, projectPath)).resolves.toBe(false)
  })

  it('holds a session approval of a merge for the head it was given for only', async () => {
    const projectPath = await temporaryTestDirectory('pull-request-project-')
    const request = fromPartial<ResolvedPullRequest>({
      target: {
        repository: { host: 'github.com', owner: 'OpenWaggle', repository: 'OpenWaggle' },
        number: 12,
      },
    })
    // Keyed as the merge tool keys it.
    const mergeAt = (head: string) => {
      const write = atHead(requestWrite(request, 'merge', 'merge OpenWaggle/OpenWaggle#12'), head)
      return pullRequestScopeKey(write.grant, write.resource, write.provider)
    }

    await approve(mergeAt(HEAD), projectPath, 'session')

    await expect(covered(mergeAt(HEAD), projectPath)).resolves.toBe(true)
    await expect(covered(mergeAt(NEXT_HEAD), projectPath)).resolves.toBe(false)
    // A merge key with no head is never kept for the session.
    const unpinned = onRequest('merge', `${REPOSITORY}#12`)
    await approve(unpinned, projectPath, 'session')
    await expect(covered(unpinned, projectPath)).resolves.toBe(false)
  })

  it('never lets an approval of a request through on a kept grant, even one written by hand', async () => {
    const projectPath = await temporaryTestDirectory('pull-request-project-')
    const approval = onRequest('approve', `${REPOSITORY}#12`)
    await anotherProcessStore().grant(approval)
    await anotherProcessStore().grant(onRequest('approve', REPOSITORY))

    await expect(covered(approval, projectPath)).resolves.toBe(false)
    // A session or standing answer, from a client that offered one anyway, allows it once only.
    await approve(approval, projectPath, 'session')
    await approve(approval, projectPath, 'project')
    await expect(covered(approval, projectPath)).resolves.toBe(false)
    await expect(listGrantsForMachine()).resolves.toHaveLength(2)
  })

  it('reads the file on every ask, so another process sees a grant kept or revoked', async () => {
    const projectPath = await temporaryTestDirectory('pull-request-project-')
    const comment = onRequest('comment', `${REPOSITORY}#12`)
    await expect(covered(comment, projectPath)).resolves.toBe(false)

    await anotherProcessStore().grant(onRequest('comment', REPOSITORY))
    await expect(covered(comment, projectPath)).resolves.toBe(true)

    await revokeForProject(projectPath, onRequest('comment', REPOSITORY))
    await expect(anotherProcessStore().list()).resolves.toEqual([])
    await expect(covered(comment, projectPath)).resolves.toBe(false)
  })

  it('keeps a GitLab approval in merge request words, and finds one kept in pull request words', async () => {
    const projectPath = await temporaryTestDirectory('pull-request-project-')
    const gitlab = (target: string) => pullRequestScopeKey('comment', target, 'gitlab')
    // Kept before the card named the host's noun: the same key, under the old display name.
    await anotherProcessStore().grant(
      pullRequestScopeKey('comment', 'gitlab.com/acme/app', 'github'),
    )

    await expect(covered(gitlab('gitlab.com/acme/app#3'), projectPath)).resolves.toBe(true)

    await approve(gitlab('gitlab.com/acme/web#4'), projectPath, 'project')
    await expect(listGrantsForMachine()).resolves.toContainEqual(
      expect.objectContaining({
        requester: 'Merge requests',
        resource: 'comment:gitlab.com/acme/web',
      }),
    )
  })

  it("keys a GitLab group's nested project by its whole path on a host with a port", async () => {
    const projectPath = await temporaryTestDirectory('pull-request-project-')
    const host = 'gitlab.example.com:8443'
    const comment = (target: string) => pullRequestScopeKey('comment', target, 'gitlab')

    await approve(comment(`${host}/group/sub/project#7`), projectPath, 'project')

    await expect(listGrantsForMachine()).resolves.toEqual([
      expect.objectContaining({ resource: `comment:${host}/group/sub/project` }),
    ])
    await expect(covered(comment(`${host}/group/sub/project#8`), projectPath)).resolves.toBe(true)
    // The parent group, a sibling and the same path on the host without its port are others.
    await expect(covered(comment(`${host}/group/project#8`), projectPath)).resolves.toBe(false)
    await expect(covered(comment(`${host}/group/sub/other#8`), projectPath)).resolves.toBe(false)
    await expect(
      covered(comment('gitlab.example.com/group/sub/project#8'), projectPath),
    ).resolves.toBe(false)
  })

  it('keeps one owner/repository on two hosts apart', async () => {
    const projectPath = await temporaryTestDirectory('pull-request-project-')

    await approve(onRequest('comment', 'github.com/acme/app#1'), projectPath, 'project')
    await approve(onRequest('merge', `git.acme.io/acme/app#2@${HEAD}`), projectPath, 'session')

    await expect(
      covered(onRequest('comment', 'git.acme.io/acme/app#1'), projectPath),
    ).resolves.toBe(false)
    await expect(
      covered(onRequest('merge', `github.com/acme/app#2@${HEAD}`), projectPath),
    ).resolves.toBe(false)
    await expect(covered(onRequest('comment', 'github.com/acme/app#3'), projectPath)).resolves.toBe(
      true,
    )
    await expect(
      covered(onRequest('merge', `git.acme.io/acme/app#2@${HEAD}`), projectPath),
    ).resolves.toBe(true)
  })
})
