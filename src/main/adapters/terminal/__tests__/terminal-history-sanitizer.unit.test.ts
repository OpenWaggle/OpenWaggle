import { stripTerminalQuerySequences } from '@shared/utils/terminal-escape-sequences'
import { describe, expect, it } from 'vitest'
import {
  createTerminalHistorySanitizer,
  stripTerminalReplaySequences,
} from '../terminal-history-sanitizer'

const ESC = '\x1b'
const BEL = '\x07'
const ST = '\x1b\\'

const STRIPPED_QUERY_SEQUENCES = [
  `${ESC}[6n`, // DSR cursor position report request
  `${ESC}[5n`, // DSR status report request
  `${ESC}[c`, // primary DA
  `${ESC}[0c`, // primary DA with parameter
  `${ESC}[>c`, // secondary DA
  `${ESC}[>0c`, // secondary DA with parameter
  `${ESC}[>0q`, // XTVERSION probe
  `${ESC}[>q`, // XTVERSION probe without parameter
  `${ESC}[?2026$p`, // DECRQM (synchronized output)
  `${ESC}[?u`, // kitty keyboard protocol query
  `${ESC}]11;?${BEL}`, // OSC 11 background color query (BEL)
  `${ESC}]10;?${BEL}`, // OSC 10 foreground color query (BEL)
  `${ESC}]12;?${BEL}`, // OSC 12 cursor color query (BEL)
  `${ESC}]10;?${ST}`, // OSC 10 color query (ST)
  `${ESC}]4;0;?${ST}`, // OSC 4 palette query, as Pi's TUI sends for colours 0-15 (#385)
  `${ESC}]4;15;?${BEL}`, // OSC 4 palette query (BEL)
  `${ESC}]4;1;?;2;?${ST}`, // OSC 4 with several palette queries
  `${ESC}]5;0;?${ST}`, // OSC 5 special colour query
  `${ESC}]10;?;?${BEL}`, // OSC 10 chained foreground and background query
  `${ESC}]17;?${ST}`, // OSC 17 highlight background query
  `${ESC}]19;?${ST}`, // OSC 19 highlight foreground query
  `${ESC}]52;c;?${BEL}`, // OSC 52 clipboard read
  `${ESC}P$qm${ST}`, // DECRQSS (SGR)
  `${ESC}P$q"q${ST}`, // DECRQSS (DECSCA)
  `${ESC}[?996n`, // colour scheme query
  `${ESC}[=c`, // tertiary DA
  `${ESC}[4$p`, // ANSI DECRQM
  `${ESC}[14t`, // XTWINOPS window size in pixels
  `${ESC}[18t`, // XTWINOPS text area size in characters
  `${ESC}[21t`, // XTWINOPS title report
  `${ESC}Z`, // DECID
] as const

const PRESERVED_SEQUENCES = [
  `${ESC}[38;5;196m`, // 256-color SGR
  `${ESC}[0m`, // SGR reset
  `${ESC}[2A`, // cursor up
  `${ESC}[2J`, // erase display
  `${ESC}[H`, // cursor home
  `${ESC}[24;80R`, // DSR response (final `R`)
  `${ESC}]0;OpenWaggle${BEL}`, // OSC title set (BEL)
  `${ESC}]2;OpenWaggle${ST}`, // OSC title set (ST)
  `${ESC}c`, // two-byte RIS reset
  `${ESC}]4;1;rgb:cc/00/00${ST}`, // OSC 4 palette set
  `${ESC}]10;#ffffff${BEL}`, // OSC 10 foreground set
  `${ESC}]104;1${ST}`, // OSC 104 palette reset
  `${ESC}]52;c;Zm9v${BEL}`, // OSC 52 clipboard write (stripped only on cold replay)
  `${ESC}[8;24;80t`, // XTWINOPS resize request, not a report
  `${ESC}[22;0t`, // XTWINOPS title push
  `${ESC}[?1004h`, // focus reporting mode
] as const

