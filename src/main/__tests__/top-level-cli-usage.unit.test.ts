import { USAGE_STATISTICS_DOCS_URL } from '@shared/constants/usage-statistics'
import { describe, expect, it } from 'vitest'
import { standaloneCliUsage } from '../standalone-cli-usage'
import { topLevelCliUsage } from '../top-level-cli-usage'

const MAX_HELP_LINE_LENGTH = 80

describe('top-level CLI usage', () => {
  it('names the usage statistics, how to turn them off, and where they are documented', () => {
    const usage = topLevelCliUsage('1.2.3')

    expect(usage).toContain('anonymous usage statistics')
    expect(usage).toContain("switch in the desktop app's Settings")
    expect(usage).toContain(USAGE_STATISTICS_DOCS_URL)
  })

  it('says DO_NOT_TRACK applies only to the processes it is set for', () => {
    const usage = topLevelCliUsage('1.2.3').replaceAll('\n', ' ')

    expect(usage).toContain('DO_NOT_TRACK=1 turns them off only for the processes started with it')
    expect(usage).toContain('including a Session Host that such a command starts')
    expect(usage).toContain(
      'A Session Host that is already running, or one the desktop app starts, keeps its own environment',
    )
  })

  it('keeps the statistics paragraph within a standard terminal width', () => {
    const lines = topLevelCliUsage('1.2.3').split('\n')
    const start = lines.findIndex((line) => line.includes('anonymous usage statistics'))
    const paragraph = lines.slice(start, lines.indexOf('', start))

    expect(paragraph.length).toBeGreaterThan(0)
    for (const line of paragraph) expect(line.length).toBeLessThanOrEqual(MAX_HELP_LINE_LENGTH)
  })

  // The desktop app's binary opens windows; ADR 0095's standalone build does not, and updates itself.
  it('lists the window routes in the desktop build only, and the updater in both', () => {
    const desktop = topLevelCliUsage('1.2.3')
    const standalone = standaloneCliUsage('1.2.3')

    expect(desktop).toContain('Open the desktop app on a project')
    expect(desktop).toMatch(/^ {2}update {7}Check for/mu)
    expect(standalone).not.toContain('Open the desktop app')
    expect(standalone).toMatch(/^ {2}update {7}Check for/mu)
    expect(standalone).toContain('  mcp          Manage MCP servers')
    expect(standalone).toContain('  recovery     Inspect')
    expect(standalone).toContain('  openwaggle <command> [args]   Run a command\n')
  })

  // A server has no desktop app on it: its help turns usage statistics off by the environment.
  it('turns usage statistics off by DO_NOT_TRACK in the standalone help, not the desktop app', () => {
    const lines = standaloneCliUsage('1.2.3').split('\n')
    const start = lines.findIndex((line) => line.includes('anonymous usage statistics'))
    const paragraph = lines.slice(start, lines.indexOf('', start))
    const text = paragraph.join(' ')

    expect(text).toContain(USAGE_STATISTICS_DOCS_URL)
    expect(text).not.toContain('desktop app')
    expect(text).toContain('DO_NOT_TRACK=1 turns them off for the processes started with it')
    expect(text).toContain("a service Host needs DO_NOT_TRACK=1 in its service's environment")
    for (const line of paragraph) expect(line.length).toBeLessThanOrEqual(MAX_HELP_LINE_LENGTH)
  })
})
