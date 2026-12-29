import * as Redacted from 'effect/Redacted'
import { describe, expect, it, vi } from 'vitest'
import { tanstackSourceCredentialFor } from '../change-request-provider-runtime'
import type { ProviderCredentialRequest, ProviderCredentialResult } from '../provider-credential'

const TOKEN = 'test-token-value'
const HOST = 'source.tanstack.com'
const REPOSITORY = {
  provider: 'tanstack-source',
  host: HOST,
  owner: 'acme',
  repository: 'app',
} as const

const ATTENTION = {
  kind: 'not-signed-in',
  provider: 'tanstack-source',
  host: HOST,
  cli: 'src',
  environmentTokenIgnored: false,
  ignoredTokenVariables: [],
} as const

function resolving(result: ProviderCredentialResult) {
  const asked: ProviderCredentialRequest[] = []
  const resolve = vi.fn(async (request: ProviderCredentialRequest) => {
    asked.push(request)
    return result
  })
  return { resolve, asked }
}

function credential(source: 'settings' | 'environment' | 'cli', variable: string | null) {
  const result: ProviderCredentialResult = {
    ok: true,
    credential: {
      provider: 'tanstack-source',
      host: HOST,
      token: Redacted.make(TOKEN),
      source,
      account: source === 'cli' ? 'jdoe' : null,
      environmentVariable: variable,
      fellBackFrom: null,
    },
  }
  return result
}

describe("the TanStack Source driver's credential", () => {
  it('asks the resolver for tanstack-source with the operation and repository', async () => {
    const { resolve, asked } = resolving(credential('cli', null))

    const answer = await tanstackSourceCredentialFor(resolve)({
      host: HOST,
      repository: REPOSITORY,
      operation: 'write',
    })

    expect(asked).toEqual([
      { provider: 'tanstack-source', host: HOST, operation: 'write', repository: 'acme/app' },
    ])
    expect(answer).toEqual({ ok: true, token: TOKEN, account: 'jdoe', source: 'cli' })
  })

  // Issue #702 story 5: a 403 or 404 says which remembered account a read stood in for.
  it('passes on the remembered account a read on the active src account stood in for', async () => {
    const fellBack = credential('cli', null)
    const { resolve } = resolving(
      fellBack.ok
        ? { ...fellBack, credential: { ...fellBack.credential, fellBackFrom: 'jdoe-acme' } }
        : fellBack,
    )

    const answer = await tanstackSourceCredentialFor(resolve)({
      host: HOST,
      repository: REPOSITORY,
      operation: 'read',
    })

    expect(answer).toMatchObject({ ok: true, account: 'jdoe', fellBackFrom: 'jdoe-acme' })
  })

  it('names SRC_TOKEN, and learns the account of an environment token', async () => {
    const { resolve } = resolving(credential('environment', 'SRC_TOKEN'))
    const nameToken = vi.fn(async () => 'jdoe')

    const answer = await tanstackSourceCredentialFor(
      resolve,
      nameToken,
    )({
      host: HOST,
      repository: null,
      operation: 'read',
    })

    expect(nameToken).toHaveBeenCalledWith(HOST, TOKEN)
    expect(answer).toEqual({
      ok: true,
      token: TOKEN,
      account: 'jdoe',
      source: 'environment',
      environmentVariable: 'SRC_TOKEN',
    })
  })

  it("keeps the resolver's message and attention when it has no credential", async () => {
    const { resolve } = resolving({
      ok: false,
      code: 'not-authenticated',
      message: 'Sign in with src auth login.',
      attention: ATTENTION,
      source: null,
      account: null,
    })

    await expect(
      tanstackSourceCredentialFor(resolve)({ host: HOST, repository: null, operation: 'read' }),
    ).resolves.toEqual({
      ok: false,
      code: 'not-authenticated',
      message: 'Sign in with src auth login.',
      attention: ATTENTION,
    })
  })
})
