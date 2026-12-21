/**
 * The extension list job (issue #671, ADR 0095), run every three hours by
 * `.github/workflows/extensions-list.yml`. It searches npm for packages with the
 * `openwaggle-extension` keyword and GitHub for repositories with the topic, keeps those with a
 * valid `openwaggle.extension.json` and a repository, applies `.github/extensions-blocklist.json`,
 * lists each manifest id once, and publishes the list with `PUT /api/v1/extensions`.
 * scripts/extensions-list/build.ts says what is left out and why.
 *
 * Environment:
 * - `EXTENSIONS_LIST_TOKEN`: the endpoint's bearer token. Without it the job logs a notice and
 *   does nothing, so forks and unconfigured repositories stay green.
 * - `GITHUB_TOKEN`: the workflow token, for GitHub search and contents.
 * - `EXTENSIONS_LIST_URL`: optional endpoint override, for local testing.
 *
 * Usage: `bun scripts/extensions-list.ts [--dry-run]`. A dry run builds the list and prints it
 * without a token or publishing.
 */
import fs from 'node:fs'
import path from 'node:path'
import { BLOCK_LIST_PATH, parseBlockList } from './extensions-list/block-list'
import { buildExtensionList } from './extensions-list/build'
import { configured, type ListJobOptions } from './extensions-list/job'
import { publishExtensionList } from './extensions-list/publish'
import { runWhenInvokedDirectly } from './support/direct-invocation'

const JSON_INDENT = 2

export interface ExtensionListRunOptions extends ListJobOptions {
  readonly dryRun: boolean
  /** The block list's text. */
  readonly blockList: string
}

export async function runExtensionList(options: ExtensionListRunOptions) {
  const token = configured(options.env.EXTENSIONS_LIST_TOKEN)
  if (token === undefined && !options.dryRun) {
    options.log('::notice::EXTENSIONS_LIST_TOKEN is not set; skipping the extension list.')
    return
  }
  const blockList = parseBlockList(options.blockList)
  const list = await buildExtensionList(options, { blockList })
  options.log(`Built a list of ${String(list.entries.length)} extensions.`)
  if (options.dryRun || token === undefined) {
    options.log(JSON.stringify(list, null, JSON_INDENT))
    return
  }
  await publishExtensionList(options, token, list)
}

runWhenInvokedDirectly(import.meta.url, async () => {
  await runExtensionList({
    fetch: (url, init) => fetch(url, init),
    env: process.env,
    log: (line) => console.log(line),
    now: () => Date.now(),
    dryRun: process.argv.includes('--dry-run'),
    blockList: fs.readFileSync(path.join(process.cwd(), BLOCK_LIST_PATH), 'utf8'),
  })
})
