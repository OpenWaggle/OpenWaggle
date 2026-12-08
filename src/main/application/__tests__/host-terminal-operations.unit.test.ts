import { TERMINAL } from '@shared/constants/resource-limits'
import { beforeEach, describe, expect, it } from 'vitest'
import { terminalSurfaceIdOf } from '../../ports/terminal-event-sink'
import { TerminalRequestInvalidError } from '../../ports/terminal-service'
import {
  FAKE_ATTACH_RESULT,
  FAKE_SURFACE_ID,
  hostOperation,
  PAGE_SURFACE,
  resetTerminalOperationTest,
  serviceMocks,
  VALID_OPEN_INPUT,
} from './host-terminal-operations-test-harness'

describe('Host terminal operations', () => {
  beforeEach(resetTerminalOperationTest)

  it('returns the bounded global terminal activity snapshot', async () => {
    const handler = hostOperation('terminal:get-activity-snapshot')

    await expect(handler()).resolves.toEqual({
      revision: 7,
      summaries: [
        {
          ownerKey: 'session-1',
          terminalId: 'main',
          activityStatus: 'running',
          processName: 'pnpm',
          ports: [5173],
          projectActionPending: false,
        },
      ],
      truncated: false,
    })
    expect(serviceMocks.getActivitySnapshot).toHaveBeenCalledOnce()
  })

  it.each([
    ['terminal:open', 'open', VALID_OPEN_INPUT],
    [
      'terminal:open',
      'open',
      {
        ...VALID_OPEN_INPUT,
        env: {
          OPENWAGGLE_PROJECT_ROOT: '/tmp/project',
          OPENWAGGLE_WORKTREE_PATH: '/tmp/project',
        },
      },
    ],
    ['terminal:restart', 'restart', VALID_OPEN_INPUT],
  ] as const)(
    '%s decodes input, calls %s, and attaches the calling page',
    async (channel, method, input) => {
      const handler = hostOperation(channel)

      const result = await handler(input, PAGE_SURFACE)

      expect(result).toEqual(FAKE_ATTACH_RESULT)
      expect(serviceMocks[method]).toHaveBeenCalledExactlyOnceWith(input)
      expect(serviceMocks.attachSurface).toHaveBeenCalledExactlyOnceWith(
        'session-1::main',
        FAKE_SURFACE_ID,
      )
    },
  )

  it('detaches every terminal a page watched when the page ends', async () => {
    await hostOperation('terminal:open')(VALID_OPEN_INPUT, '77.3')
    await hostOperation('terminal:detach-surface')('77.3')

    expect(serviceMocks.detachSurface).toHaveBeenCalledExactlyOnceWith(
      terminalSurfaceIdOf('connection-1', '77.3'),
    )
  })

  it.each([[undefined], ['77'], ['window'], ['1.2.3'], [77], [`${'9'.repeat(40)}.0`]])(
    'refuses page surface %j before touching a terminal',
    async (pageSurface) => {
      await expect(hostOperation('terminal:open')(VALID_OPEN_INPUT, pageSurface)).rejects.toThrow()
      await expect(hostOperation('terminal:detach-surface')(pageSurface)).rejects.toThrow()

      expect(serviceMocks.open).not.toHaveBeenCalled()
      expect(serviceMocks.attachSurface).not.toHaveBeenCalled()
      expect(serviceMocks.detachSurface).not.toHaveBeenCalled()
    },
  )

  it('terminal:open rejects invalid launch contexts', async () => {
    const handler = hostOperation('terminal:open')
    const invalidInputs = [
      { ...VALID_OPEN_INPUT, ownerKey: '' },
      { ...VALID_OPEN_INPUT, terminalId: '' },
      { ...VALID_OPEN_INPUT, terminalId: 'pane::spoofed-owner' },
      { ...VALID_OPEN_INPUT, cols: TERMINAL.MAX_COLS + 1 },
      { ...VALID_OPEN_INPUT, cols: 80.5 },
      { ...VALID_OPEN_INPUT, rows: TERMINAL.MIN_ROWS - 1 },
      { ...VALID_OPEN_INPUT, cwd: '' },
      { ...VALID_OPEN_INPUT, cwd: 'relative/worktree' },
      { ...VALID_OPEN_INPUT, env: { 'BAD=NAME': 'value' } },
      { ...VALID_OPEN_INPUT, env: { NODE_OPTIONS: '--require /tmp/injected.cjs' } },
      { ...VALID_OPEN_INPUT, env: { VALID_NAME: 'value\0tail' } },
      {
        ...VALID_OPEN_INPUT,
        env: Object.fromEntries(
          Array.from({ length: TERMINAL.ENV_MAX_ENTRIES + 1 }, (_, index) => [
            `VALUE_${String(index)}`,
            'value',
          ]),
        ),
      },
    ]

    for (const input of invalidInputs) {
      await expect(handler(input, PAGE_SURFACE)).rejects.toThrow()
    }
    await expect(handler(null, PAGE_SURFACE)).rejects.toThrow()

    expect(serviceMocks.open).not.toHaveBeenCalled()
    expect(serviceMocks.attachSurface).not.toHaveBeenCalled()
  })

  it.each([
    [
      'terminal:restart',
      [{ ...VALID_OPEN_INPUT, rows: TERMINAL.MAX_ROWS + 1 }, PAGE_SURFACE],
      'restart',
    ],
    ['terminal:detach', ['', 'main', PAGE_SURFACE], 'detachTerminal'],
    ['terminal:clear', ['', 'main'], 'clear'],
    ['terminal:close', ['session-1', '', true], 'close'],
    ['terminal:close', ['session-1', 'main', 'yes'], 'close'],
    ['terminal:close', ['session-1', 'main', 1], 'close'],
  ] as const)('%s refuses %j before calling %s', async (channel, args, method) => {
    const handler = hostOperation(channel)

    await expect(handler(...args)).rejects.toThrow()
    expect(serviceMocks[method]).not.toHaveBeenCalled()
    expect(serviceMocks.attachSurface).not.toHaveBeenCalled()
  })

  it.each([
    [
      'terminal:detach',
      ['session-1', 'main', PAGE_SURFACE],
      'detachTerminal',
      ['session-1', 'main', FAKE_SURFACE_ID],
    ],
    ['terminal:resize', ['session-1', 'main', 120, 40], 'resize', ['session-1', 'main', 120, 40]],
    [
      'terminal:resize',
      ['session-1', 'main', TERMINAL.MIN_COLS, TERMINAL.MIN_ROWS],
      'resize',
      ['session-1', 'main', TERMINAL.MIN_COLS, TERMINAL.MIN_ROWS],
    ],
    [
      'terminal:resize',
      ['session-1', 'main', TERMINAL.MAX_COLS, TERMINAL.MAX_ROWS],
      'resize',
      ['session-1', 'main', TERMINAL.MAX_COLS, TERMINAL.MAX_ROWS],
    ],
    ['terminal:clear', ['session-1', 'main'], 'clear', ['session-1', 'main']],
    ['terminal:close', ['session-1', 'main', true], 'close', ['session-1', 'main', true]],
    ['terminal:close', ['session-1', 'main', false], 'close', ['session-1', 'main', false]],
    ['terminal:assess-close', ['session-1', 'main'], 'assessClose', ['session-1', 'main']],
  ] as const)(
    '%s with %j calls %s for that terminal only',
    async (channel, args, method, expected) => {
      const handler = hostOperation(channel)

      await handler(...args)

      expect(serviceMocks[method]).toHaveBeenCalledExactlyOnceWith(...expected)
      expect(serviceMocks.detachSurface).not.toHaveBeenCalled()
    },
  )

  it('terminal:assess-close returns the main-process impact assessment', async () => {
    const handler = hostOperation('terminal:assess-close')

    await expect(handler('session-1', 'main')).resolves.toEqual({
      disposition: 'confirm',
      reason: 'active',
      processNames: ['pnpm'],
      ports: [5173],
    })
  })

  it('terminal:resize refuses invalid dimensions by name, not as an unknown failure', async () => {
    const handler = hostOperation('terminal:resize')
    const invalidDimensions: [number, number][] = [
      [TERMINAL.MIN_COLS - 1, 40],
      [TERMINAL.MAX_COLS + 1, 40],
      [120, TERMINAL.MIN_ROWS - 1],
      [120, TERMINAL.MAX_ROWS + 1],
      [120, 40.5],
    ]

    for (const [cols, rows] of invalidDimensions) {
      await expect(handler('session-1', 'main', cols, rows)).rejects.toThrow(
        TerminalRequestInvalidError,
      )
    }
    await expect(handler('session-1', 'main', 120, 1)).rejects.toThrow(
      /^The terminal request is not valid: /,
    )
    await expect(handler('session-1', '', 120, 40)).rejects.toThrow()
    await expect(
      handler('s'.repeat(TERMINAL.OWNER_KEY_MAX_LENGTH + 1), 'main', 120, 40),
    ).rejects.toThrow()

    expect(serviceMocks.resize).not.toHaveBeenCalled()
  })
})
