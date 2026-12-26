import { describe, expect, it } from 'vitest'
import { data, githubDriver, graphqlBody, TARGET } from './github-driver-fixtures'

/* An image of a description or comment, fetched for the Pull requests page (ADR 0108). */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')
const MEGABYTE = 1024 * 1024
const LONG_BODY_MEGABYTES = 64
const SIGNED = 'https://private-user-images.githubusercontent.com/1/2-'

/** An attachment as the Markdown names it, and the signed copy `bodyHTML` shows. */
function attachment(id: string) {
  return {
    source: `https://github.com/user-attachments/assets/${id}`,
    signed: `${SIGNED}${id}.png?jwt=a.b.c&amp;x=1`,
    fetched: `${SIGNED}${id}.png?jwt=a.b.c&x=1`,
  }
}

function description(html: string) {
  return data({ repository: { pullRequest: { bodyHTML: html } } })
}

function image(bytes: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) {
  return () =>
    new Response(bytes, { status: 200, headers: { 'content-type': 'image/png', ...headers } })
}

function read(replies: Parameters<typeof githubDriver>[0], source: string, subjectId?: string) {
  const { driver, requests } = githubDriver(replies)
  const answer = driver.image?.(TARGET, { source, subjectId: subjectId ?? null })
  return { answer, requests }
}

describe('GitHub driver images', () => {
  it("fetches the signed copy the description's bodyHTML shows, without a token", async () => {
    const { source, signed, fetched } = attachment('0f1e2d3c-aaaa-bbbb-cccc-000000000001')
    const html = `<p><a href="${signed}"><img alt="Before" src="${signed}"></a></p>`
    const { answer, requests } = read([description(html), image(PNG)], source)

    await expect(answer).resolves.toMatchObject({
      ok: true,
      value: {
        status: 'image',
        dataUrl: `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`,
        mimeType: 'image/png',
        bytes: PNG.byteLength,
      },
    })
    expect(requests[1]?.url).toBe(fetched)
    expect(requests[1]?.headers.get('authorization')).toBeNull()
  })

  it('never fetches an address the item does not show', async () => {
    const { source } = attachment('0f1e2d3c-aaaa-bbbb-cccc-000000000002')
    const other = attachment('0f1e2d3c-aaaa-bbbb-cccc-000000000099')
    const { answer, requests } = read([description(`<img src="${other.signed}">`)], source)

    await expect(answer).resolves.toMatchObject({ ok: true, value: { reason: 'not-in-item' } })
    expect(requests).toHaveLength(1)
  })

  it('refuses an image the item shows from a host outside the list', async () => {
    const source = 'https://evil.example.com/tracker-0123456789.png'
    const { answer, requests } = read([description(`<img src="${source}">`)], source)

    await expect(answer).resolves.toMatchObject({ ok: true, value: { reason: 'host-not-allowed' } })
    expect(requests).toHaveLength(1)
  })

  // github-driver-image-address.ts let a redirect to another port or with credentials through.
  it.each([
    'https://evil.example.com/x.png',
    'https://camo.githubusercontent.com:8443/x.png',
    'https://u:p@camo.githubusercontent.com/x.png',
  ])('refuses a redirect that leaves the list: %s', async (location) => {
    const { source, signed } = attachment('0f1e2d3c-aaaa-bbbb-cccc-000000000003')
    const redirect = () => new Response(null, { status: 302, headers: { location } })
    const { answer, requests } = read([description(`<img src="${signed}">`), redirect], source)

    await expect(answer).resolves.toMatchObject({ ok: true, value: { reason: 'host-not-allowed' } })
    expect(requests).toHaveLength(2)
  })

  it('refuses an SVG that says it is a PNG', async () => {
    const { source, signed } = attachment('0f1e2d3c-aaaa-bbbb-cccc-000000000004')
    const { answer } = read([description(`<img src="${signed}">`), image(SVG)], source)

    await expect(answer).resolves.toMatchObject({ ok: true, value: { reason: 'not-an-image' } })
  })

  it('stops reading an image at 5 MB', async () => {
    const { source, signed } = attachment('0f1e2d3c-aaaa-bbbb-cccc-000000000005')
    let pulled = 0
    // 64 MB, sent a megabyte at a time while the reader asks.
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        controller.enqueue(new Uint8Array(MEGABYTE))
        if (pulled === LONG_BODY_MEGABYTES) controller.close()
      },
    })
    const reply = () => new Response(endless, { status: 200 })
    const { answer } = read([description(`<img src="${signed}">`), reply], source)

    await expect(answer).resolves.toMatchObject({ ok: true, value: { reason: 'too-large' } })
    expect(pulled).toBeLessThan(8)
  })

  it('refuses a declared length over 5 MB before reading the body', async () => {
    const { source, signed } = attachment('0f1e2d3c-aaaa-bbbb-cccc-000000000006')
    const big = image(PNG, { 'content-length': String(6 * MEGABYTE) })
    const { answer } = read([description(`<img src="${signed}">`), big], source)

    await expect(answer).resolves.toMatchObject({ ok: true, value: { reason: 'too-large' } })
  })

  it("reads a comment's own bodyHTML, and only when the comment is this request's", async () => {
    const proxied = 'https://camo.githubusercontent.com/abc/def'
    const source = 'https://example.com/chart-of-the-week.png'
    const html = `<img src="${proxied}" data-canonical-src="${source}">`
    const comment = (repository: string) =>
      data({
        node: {
          bodyHTML: html,
          pullRequest: { number: 7, repository: { nameWithOwner: repository } },
        },
      })
    const theirs = read([comment('acme/other')], source, 'IC_1')
    const ours = read([comment('ACME/app'), image(PNG)], source, 'IC_2')

    await expect(theirs.answer).resolves.toMatchObject({ value: { reason: 'not-in-item' } })
    await expect(ours.answer).resolves.toMatchObject({ value: { status: 'image' } })
    expect(graphqlBody(ours.requests[0]).variables).toEqual({ id: 'IC_2' })
    expect(ours.requests[1]?.url).toBe(proxied)
  })

  it('answers an image it read again from memory', async () => {
    const { source, signed } = attachment('0f1e2d3c-aaaa-bbbb-cccc-000000000007')
    const first = read([description(`<img src="${signed}">`), image(PNG)], source)
    await first.answer
    const again = read([], source)

    await expect(again.answer).resolves.toMatchObject({ value: { status: 'image' } })
    expect(again.requests).toHaveLength(0)
  })
})
