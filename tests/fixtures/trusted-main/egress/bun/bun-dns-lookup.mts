// Egress through Bun.dns.lookup.
import { bun } from './bun-global.mts'

export async function activate() {
  await bun().dns.lookup('localhost')
}
