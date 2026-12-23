import { describe, expect, it } from 'vitest'
import { executedSources, sourceMapSegments } from '../main-bundle-evaluated-sources'
import {
  commandRunError,
  coverageEnvironment,
  SERVER_CLI_ENTRY,
  serverCliEvaluationFailures,
  STANDALONE_CLI_RUNS,
  STANDALONE_UPDATE_ENTRY,
  standaloneRunExpectations,
  standaloneCliSkipReason,
} from '../main-bundle-server-cli-probe'

const COMMANDS_ENTRY_SOURCE = 'src/main/command-cli-entry.ts'

/**
 * A two-line bundle: `a.ts` maps to offsets 0 and 3 (line 2, column 0), `b.ts` to offset 1.
 * "AAAA" is column 0 of source 0; "CCAA" adds one column and one source; ";" starts line 2;
 * "ADAA" goes back one source, to `a.ts`.
 */
const CODE = 'AB\nCD'
const MAP = { sources: ['../../src/a.ts', '../../src/b.ts'], mappings: 'AAAA,CCAA;ADAA' }

describe('sourceMapSegments', () => {
  it('decodes each segment with a source to its line, column and source index', () => {
    expect(sourceMapSegments(MAP.mappings)).toEqual([
      { line: 0, column: 0, source: 0 },
      { line: 0, column: 1, source: 1 },
      { line: 1, column: 0, source: 0 },
    ])
  })

  it('reads multi-digit values and skips a segment that names no source', () => {
    // "gB" is +16 columns in two digits; "C" alone is a column with no source.
    expect(sourceMapSegments('C,gBCAA')).toEqual([{ line: 0, column: 17, source: 1 }])
  })

  it('fails on a character outside base64', () => {
    expect(() => sourceMapSegments('A!AA')).toThrow('The source map has a bad character at 1.')
  })
})

describe('executedSources', () => {
  it('counts a source whose code sits in a range V8 ran, as a repository path', () => {
    const functions = [{ ranges: [{ startOffset: 0, endOffset: 5, count: 1 }] }]

    expect(executedSources({ code: CODE, map: MAP, functions })).toEqual(['src/a.ts', 'src/b.ts'])
  })

  it('reads the innermost range: a function never called inside one that ran', () => {
    const functions = [
      { ranges: [{ startOffset: 0, endOffset: 5, count: 1 }] },
      { ranges: [{ startOffset: 1, endOffset: 2, count: 0 }] },
    ]

    expect(executedSources({ code: CODE, map: MAP, functions })).toEqual(['src/a.ts'])
  })

  it('counts nothing outside every range, and nothing in a range that never ran', () => {
    const functions = [
      { ranges: [{ startOffset: 1, endOffset: 2, count: 0 }] },
      { ranges: [{ startOffset: 4, endOffset: 5, count: 1 }] },
    ]

    expect(executedSources({ code: CODE, map: MAP, functions })).toEqual([])
  })
})

