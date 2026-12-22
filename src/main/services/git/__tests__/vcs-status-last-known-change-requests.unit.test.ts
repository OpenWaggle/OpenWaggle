import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { describe, expect, it } from 'vitest'
import {
  type ChangeRequestLookup,
  NO_OPEN_CHANGE_REQUEST,
} from '../../../services/source-control/fork-change-requests'
import {
  type FoundChangeRequest,
  installFoundChangeRequestListener,
} from '../../../services/source-control/found-change-request-listener'
import { type ChangeRequestLookupScope, settleChangeRequest } from '../vcs-status-source-control'

const ORIGIN: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'me',
  repository: 'app',
}
const PARENT: SourceControlRepositoryIdentity = { ...ORIGIN, owner: 'acme' }
const OTHER_ORIGIN: SourceControlRepositoryIdentity = { ...ORIGIN, owner: 'someone-else' }
const REMOTE = { name: 'origin', url: 'git@github.com:me/app.git' }
const REQUEST = {
  title: 'Add the thing',
  url: 'https://github.com/acme/app/pull/7',
  baseRef: 'main',
  headRef: 'feature',
  state: 'open' as const,
}
const FOUND_STATE = {
  ...NO_OPEN_CHANGE_REQUEST,
  changeRequest: REQUEST,
  changeRequestAccount: 'me',
}

function scope(workingPath: string, remote = REMOTE) {
  return { workingPath, refName: 'feature', remote } satisfies ChangeRequestLookupScope
}

function found(holder: SourceControlRepositoryIdentity) {
  const lookup: ChangeRequestLookup = { kind: 'found', state: FOUND_STATE, origin: ORIGIN, holder }
  return lookup
}

function failed(origin: SourceControlRepositoryIdentity | null = ORIGIN) {
  const lookup: ChangeRequestLookup = {
    kind: 'failed',
    state: NO_OPEN_CHANGE_REQUEST,
    probed: {},
    origin,
  }
  return lookup
}

const FORK_FAILED: ChangeRequestLookup = {
  kind: 'fork-failed',
  state: NO_OPEN_CHANGE_REQUEST,
  probed: {},
  origin: ORIGIN,
}

describe('remembered change requests', () => {
  it('keeps a request through a lookup that failed in passing', () => {
    settleChangeRequest(scope('/kept'), found(ORIGIN))

    expect(settleChangeRequest(scope('/kept'), failed())).toMatchObject({ changeRequest: REQUEST })
    expect(settleChangeRequest(scope('/kept'), failed(null))).toMatchObject({
      changeRequest: REQUEST,
    })
  })

  // Issue #541: the request was keyed by working tree and branch only.
  it('never lends the old remote its request after the primary remote changed', () => {
    settleChangeRequest(scope('/moved'), found(ORIGIN))
    const moved = { name: 'origin', url: 'git@github.com:someone-else/app.git' }

    expect(settleChangeRequest(scope('/moved', moved), failed(null))).toMatchObject({
      changeRequest: null,
    })
    expect(
      settleChangeRequest(scope('/renamed', { ...REMOTE, name: 'fork' }), failed()),
    ).toMatchObject({ changeRequest: null })
  })

  it("never lends a request from another repository behind the same remote's address", () => {
    settleChangeRequest(scope('/repointed'), found(ORIGIN))

    expect(settleChangeRequest(scope('/repointed'), failed(OTHER_ORIGIN))).toMatchObject({
      changeRequest: null,
    })
  })

  // Issue #541: the origin's "no request" is sure, so a request it held was merged or closed.
  it('believes the origin when only its fork parent could not be asked', () => {
    settleChangeRequest(scope('/origin-held'), found(ORIGIN))

    expect(settleChangeRequest(scope('/origin-held'), FORK_FAILED)).toMatchObject({
      changeRequest: null,
    })
  })

  it('keeps a request held by the fork parent when the parent could not be asked', () => {
    settleChangeRequest(scope('/parent-held'), found(PARENT))

    expect(settleChangeRequest(scope('/parent-held'), FORK_FAILED)).toMatchObject({
      changeRequest: REQUEST,
    })
  })

  it('forgets the request once an answer says there is none', () => {
    settleChangeRequest(scope('/answered'), found(PARENT))
    settleChangeRequest(scope('/answered'), { kind: 'answered', state: NO_OPEN_CHANGE_REQUEST })

    expect(settleChangeRequest(scope('/answered'), FORK_FAILED)).toMatchObject({
      changeRequest: null,
    })
  })

  // Linked change requests: only a found request is linked; "none" and a passing failure unlink nothing.
  it('reports a found request to the Host, and nothing for an answer or a failed lookup', () => {
    const reported: FoundChangeRequest[] = []
    const release = installFoundChangeRequestListener((found) => reported.push(found))
    settleChangeRequest(scope('/reported'), found(PARENT))
    settleChangeRequest(scope('/reported'), failed())
    settleChangeRequest(scope('/reported'), { kind: 'answered', state: NO_OPEN_CHANGE_REQUEST })
    release()

    expect(reported).toEqual([
      { workingPath: '/reported', refName: 'feature', changeRequest: REQUEST },
    ])
  })
})
