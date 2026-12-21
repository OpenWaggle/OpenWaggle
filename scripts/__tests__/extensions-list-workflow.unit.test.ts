import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDocument } from 'yaml'

const WORKFLOW = fs.readFileSync(
  path.join(process.cwd(), '.github/workflows/extensions-list.yml'),
  'utf8',
)
const EXECUTABLE = WORKFLOW.split('\n')
  .filter((line) => !line.trimStart().startsWith('#'))
  .join('\n')
const RELEASE = fs.readFileSync(path.join(process.cwd(), '.github/workflows/release.yml'), 'utf8')

describe('extension list workflow', () => {
  it('is valid YAML', () => {
    expect(parseDocument(WORKFLOW, { strict: true, uniqueKeys: true }).errors).toEqual([])
  })

  it('runs every three hours off the hour and on demand, only in the OpenWaggle repository', () => {
    expect(EXECUTABLE).toMatch(
      /^on:\n {2}schedule:\n {4}- cron: "(?:[1-9]|[1-5]\d) \*\/3 \* \* \*"\n {2}workflow_dispatch:$/mu,
    )
    expect(EXECUTABLE).toContain("if: github.repository == 'OpenWaggle/OpenWaggle'")
    expect(EXECUTABLE).toContain(
      'concurrency:\n  group: extensions-list\n  cancel-in-progress: false',
    )
  })

  it('reads the repository and never writes to it', () => {
    expect(EXECUTABLE).toContain('permissions:\n  contents: read')
    expect(EXECUTABLE.match(/permissions:/gu)).toHaveLength(1)
    expect(EXECUTABLE).not.toMatch(/: write\b/u)
    expect(EXECUTABLE).toContain('persist-credentials: false')
    expect(EXECUTABLE).not.toMatch(/\bgit (?:push|commit|tag)\b/u)
    expect(EXECUTABLE).not.toContain('pull_request_target')
  })

  it('pins every third-party action to a commit SHA, like the usage statistics workflow', () => {
    const uses = [...EXECUTABLE.matchAll(/uses:\s*(\S+)/gu)].map((match) => match[1] ?? '')
    const usageStats = fs.readFileSync(
      path.join(process.cwd(), '.github/workflows/usage-stats.yml'),
      'utf8',
    )
    const usageStatsUses = [...usageStats.matchAll(/uses:\s*(\S+)/gu)].map((match) => match[1])
    expect(uses).toEqual(usageStatsUses)
  })

  it('passes its secrets through the environment and runs the list script', () => {
    expect(EXECUTABLE).toContain('EXTENSIONS_LIST_TOKEN: ${{ secrets.EXTENSIONS_LIST_TOKEN }}')
    expect(EXECUTABLE).toContain('GITHUB_TOKEN: ${{ github.token }}')
    expect(EXECUTABLE).toContain('run: bun scripts/extensions-list.ts')
    expect(EXECUTABLE).not.toMatch(/run:.*\$\{\{\s*secrets\./u)
  })

  it('refreshes the shipped list before every platform build of a release', () => {
    const builds = RELEASE.match(/^ {6}- run: bun run build$/gmu) ?? []
    const refreshed = RELEASE.match(
      / {6}- name: Refresh the shipped extension list\n {8}run: bun run extensions:snapshot\n\n {6}- run: bun run build\n/gu,
    )
    expect(builds).toHaveLength(3)
    expect(refreshed).toHaveLength(builds.length)
  })
})
