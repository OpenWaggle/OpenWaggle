/**
 * The terminal reads and writes Effect's Terminal and Stdio do not offer (ADR 0089): they know
 * only `process.stdin` and `process.stdout` and read a line in cooked mode, where Ctrl-C reaches
 * the process as SIGINT. Here a command tells whether a descriptor is a terminal, asks on the
 * controlling terminal through tty streams that close cleanly (a file read of /dev/tty keeps the
 * process alive until a line is typed), reads lines in raw mode where Ctrl-C is a keypress, and
 * hands a library that takes a Node Writable one that writes synchronously.
 */
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { isatty, ReadStream, WriteStream } from 'node:tty'
import { osPlatform } from '../platform/platform-info'
import { closeDescriptor, openOwnedDescriptor } from '../protected-files/protected-files'

/** Whether `descriptor` is a terminal. */
export function isTerminalDescriptor(descriptor: number) {
  return isatty(descriptor)
}

/**
 * A Node Writable whose every chunk `write` writes synchronously, for a library that takes a
 * Writable (the MCP SDK's stdio transport); a thrown error fails that write.
 */
export function syncWritable(write: (chunk: Uint8Array | string) => void) {
  return new Writable({
    write(chunk: Uint8Array | string, _encoding, callback) {
      try {
        write(chunk)
        callback()
      } catch (error) {
        callback(error instanceof Error ? error : new Error(String(error)))
      }
    },
  })
}

/** A terminal to ask on: where the answer is read and the question written. */
export interface LineTerminal {
  readonly input: NodeJS.ReadableStream
  readonly output: NodeJS.WritableStream
}

/** The controlling terminal, and how to close its streams. */
export interface OpenedTerminal extends LineTerminal {
  readonly close: () => void
}

const CONTROLLING_TERMINAL = '/dev/tty'

/**
 * The process's controlling terminal as tty streams, or `null` on Windows or without one. The
 * streams close cleanly, unlike a file read of /dev/tty, which holds the process until a line
 * is typed.
 */
export function openControllingTerminal() {
  if (osPlatform() === 'win32') return null
  let inputDescriptor: number | undefined
  let outputDescriptor: number
  try {
    // Both before either stream, which then owns its descriptor.
    inputDescriptor = openOwnedDescriptor(CONTROLLING_TERMINAL, 'read')
    outputDescriptor = openOwnedDescriptor(CONTROLLING_TERMINAL, 'write')
  } catch {
    if (inputDescriptor !== undefined) closeDescriptor(inputDescriptor)
    return null
  }
  const input = new ReadStream(inputDescriptor)
  const output = new WriteStream(outputDescriptor)
  const opened: OpenedTerminal = {
    input,
    output,
    close: () => {
      input.destroy()
      output.destroy()
    },
  }
  return opened
}

/** A line typed, Ctrl-C while asking, or the end of input (Ctrl-D, or the stream ended). */
export type LineAnswer =
  | { readonly kind: 'line'; readonly text: string }
  | { readonly kind: 'interrupted' }
  | { readonly kind: 'ended' }

interface RawTtyReadable extends NodeJS.ReadableStream {
  readonly isTTY: true
  readonly isRaw?: boolean
  setRawMode: (mode: boolean) => void
}

function isRawTtyInput(stream: NodeJS.ReadableStream): stream is RawTtyReadable {
  return (
    'isTTY' in stream &&
    stream.isTTY === true &&
    'setRawMode' in stream &&
    typeof stream.setRawMode === 'function'
  )
}

/**
 * Asks for a secret (API key, token) on `terminal` without echoing typed characters when `input`
 * is a TTY. Falls back to `openLinePrompt` on non-TTY streams (such as tests).
 */
export function askSecretLine(terminal: LineTerminal, question: string, signal?: AbortSignal) {
  if (!isRawTtyInput(terminal.input)) {
    const prompt = openLinePrompt(terminal)
    return prompt.askLine(question, signal).finally(() => prompt.close())
  }
  const ttyInput = terminal.input
  const setRawMode = ttyInput.setRawMode.bind(ttyInput)
  return new Promise<LineAnswer>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'))
      return
    }
    const previousRaw = Boolean(ttyInput.isRaw)
    let value = ''
    let settled = false
    const cleanup = () => {
      ttyInput.removeListener('data', onData)
      ttyInput.removeListener('end', onEnd)
      ttyInput.removeListener('error', onError)
      signal?.removeEventListener('abort', onAbort)
      try {
        setRawMode(previousRaw)
      } catch {
        // Stream may already be closed.
      }
      ttyInput.pause()
    }
    const finish = (answer: LineAnswer) => {
      if (settled) return
      settled = true
      cleanup()
      terminal.output.write('\n')
      resolve(answer)
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      terminal.output.write('\n')
      reject(signal?.reason instanceof Error ? signal.reason : new Error('Aborted'))
    }
    const onEnd = () => finish({ kind: 'ended' })
    const onError = (error: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      for (const character of text) {
        if (character === '\x03') {
          finish({ kind: 'interrupted' })
          return
        }
        if (character === '\x04') {
          finish({ kind: 'ended' })
          return
        }
        if (character === '\r' || character === '\n') {
          finish({ kind: 'line', text: value })
          return
        }
        if (character === '\x7f' || character === '\x08') {
          value = value.slice(0, -1)
          continue
        }
        if (character >= ' ') value += character
      }
    }
    terminal.output.write(question)
    setRawMode(true)
    ttyInput.resume()
    ttyInput.on('data', onData)
    ttyInput.once('end', onEnd)
    ttyInput.once('error', onError)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Asks questions on `terminal`, one line each, until closed. On a terminal the line is read in
 * raw mode, so Ctrl-C answers `interrupted` instead of reaching the process as SIGINT. A question
 * asked with an aborted `signal` rejects with readline's AbortError.
 */
export function openLinePrompt(terminal: LineTerminal) {
  const prompt = createInterface({ input: terminal.input, output: terminal.output })
  let ended = false
  const asking = new Set<(answer: LineAnswer) => void>()
  const answerAll = (answer: LineAnswer) => {
    for (const settle of asking) settle(answer)
  }
  prompt.on('SIGINT', () => answerAll({ kind: 'interrupted' }))
  prompt.once('close', () => {
    ended = true
    answerAll({ kind: 'ended' })
  })
  return {
    askLine(question: string, signal?: AbortSignal) {
      if (ended) return Promise.resolve<LineAnswer>({ kind: 'ended' })
      const settled = new AbortController()
      const asked = prompt.question(question, {
        signal: signal ? AbortSignal.any([signal, settled.signal]) : settled.signal,
      })
      return new Promise<LineAnswer>((resolve, reject) => {
        const settle = (answer: LineAnswer) => {
          asking.delete(settle)
          // Ends readline's question, so a later one is not answered by this one's line.
          settled.abort()
          resolve(answer)
        }
        asking.add(settle)
        asked.then(
          (text) => settle({ kind: 'line', text }),
          (error: unknown) => {
            if (settled.signal.aborted) return
            asking.delete(settle)
            reject(error)
          },
        )
      })
    },
    close: () => prompt.close(),
  }
}
