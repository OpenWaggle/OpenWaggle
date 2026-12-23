import { describe, expect, it } from 'vitest'
import { parseMcpCliArguments } from '../mcp-cli-arguments'
import { buildSessionsCliPayload } from '../sessions-cli'
import { validateSessionsCliOptions } from '../sessions-cli-option-contract'

function payload(arguments_: readonly string[]) {
  const parsed = parseMcpCliArguments(arguments_)
  const name = parsed.positionals[0] ?? ''
  const rest = { ...parsed, positionals: parsed.positionals.slice(1) }
  validateSessionsCliOptions(name, rest)
  return buildSessionsCliPayload(name, rest, { workingDirectory: '/repo/.worktrees/w1' })
}

describe('Hive CLI worktree commands', () => {
  it('lists the current project from the working directory, or --project', () => {
    expect(payload(['worktrees-list'])).toMatchObject({
      contract: 'session-query-v2',
      request: { query: { operation: 'worktrees-list', workingPath: '/repo/.worktrees/w1' } },
    })
    expect(payload(['worktrees-list', '--project', '/other'])).toMatchObject({
      request: { query: { operation: 'worktrees-list', projectPath: '/other' } },
    })
  })

  it('removes a worktree by its absolute path, resolving a relative one', () => {
    expect(payload(['worktree-remove', '../w2', '--idempotency-key', 'key-1'])).toMatchObject({
      contract: 'session-control-v2',
      request: {
        idempotencyKey: 'key-1',
        command: {
          operation: 'worktree-remove',
          path: '/repo/.worktrees/w2',
          workingPath: '/repo/.worktrees/w1',
        },
      },
    })
    expect(payload(['worktree-remove', '/elsewhere/w3', '--project', '/repo'])).toMatchObject({
      request: {
        command: { operation: 'worktree-remove', path: '/elsewhere/w3', projectPath: '/repo' },
      },
    })
  })

  it('recreates the worktree of a Session, named by id or link', () => {
    expect(payload(['worktree-recreate', 'openwaggle://sessions/session-1'])).toMatchObject({
      contract: 'session-control-v2',
      request: { command: { operation: 'worktree-recreate', sessionId: 'session-1' } },
    })
  })
})