describe('stripTerminalQuerySequences', () => {
  it('strips every supported query sequence', () => {
    for (const query of STRIPPED_QUERY_SEQUENCES) {
      expect(stripTerminalQuerySequences(query), JSON.stringify(query)).toBe('')
    }
  })

  it('strips DECRQM responses alongside queries (body ending `$`)', () => {
    expect(stripTerminalQuerySequences(`${ESC}[?2026;2$y`)).toBe('')
  })

  it('strips DCS XTGETTCAP requests but keeps DCS responses', () => {
    expect(stripTerminalQuerySequences(`${ESC}P+q5445${ST}`)).toBe('')
    const response = `${ESC}P1$r0;1;0${ST}`
    expect(stripTerminalQuerySequences(response)).toBe(response)
  })

  it('preserves normal escape sequences', () => {
    for (const sequence of PRESERVED_SEQUENCES) {
      expect(stripTerminalQuerySequences(sequence), JSON.stringify(sequence)).toBe(sequence)
    }
  })

  it('preserves live display modes for same-process reattachment', () => {
    const modes = `${ESC}[?1049h${ESC}[?1006h${ESC}[?2004h`
    expect(stripTerminalQuerySequences(modes)).toBe(modes)
  })

  it('preserves plain text around stripped queries', () => {
    const text = `hello${ESC}[31mred${ESC}[0m${ESC}[6n world`
    expect(stripTerminalQuerySequences(text)).toBe('hello\x1b[31mred\x1b[0m world')
  })

  it('strips multiple queries in one chunk', () => {
    const text = `${ESC}[6na${ESC}[?ub${ESC}]11;?${BEL}c`
    expect(stripTerminalQuerySequences(text)).toBe('abc')
  })

  it('keeps unrecognized two-byte escape sequences', () => {
    expect(stripTerminalQuerySequences('a\x1bb')).toBe('a\x1bb')
  })

  it('leaves query-free text untouched', () => {
    const text = 'plain output with no escapes at all'
    expect(stripTerminalQuerySequences(text)).toBe(text)
  })
})

describe('createTerminalHistorySanitizer', () => {
  it('returns empty output for empty chunks', () => {
    const sanitizer = createTerminalHistorySanitizer()
    expect(sanitizer.feed('')).toBe('')
  })

  it('matches the one-shot strip for complete chunks', () => {
    const sanitizer = createTerminalHistorySanitizer()
    const text = `built${ESC}[6nin${ESC}]11;?${BEL}one chunk`
    expect(sanitizer.feed(text)).toBe('builtinone chunk')
  })

  it('carries a pending escape tail across feed calls', () => {
    const sanitizer = createTerminalHistorySanitizer()
    expect(sanitizer.feed('out: ')).toBe('out: ')
    expect(sanitizer.feed(`${ESC}[6`)).toBe('')
    expect(sanitizer.pendingRawTail()).toBe(`${ESC}[6`)
    expect(sanitizer.feed('n done')).toBe(' done')
    expect(sanitizer.pendingRawTail()).toBe('')
  })

  it('carries pending OSC bodies across feed calls', () => {
    const sanitizer = createTerminalHistorySanitizer()
    expect(sanitizer.feed(`before${ESC}]11`)).toBe('before')
    expect(sanitizer.feed(`;?${BEL}after`)).toBe('after')
  })

  it('strips queries split at every chunk boundary', () => {
    for (const query of STRIPPED_QUERY_SEQUENCES) {
      for (let cut = 0; cut <= query.length; cut += 1) {
        const sanitizer = createTerminalHistorySanitizer()
        const first = sanitizer.feed(`pre${query.slice(0, cut)}`)
        const second = sanitizer.feed(`${query.slice(cut)} post`)
        expect(first + second, `split at ${cut} of ${JSON.stringify(query)}`).toBe('pre post')
      }
    }
  })

  it('keeps sanitized output intact when a query straddles three chunks', () => {
    const sanitizer = createTerminalHistorySanitizer()
    const first = sanitizer.feed(`a${ESC}[?20`)
    const second = sanitizer.feed('26')
    const third = sanitizer.feed('$p b')
    expect(first + second + third).toBe('a b')
  })

  it('holds a pending tail up to the size bound', () => {
    const sanitizer = createTerminalHistorySanitizer()
    // 64 chars total: ESC + '[' + 62 param bytes — exactly at the bound.
    expect(sanitizer.feed(`${ESC}[${'0'.repeat(62)}`)).toBe('')
    expect(sanitizer.feed('?2026$p ok')).toBe(' ok')
  })

  it('drops pending tails beyond the size bound', () => {
    const sanitizer = createTerminalHistorySanitizer()
    // ESC + '[' + 4200 param bytes: past the raised hold bound, the tail is
    // dropped rather than held, so the next chunk is emitted as plain text.
    expect(sanitizer.feed(`${ESC}[${'0'.repeat(4_200)}`)).toBe('')
    expect(sanitizer.feed('ok')).toBe('ok')
  })

  it('still preserves complete non-query sequences split across chunks', () => {
    const sanitizer = createTerminalHistorySanitizer()
    const first = sanitizer.feed(`x${ESC}[38;5;19`)
    const second = sanitizer.feed('6mY')
    expect(first + second).toBe(`x${ESC}[38;5;196mY`)
  })
})

