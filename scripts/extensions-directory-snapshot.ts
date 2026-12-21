/**
 * Refreshes the extension list each release ships (`build/extensions-directory.json`, ADR 0094),
 * which the app's Browse view reads when it cannot reach openwaggle.ai. The release workflow runs
 * it before each platform's build (`bun run extensions:snapshot`).
 *
 * It never fails a build: when the list cannot be read or is not a valid list, it warns and
 * keeps the file already there (the committed seed is an empty list), and exits successfully.
 *
 * Environment: `EXTENSIONS_DIRECTORY_URL` overrides where the list is read, for local testing.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  EXTENSIONS_DIRECTORY_LIMITS,
  EXTENSIONS_DIRECTORY_SNAPSHOT_PATH,
  EXTENSIONS_DIRECTORY_URL,
} from '../src/shared/extensions-directory/contract'
import { parseExtensionDirectory } from '../src/shared/extensions-directory/validation'
import { configured, type ListFetch, readBytes } from './extensions-list/job'
import { runWhenInvokedDirectly } from './support/direct-invocation'

const JSON_INDENT = 2

export interface SnapshotRefreshOptions {
  readonly fetch: ListFetch
  readonly log: (line: string) => void
  /** The file to refresh. */
  readonly target: string
  readonly url?: string
}

async function readList(options: SnapshotRefreshOptions, url: string) {
  const read = await readBytes(
    { fetch: options.fetch, env: {}, log: options.log, now: Date.now },
    url,
    { Accept: 'application/json' },
    EXTENSIONS_DIRECTORY_LIMITS.MAX_BYTES,
  )
  if (!read.found) throw new Error(`${url} has no published list`)
  const parsed = parseExtensionDirectory(Buffer.from(read.bytes).toString('utf8'))
  if (!parsed.ok) {
    throw new Error(`${url} served an invalid list (${parsed.field} ${parsed.reason})`)
  }
  return parsed.value
}

/** Writes the published list to `target`, or warns and leaves `target` as it was. */
export async function refreshExtensionsDirectorySnapshot(options: SnapshotRefreshOptions) {
  const url = options.url ?? EXTENSIONS_DIRECTORY_URL
  const staged = `${options.target}.tmp`
  try {
    const list = await readList(options, url)
    fs.writeFileSync(staged, `${JSON.stringify(list, null, JSON_INDENT)}\n`)
    fs.renameSync(staged, options.target)
    options.log(
      `Wrote ${String(list.entries.length)} extensions, generated ${list.generatedAt}, to ${path.basename(options.target)}.`,
    )
  } catch (error) {
    fs.rmSync(staged, { force: true })
    const reason = error instanceof Error ? error.message : String(error)
    options.log(
      `::warning::The shipped extension list was not refreshed (${reason}); the release keeps the copy it has.`,
    )
  }
}

runWhenInvokedDirectly(import.meta.url, async () => {
  await refreshExtensionsDirectorySnapshot({
    fetch: (url, init) => fetch(url, init),
    log: (line) => console.log(line),
    target: path.join(process.cwd(), EXTENSIONS_DIRECTORY_SNAPSHOT_PATH),
    url: configured(process.env.EXTENSIONS_DIRECTORY_URL) ?? EXTENSIONS_DIRECTORY_URL,
  })
})
