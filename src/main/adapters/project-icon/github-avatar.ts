import {
  encodeSafeImageDataUrl,
  type SafeImageLimits,
} from '../../services/favicon-image-validator'
import { PROJECT_ICON_MAX_BYTES } from '../../domain/project-icon/project-icon-locations'

const AVATAR_SIZE_PIXELS = 64
const AVATAR_TIMEOUT_MS = 8_000
const ALLOWED_AVATAR_HOSTS = new Set(['github.com', 'avatars.githubusercontent.com'])
const AVATAR_LIMITS = {
  maxBytes: PROJECT_ICON_MAX_BYTES,
  maxSvgBytes: PROJECT_ICON_MAX_BYTES,
} as const satisfies SafeImageLimits

export type AvatarFetch = (url: string, init: RequestInit) => Promise<Response>

/** The public avatar of a GitHub user or organisation, a small PNG or JPEG. */
export function githubAvatarUrl(owner: string) {
  return `https://github.com/${encodeURIComponent(owner)}.png?size=${String(AVATAR_SIZE_PIXELS)}`
}

async function readBoundedBytes(response: Response, limitBytes: number) {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > limitBytes) return null
  if (!response.body) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      total += chunk.value.byteLength
      if (total > limitBytes) return null
      chunks.push(chunk.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/**
 * Downloads an owner's avatar as a verified `data:` image URL, or null when GitHub does not answer
 * with an image. The request carries no credentials, cookies or tokens, and the answer must still
 * come from GitHub after redirects.
 */
export async function fetchGitHubAvatar(owner: string, fetchResource: AvatarFetch) {
  const response = await fetchResource(githubAvatarUrl(owner), {
    method: 'GET',
    headers: { Accept: 'image/*' },
    credentials: 'omit',
    redirect: 'follow',
    signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
  })
  if (!response.ok) return null
  if (response.url !== '' && !ALLOWED_AVATAR_HOSTS.has(new URL(response.url).hostname)) return null
  const bytes = await readBoundedBytes(response, AVATAR_LIMITS.maxBytes)
  return bytes === null ? null : encodeSafeImageDataUrl(bytes, AVATAR_LIMITS)
}
