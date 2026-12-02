// Egress through Bun.spawn.
import { bun } from './bun-global.mts'

export async function activate() {
  bun().spawn(['true'])
}
