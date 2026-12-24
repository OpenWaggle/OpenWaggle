import { Schema } from '@shared/schema'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestImage,
  ChangeRequestImageRefusal,
} from '@shared/types/change-request-page'
import type { GithubApiClient } from '../github-api/github-api-client'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { imageAddressIn, imageHostAllowed } from './github-driver-image-address'
import { pullRequestOf, pullRequestQuery, pullRequestReply } from './github-driver-reads'

/*
 * An image of a request's description or comment, for the Pull requests page (ADR 0108). The
 * address comes from the item's own `bodyHTML`, the bytes must be PNG, JPEG, GIF or WebP, and the
 * answer is a `data:` URL, so no signed address and no SVG reach the window.
 */

interface ChangeRequestImageInput {
  /** The address as the item's Markdown names it. */
  readonly source: string
  /** The comment or review that shows it; null for the description. */
  readonly subjectId: string | null
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TIMEOUT_MS = 20_000
const CACHE_ENTRIES = 48
const CACHE_BYTES = 48 * 1024 * 1024
/** The most images fetched at once; a description with many asks for them all together. */
const MAX_FETCHES = 4

type ImageMimeType = Extract<ChangeRequestImage, { status: 'image' }>['mimeType']

const SIGNATURES: readonly {
  readonly mimeType: ImageMimeType
  readonly bytes: readonly (number | null)[]
}[] = [
  { mimeType: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mimeType: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mimeType: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38, null, 0x61] },
  // RIFF, four bytes of length, WEBP.
  {
    mimeType: 'image/webp',
    bytes: [0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50],
  },
]

/** What the bytes are, read from their first bytes and never from a header or a name. */
export function imageTypeOf(bytes: Uint8Array) {
  const found = SIGNATURES.find((signature) =>
    signature.bytes.every((byte, index) => byte === null || bytes[index] === byte),
  )
  return found?.mimeType ?? null
}

const MESSAGES: Readonly<Record<ChangeRequestImageRefusal, string>> = {
  'not-in-item': 'This image is not in the description or comment any more.',
  'host-not-allowed': 'OpenWaggle shows images GitHub stores; this one is elsewhere.',
  'not-an-image': 'OpenWaggle shows PNG, JPEG, GIF and WebP images; this file is something else.',
  'too-large': 'This image is over 5 MB.',
  timeout: 'GitHub took too long to send this image.',
  'fetch-failed': 'GitHub did not send this image.',
  unsupported: 'OpenWaggle cannot show images from this host.',
}

function failed(failure: ChangeRequestFailure) {
  const outcome: ChangeRequestOutcome<ChangeRequestImage> = failure
  return outcome
}

function refused(reason: ChangeRequestImageRefusal) {
  const image: ChangeRequestImage = { status: 'refused', reason, message: MESSAGES[reason] }
  return ok(image)
}

/** Images read recently, least recently read dropped first, bounded by count and by bytes. */
const cache = new Map<string, Extract<ChangeRequestImage, { status: 'image' }>>()

function remember(key: string, image: Extract<ChangeRequestImage, { status: 'image' }>) {
  cache.delete(key)
  cache.set(key, image)
  let bytes = [...cache.values()].reduce((total, entry) => total + entry.dataUrl.length, 0)
  for (const [oldest, entry] of cache) {
    if (cache.size <= CACHE_ENTRIES && bytes <= CACHE_BYTES) break
    cache.delete(oldest)
    bytes -= entry.dataUrl.length
  }
}

function recalled(key: string) {
  const image = cache.get(key)
  if (image === undefined) return null
  cache.delete(key)
  cache.set(key, image)
  return image
}

const DescriptionReply = pullRequestReply(Schema.Struct({ bodyHTML: Schema.String }))

const ItemPullRequest = Schema.NullOr(
  Schema.Struct({
    number: Schema.Number,
    repository: Schema.Struct({ nameWithOwner: Schema.String }),
  }),
)
const SubjectReply = Schema.Struct({
  node: Schema.NullOr(
    Schema.Struct({
      bodyHTML: Schema.optionalKey(Schema.String),
      pullRequest: Schema.optionalKey(ItemPullRequest),
    }),
  ),
})
const ITEM_SELECTION = 'bodyHTML pullRequest { number repository { nameWithOwner } }'
const SUBJECT_QUERY = `query ChangeRequestItemHtml($id: ID!) {
  node(id: $id) {
    ... on IssueComment { ${ITEM_SELECTION} }
    ... on PullRequestReview { ${ITEM_SELECTION} }
    ... on PullRequestReviewComment { ${ITEM_SELECTION} }
  }
}`

