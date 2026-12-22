import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { finishedShellCommand } from '../linked-change-request-shell-events'
import {
  linkBranchChangeRequest,
  linkChangeRequest,
  linkShellCreatedChangeRequests,
  listSessionLinkedChangeRequests,
  unlinkChangeRequest,
} from '../linked-change-requests'
import {
  CHECKOUT,
  linkedUrls,
  REQUEST_URL,
  runLinks,
  useLinkDatabase,
  WORKTREE,
} from './linked-change-requests.test-support'

describe('Linked change request sources', () => {
  useLinkDatabase()

  it('links the branch request to the Session in that worktree only, with what the lookup read', async () => {
    await runLinks(
      linkBranchChangeRequest({
        workingPath: WORKTREE,
        changeRequest: {
          title: 'Add links',
          url: REQUEST_URL,
          baseRef: 'main',
          headRef: 'feature',
          state: 'draft',
        },
      }),
    )
    // A shared checkout can be switched by anyone, so its Sessions get nothing.
    await runLinks(
      linkBranchChangeRequest({
        workingPath: CHECKOUT,
        changeRequest: {
          title: 'Other',
          url: 'https://github.com/o/r/pull/13',
          baseRef: 'main',
          headRef: 'other',
          state: 'open',
        },
      }),
    )
    const [link] = await runLinks(listSessionLinkedChangeRequests(SessionId('worker')))

    expect(link).toMatchObject({
      source: 'branch',
      snapshot: { title: 'Add links', state: 'draft', headRef: 'feature', baseRef: 'main' },
    })
    expect(await linkedUrls('local')).toEqual([])
  })

  it('keeps a link the person dismissed away from the branch, until someone links it again', async () => {
    const branch = {
      workingPath: WORKTREE,
      changeRequest: {
        title: 'T',
        url: REQUEST_URL,
        baseRef: 'main',
        headRef: 'f',
        state: 'open' as const,
      },
    }
    await runLinks(linkBranchChangeRequest(branch))
    const unlinked = await runLinks(unlinkChangeRequest(SessionId('worker'), { url: REQUEST_URL }))
    await runLinks(linkBranchChangeRequest(branch))
    const afterBranch = await linkedUrls('worker')
    const relinked = await runLinks(
      linkChangeRequest(SessionId('worker'), { url: REQUEST_URL }, 'person'),
    )

    expect(unlinked).toEqual({ status: 'unlinked' })
    expect(afterBranch).toEqual([])
    expect(relinked).toMatchObject({ status: 'linked', link: { source: 'person' } })
    expect(await linkedUrls('worker')).toEqual([REQUEST_URL])
  })

  it('links what a shell command created from its tool result', async () => {
    const finished = finishedShellCommand({
      kind: 'session-transport',
      sessionId: 'other',
      event: {
        type: 'tool_execution_end',
        toolCallId: 'call-1',
        toolName: 'bash',
        args: { command: 'gh pr create --fill' },
        result: { content: [{ type: 'text', text: `${REQUEST_URL}\n` }] },
        isError: false,
        timestamp: 1,
      },
    })
    if (!finished) throw new Error('The shell command was not read.')
    await runLinks(
      linkShellCreatedChangeRequests(
        SessionId(finished.sessionId),
        finished.command,
        finished.output,
      ),
    )

    expect(await runLinks(listSessionLinkedChangeRequests(SessionId('other')))).toMatchObject([
      { source: 'shell-command', identity: { url: REQUEST_URL } },
    ])
  })
})
