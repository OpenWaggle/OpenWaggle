// A trusted main extension that appends what its context holds to the `eventsFile` in the
// values.json beside it, and whose cleanup writes the extension id to `cleanupFile`.
import type { TrustedMainExtensionContext } from '../../../src/main/extensions/trusted-main-runtime.ts'
import { readFileSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'

interface Values {
  readonly eventsFile: string
  readonly cleanupFile: string
}

function isValues(value: unknown): value is Values {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'eventsFile') === 'string' &&
    typeof Reflect.get(value, 'cleanupFile') === 'string'
  )
}

export async function activate(context: TrustedMainExtensionContext) {
  const values: unknown = JSON.parse(
    readFileSync(new URL('./values.json', import.meta.url), 'utf8'),
  )
  if (!isValues(values)) throw new Error('The context module needs its two files in values.json.')
  const event = {
    extensionId: context.extension.id,
    extensionName: context.extension.name,
    hasSdkInvoke: typeof context.sdk.invoke === 'function',
    hasElectronField: Object.hasOwn(context, 'electron'),
  }
  await appendFile(values.eventsFile, `${JSON.stringify(event)}\n`)
  return () => appendFile(values.cleanupFile, context.extension.id)
}
