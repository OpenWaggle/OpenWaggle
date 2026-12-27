import { describe, expect, it } from 'vitest'
import { createGitlabApi } from '../gitlab-api-client'
import { Schema } from '@shared/schema'
import { data, fakeGlab, HOST, http, ranWithout } from './gitlab-driver-fixtures'

/*
 * gitlab-api-text.ts `gitlabText`, used where GitLab's text enters a failure (gitlab-api-answer.ts
 * `messageOf` and `errorsOf`, gitlab-api-failure.ts `reasonOf`). The page's write answers pass a
 * failure's message to the window as it is, and before this the GitLab driver passed GitLab's
 * text through whole: a token or a signed URL in it, a body of any length, an object as JSON.
 */

const TOKEN = `glpat-${'q7Hk2'.repeat(4)}`
const Unknown = Schema.Unknown

async function failureOf(reply: Parameters<typeof fakeGlab>[0][number], write = false) {
  const { glab } = fakeGlab([reply])
  const api = createGitlabApi(glab, HOST)
  const result = await api.rest(
    write ? { method: 'POST', path: 'p', body: {} } : { path: 'p' },
    Unknown,
  )
  return result.ok ? '' : result.message
}

describe("GitLab's text in a failure", () => {
  it('messageOf redacts a token and a signed URL in GitLab sentence', async () => {
    const said = `400 Bad request - ${TOKEN} at https://${HOST}/a.log?X-Amz-Signature=abc`
    const message = await failureOf(http(400, { message: said }))
    expect(message).toBe(`400 Bad request - [REDACTED_TOKEN] at https://${HOST}/a.log?[REDACTED]`)
  })

  it('messageOf cuts a long sentence to 400 characters on one line', async () => {
    const message = await failureOf(http(400, { message: `${'word '.repeat(200)}\nend` }))
    expect(message).toHaveLength(400)
    expect(message.endsWith('…')).toBe(true)
    expect(message).not.toContain('\n')
  })

  it('messageOf reads no sentence from a body shape it does not know, rather than JSON', async () => {
    const message = await failureOf(http(400, { message: { nested: { deep: true } } }))
    expect(message).toBe(`GitLab at ${HOST} answered 400.`)
  })

  it('validationText reads a list of sentences, as GitLab sends a conflict', async () => {
    // lib/api/helpers/merge_requests_helpers.rb: `conflict!(errors[:validate_branches])`.
    const said = 'Another open merge request already exists for this source branch: !5'
    expect(await failureOf(http(409, { message: [said] }), true)).toBe(said)
  })

  it('reasonOf redacts what glab printed', async () => {
    const message = await failureOf(ranWithout(`Get "https://oauth2:${TOKEN}@${HOST}/api": EOF\n`))
    expect(message).not.toContain(TOKEN)
    expect(message).toContain(`"https://${HOST}/api": EOF`)
  })

  it('errorsOf keeps five GraphQL errors at most, each redacted', async () => {
    const { glab } = fakeGlab([
      {
        ...data(null),
        stdout: data(null).stdout.replace(
          '"data":null',
          `"data":null,"errors":${JSON.stringify(Array.from({ length: 7 }, (_, index) => ({ message: `e${index} ${TOKEN}` })))}`,
        ),
      },
    ])
    const api = createGitlabApi(glab, HOST)
    const result = await api.graphql({ query: 'query { x }', variables: {}, schema: Unknown })
    expect(result.ok ? '' : result.message).toBe(
      `GitLab at ${HOST} refused the query: ${[0, 1, 2, 3, 4].map((index) => `e${index} [REDACTED_TOKEN]`).join(' ')}`,
    )
  })
})
