// A trusted main extension that appends the value of the helper module beside it to the
// `eventsFile` in the values.json beside it.
import { readFileSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { value } from './helper.mts'

export async function activate() {
  const values: unknown = JSON.parse(
    readFileSync(new URL('./values.json', import.meta.url), 'utf8'),
  )
  const eventsFile =
    typeof values === 'object' && values !== null ? Reflect.get(values, 'eventsFile') : undefined
  if (typeof eventsFile !== 'string') throw new Error('The module needs an eventsFile.')
  await appendFile(eventsFile, `${value}\n`)
}
