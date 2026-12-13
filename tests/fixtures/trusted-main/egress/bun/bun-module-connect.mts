// Egress through `connect` from Bun's `bun` module. The repository has no Bun types and declares
// no `bun` module, so the import's specifier is a variable and its result is narrowed from unknown.
import { rawSocket } from './bun-global.mts'

const BUN_MODULE = 'bun'

function hasConnect(
  value: unknown,
): value is { readonly connect: (options: object) => Promise<unknown> } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'connect') === 'function'
  )
}

export async function activate() {
  const bunModule: unknown = await import(BUN_MODULE)
  if (!hasConnect(bunModule)) throw new Error('The bun module has no connect.')
  const { connect } = bunModule
  await connect(rawSocket())
}
