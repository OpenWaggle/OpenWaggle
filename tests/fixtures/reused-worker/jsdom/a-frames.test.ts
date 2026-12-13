/// <reference types="vitest/globals" />
import { appendFileSync } from 'node:fs'
// Vitest runs larger files first when it has no timings: this one must run before the other.
// ................................................................................................
function removeFocusedButton() {
  const button = document.createElement('button')
  document.body.append(button)
  button.focus()
  button.remove()
}
it('leaves a focus fixup to fake timers', () => {
  vi.useFakeTimers()
  removeFocusedButton()
  vi.useRealTimers()
})
it('leaves a frame callback and a focus fixup pending', () => {
  appendFileSync(process.env.PID_LOG!, process.pid + '\n')
  requestAnimationFrame(() => undefined)
  removeFocusedButton()
  document.documentElement.append(document.createElement('aside'))
})
