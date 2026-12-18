import { closeSync, openSync } from 'node:fs'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  isTerminalDescriptor,
  openControllingTerminal,
  openLinePrompt,
  syncWritable,
} from '../terminal-io'

const platform = vi.hoisted(() => {
  const state: { name: NodeJS.Platform } = { name: 'darwin' }
  return state
})
const descriptors = vi.hoisted(() => ({
  open: vi.fn<(path: string, access: 'read' | 'write') => number>(),
  close: vi.fn<(descriptor: number) => void>(),
}))

vi.mock('../../platform/platform-info', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/platform-info')>()),
  osPlatform: () => platform.name,
}))
vi.mock('../../protected-files/protected-files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../protected-files/protected-files')>()),
  openOwnedDescriptor: descriptors.open,
  closeDescriptor: descriptors.close,
}))

/** A terminal on in-memory streams; `tty` makes readline read it in raw mode, as on a terminal. */
function terminal(tty = false) {
  const input = new PassThrough()
  const output = new PassThrough()
  if (tty) Object.assign(output, { isTTY: true, columns: 80 })
  const written: string[] = []
  output.on('data', (chunk: Buffer) => written.push(chunk.toString()))
  return { input, output, written }
}

afterEach(() => {
  platform.name = 'darwin'
  descriptors.open.mockReset()
  descriptors.close.mockReset()
})

describe('isTerminalDescriptor', () => {
  it('tells a file from a terminal', async () => {
    const file = path.join(await temporaryTestDirectory('ow-terminal-io-'), 'file')
    const descriptor = openSync(file, 'w')
    try {
      expect(isTerminalDescriptor(descriptor)).toBe(false)
    } finally {
      closeSync(descriptor)
    }
  })
})

describe('syncWritable', () => {
  it('writes each chunk through `write`, and fails the write that throws', async () => {
    const chunks: string[] = []
    const writable = syncWritable((chunk) => {
      const text = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)
      if (text === 'refused') throw new Error('descriptor closed')
      chunks.push(text)
    })

    await new Promise<void>((resolve) => writable.write('first', () => resolve()))
    expect(chunks).toEqual(['first'])
    const failed = new Promise<unknown>((resolve) => writable.once('error', resolve))
    writable.write('refused')
    await expect(failed).resolves.toMatchObject({ message: 'descriptor closed' })
  })
})

describe('openControllingTerminal', () => {
  it('has none on Windows', () => {
    platform.name = 'win32'

    expect(openControllingTerminal()).toBeNull()
    expect(descriptors.open).not.toHaveBeenCalled()
  })

  it('closes the read side when the write side cannot open', () => {
    descriptors.open.mockReturnValueOnce(41).mockImplementationOnce(() => {
      throw new Error('ENXIO: no controlling terminal')
    })

    expect(openControllingTerminal()).toBeNull()
    expect(descriptors.open).toHaveBeenCalledWith('/dev/tty', 'read')
    expect(descriptors.close).toHaveBeenCalledWith(41)
  })
})

describe('openLinePrompt', () => {
  it('asks a question and answers the typed line, then the next', async () => {
    const { input, output, written } = terminal()
    const prompt = openLinePrompt({ input, output })

    const first = prompt.askLine('Name? ')
    input.write('Ada\n')
    await expect(first).resolves.toEqual({ kind: 'line', text: 'Ada' })
    const second = prompt.askLine('Again? ')
    input.write('Grace\n')
    await expect(second).resolves.toEqual({ kind: 'line', text: 'Grace' })
    prompt.close()

    expect(written.join('')).toContain('Name? ')
  })

  it('answers ended when the input ends, and for every later question', async () => {
    const { input, output } = terminal()
    const prompt = openLinePrompt({ input, output })

    const asked = prompt.askLine('Name? ')
    input.end()

    await expect(asked).resolves.toEqual({ kind: 'ended' })
    await expect(prompt.askLine('Again? ')).resolves.toEqual({ kind: 'ended' })
  })

  it('answers interrupted for Ctrl-C on a terminal, and a later question takes its own line', async () => {
    const { input, output } = terminal(true)
    const prompt = openLinePrompt({ input, output })

    const asked = prompt.askLine('Allow? ')
    input.write('\u0003')
    await expect(asked).resolves.toEqual({ kind: 'interrupted' })
    const next = prompt.askLine('Allow? ')
    input.write('y\r')
    await expect(next).resolves.toEqual({ kind: 'line', text: 'y' })
    prompt.close()
  })

  it('rejects a question whose signal aborts', async () => {
    const { input, output } = terminal()
    const prompt = openLinePrompt({ input, output })
    const aborted = new AbortController()

    const asked = prompt.askLine('Allow? ', aborted.signal)
    aborted.abort()

    await expect(asked).rejects.toMatchObject({ name: 'AbortError' })
    prompt.close()
  })
})
