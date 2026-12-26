import { describe, expect, it, vi } from 'vitest'
import {
  createTanstackSourceTokenLogin,
  type TokenCheckFetch,
} from '../tanstack-source-token-login'

const UNAUTHORIZED = 401
const SERVER_ERROR = 500

function replying(status: number, body: unknown) {
  return vi.fn<TokenCheckFetch>(async () => Response.json(body, { status }))
}

describe("TanStack Source's token check", () => {
  it('asks GET /api/v1/user of the host, follows no redirect, and names the login', async () => {
    const fetch = replying(200, { id: 'u1', username: 'jdoe', email: 'j@acme.io' })

    await expect(
      createTanstackSourceTokenLogin(fetch)('forge.acme.io', 'src_token'),
    ).resolves.toEqual({ ok: true, login: 'jdoe' })
    expect(fetch).toHaveBeenCalledWith(
      'https://forge.acme.io/api/v1/user',
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer src_token' }),
        redirect: 'error',
      }),
    )
  })

  it('says a refused token is unknown, revoked or expired, and never repeats it', async () => {
    const refused = await createTanstackSourceTokenLogin(replying(UNAUTHORIZED, {}))(
      'source.tanstack.com',
      'src_token',
    )

    expect(refused).toEqual({ ok: false, message: 'This token is unknown, revoked or expired.' })
  })

  it('says the host did not name the account for any other answer', async () => {
    await expect(
      createTanstackSourceTokenLogin(replying(SERVER_ERROR, {}))('forge.acme.io', 'src_token'),
    ).resolves.toEqual({
      ok: false,
      message: 'forge.acme.io did not say whose token this is (500).',
    })
  })
})
