/**
 * Brings the Vault provider's index up to date with the vault (#622 decision 24), at the start of
 * every operation: a walk of the vault's folders, a size and modification time for each page, and
 * a read of only the pages that changed since the index last saw them. A page that is gone, or now
 * in a left-out folder, leaves the index. No watcher runs between operations, so the index holds
 * no file handle on the vault and works the same on a synced or network folder, where change
 * events are missed; on a vault of 5,000 pages the walk costs tens of milliseconds.
 *
 * Passages are cut from the page's text with its secrets already scrubbed, so a key or token the
 * cut would split never reaches search, or the meaning model, as a half no rule recognises.
 */
import { scrubSecrets } from '../../domain/memory/note-secrets'
import { createLogger } from '../../logger'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import { readPageFile, type VaultFileStat, walkVault } from './vault-files'
import type { IndexedPage, PagePassages, ReadPage, VaultIndex } from './vault-index'
import type { VaultLayout } from './vault-layout'
import { readVaultPage } from './vault-page-file'
import { pageTitle } from './vault-page-names'
import { pagePassages } from './vault-passages'

const logger = createLogger('vault')

/** Pages read at once when many changed, as on the first walk of a vault. */
const READ_CONCURRENCY = 16

function fileName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function stamped(stat: VaultFileStat) {
  return {
    path: stat.path,
    modifiedAt: stat.modifiedAt,
    createdAt: stat.createdAt,
    size: stat.size,
  }
}

/** What the index keeps of a page read now, and its passages; none for one Memory leaves out. */
export function indexedPageOf(stat: VaultFileStat, content: string | null) {
  const skipped: IndexedPage = {
    ...stamped(stat),
    kind: 'skipped',
    load: 'on-demand',
    agent: null,
  }
  const left: ReadPage = { page: skipped, body: '', passages: null }
  if (content === null) return left
  const reading = readVaultPage(content)
  if (reading.kind === 'never') {
    const never: ReadPage = { ...left, page: { ...skipped, kind: 'never' } }
    return never
  }
  if (reading.headerErrors !== undefined) {
    // The codes only: YAML's messages quote the header's lines.
    logger.warn('Read a vault page whose header does not parse as plain text', {
      path: stat.path,
      errors: reading.headerErrors,
    })
  }
  if (reading.agentReason !== undefined) {
    logger.warn("Read a vault page with an unreadable OpenWaggle header as the user's page", {
      path: stat.path,
      reason: reading.agentReason,
    })
  }
  const page: IndexedPage = {
    ...stamped(stat),
    kind: 'page',
    load: reading.load,
    agent: reading.agent,
  }
  const passages: PagePassages = {
    title: reading.agent?.note.text ?? pageTitle(fileName(stat.path)),
    passages: pagePassages(scrubSecrets(reading.body).text),
  }
  const read: ReadPage = { page, body: reading.body, passages }
  return read
}

async function readChanged(root: string, stat: VaultFileStat) {
  try {
    return indexedPageOf(stat, await readPageFile(root, stat.path))
  } catch (error) {
    logger.warn('Skipped a vault page it could not read', { path: stat.path, error: String(error) })
    return indexedPageOf(stat, null)
  }
}

export async function refreshVaultIndex(index: VaultIndex, root: string, layout: VaultLayout) {
  const stats = await walkVault(root, layout)
  const seen = new Set(stats.map((stat) => stat.path))
  const changed = stats.filter((stat) => {
    const known = index.pages.get(stat.path)
    return known?.modifiedAt !== stat.modifiedAt || known.size !== stat.size
  })
  const read = await mapWithConcurrency(changed, READ_CONCURRENCY, (stat) =>
    readChanged(root, stat),
  )
  const removed = [...index.pages.keys()].filter((path) => !seen.has(path))
  index.apply(read, removed)
}
