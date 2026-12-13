// A spawnSync in a listener for the process `event` in values.json, which records its outcome
// in the global `outcomeKey`.
import { spawnSync } from 'node:child_process'
import { readValues, required } from './values.mts'

export function activate() {
  const values = readValues()
  const outcomeKey = required(values.outcomeKey, 'an outcomeKey')
  process.once(required(values.event, 'an event'), () => {
    // Node's guard throws; Bun's spawnSync reports the denial in result.error, as it does any
    // failure to start the process. Bun's native process.emit does not rethrow a listener's
    // error, so the listener records the outcome.
    try {
      const result = spawnSync(process.execPath, ['--version'])
      Reflect.set(globalThis, outcomeKey, result.error?.message ?? 'spawned')
    } catch (error) {
      Reflect.set(globalThis, outcomeKey, error instanceof Error ? error.message : String(error))
    }
  })
}
