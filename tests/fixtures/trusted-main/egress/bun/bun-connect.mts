// Egress through Bun.connect.
import { bun, rawSocket } from './bun-global.mts'

export async function activate() {
  await bun().connect(rawSocket())
}
