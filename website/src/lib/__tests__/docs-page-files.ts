import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
/** Stands in for the version line a pending page has not been given yet. */
export const PENDING_LINE = 'next'

export interface DocsPageFile {
  /** The collection slug, or for a pending page the slug it gets once promoted. */
  readonly slug: string
  readonly path: string
  readonly text: string
  readonly pending: boolean
}

function markdownFiles(root: string) {
  if (!existsSync(root)) return []
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.mdx?$/u.test(file))
    .map((file) => file.replaceAll('\\', '/'))
}

function read(path: string) {
  return readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
}

/**
 * Where the docs pages are, as repository paths. Each test that reads them names both directories
 * as literals, so the pre-push hook runs it when a page changes (ADR 0099):
 * `{ published: 'website/src/content/docs', pending: 'website/src/content/package-docs-next' }`.
 * `pending` holds the pending package lines, which Release Please copies to
 * `docs/packages/<package>/<line>/` unchanged.
 */
export interface DocsPageDirectories {
  readonly published: string
  readonly pending: string
}

/**
 * Every docs page, and every pending package page as `packages/<package>/next/<page>`. Promotion
 * copies a pending page into the docs collection byte for byte, so it has to pass the same schema
 * and style rules first: a pending page that breaks them fails the release PR after merge, when
 * only a new pull request can fix it.
 */
export function docsPageFiles(directories: DocsPageDirectories) {
  const docsRoot = join(REPOSITORY_ROOT, directories.published)
  const pendingRoot = join(REPOSITORY_ROOT, directories.pending)
  const published = markdownFiles(docsRoot).map((file) => ({
    slug: file.replace(/\.mdx?$/u, ''),
    path: join(docsRoot, file),
    text: read(join(docsRoot, file)),
    pending: false,
  }))
  const pending = markdownFiles(pendingRoot).map((file) => {
    const [packageSlug = '', ...page] = file.replace(/\.mdx?$/u, '').split('/')
    return {
      slug: ['packages', packageSlug, PENDING_LINE, ...page].join('/'),
      path: join(pendingRoot, file),
      text: read(join(pendingRoot, file)),
      pending: true,
    }
  })
  return [...published, ...pending] satisfies DocsPageFile[]
}
