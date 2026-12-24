import { request } from 'node:http'
import { afterEach, expect, it } from 'vitest'
import { type ForwardProxy, startForwardProxy } from '../forward-proxy'

let proxy: ForwardProxy | undefined

afterEach(async () => {
  await proxy?.close()
})

const BAD_REQUEST = 400

// A request in origin form (`GET /path`) is not one for a proxy; it must not crash the test proxy.
it('answers 400 to a request that names no absolute URL, and keeps serving', async () => {
  proxy = await startForwardProxy()
  const port = proxy.port
  const status = () =>
    new Promise<number | undefined>((resolve, reject) => {
      request({ host: '127.0.0.1', port, path: '/relative' }, (response) => {
        response.resume()
        resolve(response.statusCode)
      })
        .on('error', reject)
        .end()
    })

  expect(await status()).toBe(BAD_REQUEST)
  expect(await status()).toBe(BAD_REQUEST)
  expect(proxy.forwarded).toEqual([])
})
