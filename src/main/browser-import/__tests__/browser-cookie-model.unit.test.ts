import { describe, expect, it } from 'vitest'
import { cookieScope } from '../browser-cookie-model'

describe('cookie scope', () => {
  it.each([
    ['example.test', 'https://example.test/'],
    ['.example.test', 'https://example.test/'],
    ['127.0.0.1', 'https://127.0.0.1/'],
    ['::1', 'https://[::1]/'],
    ['::ffff:127.0.0.1', 'https://[::ffff:7f00:1]/'],
  ])('writes the host %s into the cookie URL', (host, url) => {
    expect(cookieScope(host, '/', true)?.url).toBe(url)
  })
})
