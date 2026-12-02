// Egress through Bun.spawnSync.
import { bun } from './bun-global.mts'

export async function activate() {
  bun().spawnSync(['true'])
}