describe('serverCliEvaluationFailures', () => {
  const COMMANDS = 'src/main/command-cli-entry.ts'
  const route = {
    label: 'cli-main.js setup --help',
    route: true,
    required: [SERVER_CLI_ENTRY],
    forbidden: [],
    evaluated: [COMMANDS, SERVER_CLI_ENTRY],
    error: null,
  }
  const start = {
    label: 'index.js --version',
    route: false,
    required: [COMMANDS],
    forbidden: [],
    evaluated: ['src/main/index.ts', COMMANDS],
    error: null,
  }

  it('passes starts that evaluate no server CLI module when each evaluates what it must', () => {
    expect(serverCliEvaluationFailures([start, route])).toEqual([])
  })

  it('fails a start that evaluates a server CLI module', () => {
    const evaluated = [...start.evaluated, 'src/main/adapters/server-cli/setup-cli.ts']

    expect(serverCliEvaluationFailures([{ ...start, evaluated }, route])).toEqual([
      expect.stringContaining(
        '`index.js --version` evaluates src/main/adapters/server-cli/setup-cli.ts;',
      ),
    ])
  })

  it("fails a command's route that evaluates another command's entry", () => {
    const setup = {
      ...route,
      forbidden: [STANDALONE_UPDATE_ENTRY],
      evaluated: [...route.evaluated, STANDALONE_UPDATE_ENTRY],
    }
    const update = {
      label: 'cli-main.js update --help',
      route: true,
      required: [STANDALONE_UPDATE_ENTRY],
      forbidden: [SERVER_CLI_ENTRY],
      evaluated: ['src/main/node-command-entry.ts', STANDALONE_UPDATE_ENTRY, SERVER_CLI_ENTRY],
      error: null,
    }

    expect(serverCliEvaluationFailures([start, setup, update])).toEqual([
      expect.stringContaining(`\`cli-main.js setup --help\` evaluates ${STANDALONE_UPDATE_ENTRY};`),
      expect.stringContaining(`\`cli-main.js update --help\` evaluates ${SERVER_CLI_ENTRY};`),
    ])
  })

  it('fails a run that evaluates none of what it must, since the probe then sees nothing', () => {
    expect(
      serverCliEvaluationFailures([
        { ...route, evaluated: [COMMANDS] },
        { ...start, evaluated: ['src/main/index.ts'] },
      ]),
    ).toEqual([
      expect.stringContaining(`\`cli-main.js setup --help\` evaluated no ${SERVER_CLI_ENTRY}`),
      expect.stringContaining(`\`index.js --version\` evaluated no ${COMMANDS}`),
    ])
  })

  it('fails a run the probe could not measure, with its error', () => {
    const failed = { ...start, evaluated: [], error: 'TypeError: app.getPath is not a string' }

    expect(serverCliEvaluationFailures([failed, route])).toEqual([
      '`index.js --version` could not be measured: TypeError: app.getPath is not a string',
    ])
  })
})

describe('the standalone runs the probe makes', () => {
  // The lists check:main-bundle runs against cli-main.js: a route that loses its forbidden entry
  // would let setup --help evaluate the updater (or update --help the other commands) unseen.
  it('requires and forbids exactly these entries on each run', () => {
    expect(
      STANDALONE_CLI_RUNS.map(({ argv, route }) => ({
        argv,
        ...standaloneRunExpectations(route),
      })),
    ).toEqual([
      { argv: ['--version'], route: false, required: [COMMANDS_ENTRY_SOURCE], forbidden: [] },
      {
        argv: ['setup', '--help'],
        route: true,
        required: [SERVER_CLI_ENTRY],
        forbidden: [STANDALONE_UPDATE_ENTRY],
      },
      {
        argv: ['update', '--help'],
        route: true,
        required: [STANDALONE_UPDATE_ENTRY],
        forbidden: [SERVER_CLI_ENTRY],
      },
    ])
  })
})

describe('commandRunError', () => {
  it('passes a run that exited with code 0', () => {
    expect(commandRunError({ status: 0, signal: null, stderr: 'a warning\n' })).toBeNull()
  })

  it('reports a failed exit with what the run wrote to stderr', () => {
    expect(commandRunError({ status: 1, signal: null, stderr: 'error: no Node\n' })).toBe(
      'it exited with code 1: error: no Node',
    )
  })

  it('reports a run that never ended or never started, with its stderr', () => {
    expect(
      commandRunError({
        status: null,
        signal: 'SIGTERM',
        error: new Error('spawnSync node ETIMEDOUT'),
        stderr: '',
      }),
    ).toBe('spawnSync node ETIMEDOUT, signal SIGTERM: no stderr')
  })
})

describe('standaloneCliSkipReason', () => {
  it('skips the real standalone run on Windows only', () => {
    expect(standaloneCliSkipReason('win32')).toContain('skipped on Windows')
    expect(standaloneCliSkipReason('linux')).toBeNull()
    expect(standaloneCliSkipReason('darwin')).toBeNull()
  })
})

describe('coverageEnvironment', () => {
  // V8 reports a function compiled from Node's code cache imprecisely, so a run must compile anew.
  it('writes coverage to the folder and turns off the compile cache', () => {
    expect(coverageEnvironment('/tmp/coverage')).toEqual({
      NODE_V8_COVERAGE: '/tmp/coverage',
      NODE_DISABLE_COMPILE_CACHE: '1',
    })
  })
})
