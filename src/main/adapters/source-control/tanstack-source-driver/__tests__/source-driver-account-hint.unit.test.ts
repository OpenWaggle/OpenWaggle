import { describe, expect, it } from 'vitest'
import { createTanstackSourceChangeRequests } from '../tanstack-source-change-requests'
import { fakeCredentials, fakeSource, HOST, refusal, T0, TARGET, TOKEN } from './source-fake-server'

/*
 * source-driver-failure.ts `accessHint`, issue #702 story 5. A 403 or 404 from TanStack Source
 * named the credential ("the src CLI's sign-in") but not how to use another account, and a read
 * on the CLI's active account never said which remembered account it stood in for, while GitHub's
 * refusals say both (`providerCredentialAccessHint`). Source's words are its own JSON `error`.
 */

const SETTINGS = 'Settings > Connections > Source control'
const HIDDEN = `TanStack Source at ${HOST} could not find it, or the account cannot see it. Source said: Repository not found.`

function driverAs(credential: Parameters<typeof fakeCredentials>[0]) {
  const server = fakeSource([refusal(404, 'Repository not found')])
  return createTanstackSourceChangeRequests({
    fetch: server.fetch,
    credentialFor: fakeCredentials(credential).credentialFor,
    onUnauthorized: () => undefined,
    now: () => T0,
  }).driver
}

describe('a TanStack Source refusal of access', () => {
  it.each([
    {
      source: 'the src account',
      credential: {},
      hint: `OpenWaggle used the src account mona for ${HOST}. If another account can see it, pick that account in ${SETTINGS}.`,
    },
    // A read on the active account says which remembered account it stood in for.
    {
      source: 'the active account in place of the remembered one',
      credential: { fellBackFrom: 'mona-acme' },
      hint: `OpenWaggle used the src account mona for ${HOST}. The account picked for this repository, mona-acme, has no src sign-in on this computer: sign it in with src to use it. If another account can see it, pick that account in ${SETTINGS}.`,
    },
    {
      source: 'a saved token',
      credential: { source: 'settings' as const },
      hint: `OpenWaggle used the token saved in Settings for ${HOST} (account mona), which comes before any src account. If another account can see it, replace the token in ${SETTINGS}.`,
    },
    {
      source: 'SRC_TOKEN',
      credential: { source: 'environment' as const, environmentVariable: 'SRC_TOKEN' as const },
      hint: `OpenWaggle used SRC_TOKEN from the Session Host's environment for ${HOST} (account mona), which outranks the account picked for this repository in ${SETTINGS}. If another account can see it, change or unset SRC_TOKEN.`,
    },
  ])('names $source and how to use another account', async ({ credential, hint }) => {
    const read = await driverAs(credential).defaultBranch?.(TARGET)
    expect(read).toEqual({ ok: false, code: 'not-found', message: `${HIDDEN} ${hint}` })
    expect(JSON.stringify(read)).not.toContain(TOKEN)
  })

  it('names the account on a 403 too', async () => {
    const server = fakeSource([refusal(403, 'You do not have access')])
    const { driver } = createTanstackSourceChangeRequests({
      fetch: server.fetch,
      credentialFor: fakeCredentials().credentialFor,
      onUnauthorized: () => undefined,
      now: () => T0,
    })
    expect(await driver.defaultBranch?.(TARGET)).toMatchObject({
      ok: false,
      code: 'forbidden',
      message: expect.stringContaining(`OpenWaggle used the src account mona for ${HOST}.`),
    })
  })
})
