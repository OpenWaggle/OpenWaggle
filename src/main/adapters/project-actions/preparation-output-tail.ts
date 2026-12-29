const OUTPUT_TAIL_LINES = 4
const OUTPUT_TAIL_LINE_MAX_CHARS = 200
const OUTPUT_TAIL_THROTTLE_MS = 150

export function extractSetupOutputTail(output: string, maxLines = OUTPUT_TAIL_LINES) {
  const lines = output
    .split(/\r\n|\n|\r/u)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
  return lines.slice(-maxLines).map((line) => line.slice(0, OUTPUT_TAIL_LINE_MAX_CHARS))
}

export function createSetupOutputTailEmitter(
  readOutput: () => string,
  onOutputTail?: (lines: readonly string[]) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastKey = ''
  const emitNow = () => {
    if (!onOutputTail) return
    const lines = extractSetupOutputTail(readOutput())
    const key = lines.join('\n')
    if (key === lastKey || lines.length === 0) return
    lastKey = key
    onOutputTail(lines)
  }
  return {
    schedule() {
      if (!onOutputTail || timer) return
      timer = setTimeout(() => {
        timer = undefined
        emitNow()
      }, OUTPUT_TAIL_THROTTLE_MS)
    },
    flush() {
      if (timer) {
        clearTimeout(timer)
        timer = undefined
      }
      emitNow()
    },
  }
}
