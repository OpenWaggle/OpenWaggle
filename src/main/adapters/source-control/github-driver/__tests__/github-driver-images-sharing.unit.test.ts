import { describe, expect, it } from 'vitest'
import type { FakeReply } from '../../github-api/__tests__/github-api-fake-server'
import { data, githubDriver, graphqlBody, TARGET } from './github-driver-fixtures'

/* What the images of one item share: one read of its bodyHTML, four fetches at once (#743). */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const SIGNED = 'https://private-user-images.githubusercontent.com/1/2-'
const IMAGES = 6
const FETCH_DELAY_MS = 5

function attachment(id: string) {
  return {
    source: `https://github.com/user-attachments/assets/${id}`,
    signed: `${SIGNED}${id}.png?jwt=a.b.c`,
  }
}

function description(html: string) {
  return data({ repository: { pullRequest: { bodyHTML: html } } })
}

function htmlReads(requests: readonly Parameters<typeof graphqlBody>[0][]) {
  return requests.filter((request) => request?.url.includes('graphql')).map(graphqlBody)
}

describe('the images of one item', () => {
  // github-driver-images.ts read the bodyHTML once per image and fetched them all at once.
  it('read its bodyHTML once, and fetch at most four at a time', async () => {
    const images = Array.from({ length: IMAGES }, (_, index) =>
      attachment(`0f1e2d3c-share-${String(index).padStart(4, '0')}`),
    )
    const html = images.map((each) => `<img src="${each.signed}">`).join('')
    const running = { now: 0, most: 0 }
    const fetched: FakeReply = async () => {
      running.now += 1
      running.most = Math.max(running.most, running.now)
      await new Promise((resolve) => setTimeout(resolve, FETCH_DELAY_MS))
      running.now -= 1
      return new Response(PNG, { status: 200 })
    }
    const { driver, requests } = githubDriver([description(html), ...images.map(() => fetched)])

    const readImage = driver.image
    if (readImage === undefined) throw new Error('The GitHub driver reads images.')
    const answers = await Promise.all(
      images.map(({ source }) => readImage(TARGET, { source, subjectId: null })),
    )

    expect(answers.every((answer) => answer.ok && answer.value.status === 'image')).toBe(true)
    expect(htmlReads(requests)).toHaveLength(1)
    expect(running.most).toBe(4)
  })

  // github-driver-images.ts lower-cased the address, and keyed the cache by no account.
  it('keep the case of an address, and answer from the cache only the account that read it', async () => {
    const upper = attachment('0f1e2d3c-CASE-AAAA')
    const lower = attachment('0f1e2d3c-case-aaaa')
    const html = `<img src="${upper.signed}"><img src="${lower.signed}">`
    const image = () => new Response(PNG, { status: 200 })
    const octo = githubDriver([description(html), image, description(html), image])
    const other = githubDriver([description(html), image], { account: 'other' })

    await octo.driver.image?.(TARGET, { source: upper.source, subjectId: null })
    await octo.driver.image?.(TARGET, { source: lower.source, subjectId: null })
    await other.driver.image?.(TARGET, { source: upper.source, subjectId: null })

    expect(octo.requests.map((request) => request.url)).toEqual([
      expect.stringContaining('graphql'),
      upper.signed,
      expect.stringContaining('graphql'),
      lower.signed,
    ])
    expect(other.requests.map((request) => request.url)).toEqual([
      expect.stringContaining('graphql'),
      upper.signed,
    ])
  })
})
