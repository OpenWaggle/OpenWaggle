import { safeDecodeUnknown } from '@shared/schema'
import { sourceControlConfigureRequestSchema } from '@shared/schemas/source-control'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { sourceControlCliForProvider } from '@shared/types/source-control'
import { buildHostedChangeRequestUrl } from '@shared/utils/change-request-browser-url'
import { changeRequestWebUrl } from '@shared/utils/change-request-url'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { describe, expect, it } from 'vitest'
import { getSourceControlProvider } from '../../../adapters/source-control'
import { resolveRepositoryChangeRequestIdentity } from '../../../adapters/source-control/repository-context'
import { resolveChangeRequestIdentity } from '../../git/change-request-identity'
import { serviceWith } from './change-request-service-fixtures'

/*
 * TanStack Source as the third provider id (#702 pull request 5). Each place that read "not
 * GitHub, so GitLab" now names it: its CLI, its words, its addresses, and a read OpenWaggle has
 * no driver for yet.
 */

const SOURCE: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.tanstack.com',
  owner: 'acme',
  repository: 'app',
}

describe('TanStack Source as a provider id', () => {
  // source-control.ts: `provider === 'github' ? 'gh' : 'glab'`.
  it('has its own CLI and words', () => {
    expect(sourceControlCliForProvider('tanstack-source')).toBe('src')
    expect(getChangeRequestTerminology('tanstack-source')).toEqual({
      shortLabel: 'PR',
      singular: 'pull request',
      plural: 'pull requests',
      providerName: 'TanStack Source',
    })
  })

  // change-request-service-registry.ts: `has no source-control driver for "tanstack-source"`.
  it('answers a read with no driver by naming the host', async () => {
    const { service } = serviceWith([])

    expect(await service.detail({ repository: SOURCE, number: 7 })).toEqual({
      ok: false,
      code: 'unsupported',
      message: 'OpenWaggle cannot read TanStack Source requests on source.tanstack.com yet.',
    })
  })

  // repository-context.ts and change-request-identity.ts looked for `/-/merge_requests/`.
  it("finds a request's number under the repository's `@` path", () => {
    const url = 'https://source.tanstack.com/@acme/app/pull/7'

    expect(changeRequestWebUrl(SOURCE, 7)).toBe(url)
    expect(resolveRepositoryChangeRequestIdentity(SOURCE, url)).toEqual({ reference: '7', url })
    expect(
      resolveRepositoryChangeRequestIdentity(
        SOURCE,
        'https://source.tanstack.com/@ACME/App/pull/7',
      ),
    ).toMatchObject({ reference: '7' })
    expect(
      resolveChangeRequestIdentity(
        'https://source.tanstack.com/@acme/app.git',
        'tanstack-source',
        url,
      ),
    ).toEqual({ reference: '7', url })
  })

  // change-request-browser-url.ts built a GitLab address; index.ts built a glab adapter.
  it('builds no GitLab address and no CLI adapter for it', () => {
    const payload = { title: 'Add', body: '', baseRef: 'main', headRef: 'feature', draft: false }

    expect(
      buildHostedChangeRequestUrl(
        'tanstack-source',
        'https://source.tanstack.com/@acme/app',
        payload,
        true,
      ),
    ).toBeNull()
    expect(getSourceControlProvider('tanstack-source', SOURCE)).toBeNull()
  })

  // schemas/source-control.ts took only 'github' and 'gitlab'.
  it('can be chosen for a host', () => {
    const choice = { kind: 'set-host-provider', host: 'forge.acme.io', provider: 'tanstack-source' }

    expect(safeDecodeUnknown(sourceControlConfigureRequestSchema, choice).success).toBe(true)
  })
})
