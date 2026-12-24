import { describe, expect, it } from 'vitest'
import { imageAddressIn, imageHostAllowed } from '../github-driver-image-address'

/* Which address the Host fetches for an image a description shows (ADR 0108, #743 review). */

describe('the hosts an image may come from', () => {
  // github-driver-image-address.ts compared the host name alone, so a port or credentials passed.
  it.each([
    ['github.com', 'https://camo.githubusercontent.com/x', true],
    ['github.com', 'https://camo.githubusercontent.com:443/x', true],
    ['github.com', 'https://camo.githubusercontent.com:8443/x', false],
    ['github.com', 'https://u:p@camo.githubusercontent.com/x', false],
    ['github.com', 'https://u@camo.githubusercontent.com/x', false],
    ['github.com', 'https://evil.example/x', false],
    ['ghe.corp', 'https://media.ghe.corp/x', true],
    ['ghe.corp', 'https://evil.ghe.corp:6379/x', false],
    ['ghe.corp', 'https://:secret@ghe.corp/x', false],
  ])('on %s, %s is %s', (host, address, allowed) => {
    expect(imageHostAllowed(host)(new URL(address))).toBe(allowed)
  })
})

describe('the image of an item that the Markdown names', () => {
  const SIGNED = 'https://private-user-images.githubusercontent.com/1/2-0a1b2c3d-4e5f.png?jwt=token'
  const SOURCE = 'https://github.com/user-attachments/assets/0a1b2c3d-4e5f'

  // decodeURIComponent threw on a malformed escape and the whole lookup failed.
  it('finds the image past another whose address has a malformed escape', () => {
    const html = `<img src="https://camo.githubusercontent.com/bad%E0%A4%A"><img src="${SIGNED}">`

    expect(imageAddressIn(html, SOURCE)).toBe(SIGNED)
  })

  it('reads a source whose own address has a malformed escape', () => {
    const source = 'https://github.com/user-attachments/assets/bad%E0%A4%A'
    const html = `<img src="https://camo.githubusercontent.com/x" data-canonical-src="${source}">`

    expect(imageAddressIn(html, source)).toBe('https://camo.githubusercontent.com/x')
  })
})
