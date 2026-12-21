import { describe, expect, it } from 'vitest'
import { nodeEntryInvocation } from '../node-entry-invocation'

describe("the standalone build's entry (ADR 0095)", () => {
  it('runs the Host in the foreground for `openwaggle host run`', () => {
    expect(nodeEntryInvocation(['host', 'run'])).toEqual({ kind: 'host-run' })
  })

  it.each([[['host', 'run', '--json']], [['host', 'start']], [['run', 'host']], [[]]])(
    'routes %j as a command',
    (argv) => {
      expect(nodeEntryInvocation(argv)).toEqual({ kind: 'command', argv })
    },
  )
})
