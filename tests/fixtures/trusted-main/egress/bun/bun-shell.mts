// Egress through the Bun shell.
import { bun } from './bun-global.mts'

export async function activate() {
  await bun().$`true`
}