/** The item's `bodyHTML`, or null when the item is not this request's. */
async function readItemHtml(
  session: GithubSession,
  target: ChangeRequestTarget,
  subjectId: string | null,
) {
  if (subjectId === null) {
    const reply = await session.query({
      name: 'ChangeRequestDescriptionHtml',
      query: pullRequestQuery('ChangeRequestDescriptionHtml', '$number: Int!', 'bodyHTML'),
      variables: { ...repoVariables(target.repository), number: target.number },
      schema: DescriptionReply,
    })
    if (!reply.ok) return reply
    const pullRequest = pullRequestOf(session, target, reply.value)
    return pullRequest.ok ? ok(pullRequest.value.bodyHTML) : pullRequest
  }
  const reply = await session.query({
    name: 'ChangeRequestItemHtml',
    query: SUBJECT_QUERY,
    variables: { id: subjectId },
    schema: SubjectReply,
  })
  if (!reply.ok) return reply
  const item = reply.value.node
  const { owner, repository } = target.repository
  const ours =
    item?.pullRequest?.number === target.number &&
    item.pullRequest.repository.nameWithOwner.toLowerCase() ===
      `${owner}/${repository}`.toLowerCase()
  return ok(ours ? (item.bodyHTML ?? null) : null)
}

/**
 * The request's item, read by one account. GitHub's names are case-blind; the account is in it, so
 * an image one account read is never answered to another.
 */
function itemKeyOf(session: GithubSession, target: ChangeRequestTarget, subjectId: string | null) {
  const { owner, repository } = target.repository
  const { source, account } = session.credential
  return [session.host, owner, repository, String(target.number), source, account ?? '']
    .map((part) => part.toLowerCase())
    .concat(subjectId ?? '')
    .join('\n')
}

/** Each item's `bodyHTML` read now, shared by the images of the item asked for at once. */
const itemReads = new Map<string, ReturnType<typeof readItemHtml>>()

function itemHtml(session: GithubSession, target: ChangeRequestTarget, subjectId: string | null) {
  const key = itemKeyOf(session, target, subjectId)
  const running = itemReads.get(key)
  if (running !== undefined) return running
  const read = readItemHtml(session, target, subjectId).finally(() => itemReads.delete(key))
  itemReads.set(key, read)
  return read
}

let fetching = 0
const waiting: (() => void)[] = []

/** Runs `fetch` when fewer than `MAX_FETCHES` run, in the order asked. */
async function withFetchSlot<T>(fetch: () => Promise<T>) {
  if (fetching >= MAX_FETCHES) await new Promise<void>((resolve) => waiting.push(resolve))
  fetching += 1
  try {
    return await fetch()
  } finally {
    fetching -= 1
    waiting.shift()?.()
  }
}

/** Reads one image of the request, as `ChangeRequestDriver.image` does. */
export async function readImage(
  session: GithubSession,
  client: GithubApiClient,
  target: ChangeRequestTarget,
  input: ChangeRequestImageInput,
) {
  // The address keeps its case: a path is case-sensitive.
  const key = `${itemKeyOf(session, target, input.subjectId)}\n${input.source}`
  const known = recalled(key)
  if (known !== null) return ok<ChangeRequestImage>(known)
  const html = await itemHtml(session, target, input.subjectId)
  if (!html.ok) return failed(html)
  const address = html.value === null ? null : imageAddressIn(html.value, input.source)
  if (address === null) return refused('not-in-item')
  const fetched = await withFetchSlot(() =>
    client.media({
      url: address,
      allows: imageHostAllowed(session.host),
      maxBytes: MAX_IMAGE_BYTES,
      timeoutMs: IMAGE_TIMEOUT_MS,
    }),
  )
  if (!fetched.ok) return refused(fetched.reason)
  const mimeType = imageTypeOf(fetched.bytes)
  if (mimeType === null) return refused('not-an-image')
  const image: ChangeRequestImage = {
    status: 'image',
    dataUrl: `data:${mimeType};base64,${Buffer.from(fetched.bytes).toString('base64')}`,
    mimeType,
    bytes: fetched.bytes.byteLength,
  }
  remember(key, image)
  return ok(image)
}
