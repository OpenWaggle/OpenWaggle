export const RELEASE_BASE = 'https://github.com/OpenWaggle/OpenWaggle/releases'

/** The shape of GitHub's releases.atom: one alternate link per release, newest first. */
export function releasesFeed(tags: readonly string[]) {
  const entries = tags.map(
    (tag) =>
      `<entry><id>tag:github.com,2008:Repository/1/${tag}</id>` +
      `<link rel="alternate" type="text/html" href="${RELEASE_BASE}/tag/${tag}"/>` +
      `<title>${tag}</title></entry>`,
  )
  return `<?xml version="1.0" encoding="UTF-8"?><feed><link type="text/html" rel="alternate" href="${RELEASE_BASE}"/>${entries.join('')}</feed>`
}

/** The feed on 15 December 2026, when GitHub's Latest badge was on pi-waggle 0.2.3. */
export const DECEMBER_FEED = releasesFeed([
  'v1.0.0-beta.54',
  'v1.0.0-beta.53',
  'pi-waggle-v0.2.3',
  'v1.0.0-beta.50',
  'extension-sdk-v0.3.2',
])
