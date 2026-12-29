import type { ChangeRequestImage } from '@shared/types/change-request-page'
import type { IssueTarget } from '@shared/types/issue-tracker'
import type { GithubApiClient } from '../github-api/github-api-client'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { imageAddressIn, imageHostAllowed } from './github-driver-image-address'
import { imageTypeOf } from './github-driver-images'
import { CommentHtmlReply, IssueHtmlReply } from './github-issue-driver-mappers'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TIMEOUT_MS = 20_000

function repoTarget(target: IssueTarget) {
  return {
    provider: 'github' as const,
    host: target.host,
    owner: target.owner,
    repository: target.repository,
  }
}

async function readIssueBodyHtml(
  session: GithubSession,
  target: IssueTarget,
  subjectId: string | null,
) {
  if (subjectId === null) {
    const reply = await session.query({
      name: 'IssueDescriptionHtml',
      query: `query IssueDescriptionHtml($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) { issue(number: $number) { bodyHTML } }
      }`,
      variables: { ...repoVariables(repoTarget(target)), number: target.number },
      schema: IssueHtmlReply,
    })
    return reply.ok ? ok(reply.value.repository?.issue?.bodyHTML ?? null) : reply
  }
  const reply = await session.query({
    name: 'IssueCommentHtml',
    query: `query IssueCommentHtml($id: ID!) {
      node(id: $id) { ... on IssueComment { bodyHTML issue { number repository { nameWithOwner } } } }
    }`,
    variables: { id: subjectId },
    schema: CommentHtmlReply,
  })
  if (!reply.ok) return reply
  const node = reply.value.node
  const expectedRepo = `${target.owner}/${target.repository}`.toLowerCase()
  const matches =
    node?.issue?.number === target.number &&
    node.issue.repository.nameWithOwner.toLowerCase() === expectedRepo
  return ok(matches ? (node.bodyHTML ?? null) : null)
}

export async function readGithubIssueImage(
  session: GithubSession,
  client: GithubApiClient,
  target: IssueTarget,
  input: { readonly source: string; readonly subjectId: string | null },
) {
  const htmlReply = await readIssueBodyHtml(session, target, input.subjectId)
  if (!htmlReply.ok) return htmlReply
  const address = htmlReply.value === null ? null : imageAddressIn(htmlReply.value, input.source)
  if (address === null) {
    return ok<ChangeRequestImage>({
      status: 'refused',
      reason: 'not-in-item',
      message: 'This image is not in the description or comment any more.',
    })
  }
  const fetched = await client.media({
    url: address,
    allows: imageHostAllowed(session.host),
    maxBytes: MAX_IMAGE_BYTES,
    timeoutMs: IMAGE_TIMEOUT_MS,
  })
  if (!fetched.ok) {
    return ok<ChangeRequestImage>({
      status: 'refused',
      reason: fetched.reason,
      message: 'GitHub did not send this image.',
    })
  }
  const mimeType = imageTypeOf(fetched.bytes)
  if (mimeType === null) {
    return ok<ChangeRequestImage>({
      status: 'refused',
      reason: 'not-an-image',
      message: 'OpenWaggle shows PNG, JPEG, GIF and WebP images; this file is something else.',
    })
  }
  return ok<ChangeRequestImage>({
    status: 'image',
    dataUrl: `data:${mimeType};base64,${Buffer.from(fetched.bytes).toString('base64')}`,
    mimeType,
    bytes: fetched.bytes.byteLength,
  })
}