describe('oversized incomplete tails', () => {
  const longPayload = `cmd-${'x'.repeat(500)}`

  it('holds an incomplete shell-integration OSC longer than 64 bytes across chunks', () => {
    const sanitizer = createTerminalHistorySanitizer()
    // OSC 133 is shell integration, not a query: held while incomplete, then
    // preserved intact once the BEL terminator arrives.
    expect(sanitizer.feed(`${ESC}]133;C;${longPayload}`)).toBe('')
    expect(sanitizer.feed(`${BEL}tail`)).toBe(`${ESC}]133;C;${longPayload}${BEL}tail`)
  })

  it('strips an OSC color query longer than 64 bytes split across chunks', () => {
    const sanitizer = createTerminalHistorySanitizer()
    expect(sanitizer.feed(`${ESC}]11;?;${'p'.repeat(300)}`)).toBe('')
    expect(sanitizer.feed(`${ST}tail`)).toBe('tail')
  })

  it('preserves a complete long non-query OSC split across chunks', () => {
    const sanitizer = createTerminalHistorySanitizer()
    const first = sanitizer.feed(`${ESC}]2;${longPayload}`)
    const second = sanitizer.feed(`${BEL}done`)
    expect(first + second).toBe(`${ESC}]2;${longPayload}${BEL}done`)
  })
})

describe('cold terminal replay sanitation', () => {
  it('strips DECSET and DECRST modes while preserving printable and color output', () => {
    const history = [
      'before',
      `${ESC}[31mred${ESC}[0m`,
      `${ESC}[?1049h`,
      `${ESC}[?1000;1006h`,
      `${ESC}[?2004h`,
      'inside',
      `${ESC}[?2004l`,
      `${ESC}[?1000;1006l`,
      `${ESC}[?1049l`,
      'after',
    ].join('')

    expect(stripTerminalReplaySequences(history)).toBe(`before${ESC}[31mred${ESC}[0minsideafter`)
  })

  it('strips keyboard protocols, ANSI modes, clipboard writes, and terminal reset', () => {
    const history = [
      'a',
      `${ESC}[4h`,
      `${ESC}[>4;2m`,
      `${ESC}[=3u`,
      `${ESC}[<u`,
      `${ESC}]52;c;Zm9v${BEL}`,
      `${ESC}=`,
      `${ESC}c`,
      'b',
    ].join('')

    expect(stripTerminalReplaySequences(history)).toBe('ab')
  })

  it('drops a truncated mode setter instead of replaying an escape fragment', () => {
    expect(stripTerminalReplaySequences(`safe${ESC}[?1049`)).toBe('safe')
  })

  it('keeps only printable text and standard SGR from a dead TUI transcript', () => {
    const history = [
      'before',
      `${ESC}[31mred${ESC}[0m`,
      `${ESC}[2J`,
      `${ESC}[H`,
      `${ESC}[4;20r`,
      `${ESC}[3A`,
      `${ESC}[2K`,
      `${ESC}[s`,
      `${ESC}[u`,
      `${ESC}]8;;https://example.com${ST}`,
      `${ESC}]8;;${ST}`,
      `${ESC}7`,
      `${ESC}8`,
      'after',
    ].join('')

    expect(stripTerminalReplaySequences(history)).toBe(`before${ESC}[31mred${ESC}[0mafter`)
  })

  it('strips private SGR extensions while retaining colon-form colors', () => {
    const history = `${ESC}[>4;2m${ESC}[38:2::1:2:3mcolor${ESC}[0m`

    expect(stripTerminalReplaySequences(history)).toBe(`${ESC}[38:2::1:2:3mcolor${ESC}[0m`)
  })

  it('removes C0 side effects and 8-bit C1 protocol introducers', () => {
    const history = `a\x07\x0e\x9b2Jb\x9d52;c;payload\x07c\n`

    expect(stripTerminalReplaySequences(history)).toBe('a2Jb52;c;payloadc\n')
  })

  it("keeps a line editor's moves within its line, and drops every other cursor move and erase", () => {
    const edits = [
      '\b',
      `${ESC}[C`,
      `${ESC}[3D`,
      `${ESC}[K`,
      `${ESC}[0K`,
      `${ESC}[1P`,
      `${ESC}[2@`,
      `${ESC}[4X`,
    ]
    const dropped = [
      `${ESC}[1K`,
      `${ESC}[2K`,
      `${ESC}[?K`,
      `${ESC}[A`,
      `${ESC}[5G`,
      `${ESC}[2J`,
      `${ESC}[1;5D`,
    ]

    expect(stripTerminalReplaySequences(`a${edits.join('')}b`)).toBe(`a${edits.join('')}b`)
    expect(stripTerminalReplaySequences(`a${dropped.join('')}b`)).toBe('ab')
  })
})
